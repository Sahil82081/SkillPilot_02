import http from "node:http";
import mongoose from "mongoose";
import { Todo } from "./models/Todo.js";

const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function sendEmpty(res, statusCode, extraHeaders = {}) {
  res.writeHead(statusCode, extraHeaders);
  res.end();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on("data", (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true;
        const err = new Error("Request body too large");
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      if (totalBytes === 0) {
        const err = new Error("Request body must be valid JSON");
        err.statusCode = 400;
        reject(err);
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed);
      } catch {
        const err = new Error("Invalid JSON body");
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function ensurePlainObject(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return {
      field: "body",
      message: "Request body must be a JSON object",
    };
  }
  return null;
}

function validateInputTypes(body) {
  const details = [];
  if (
    Object.hasOwn(body, "title") &&
    body.title !== undefined &&
    typeof body.title !== "string"
  ) {
    details.push({
      field: "title",
      message: "Field 'title' must be a string",
    });
  }
  if (
    Object.hasOwn(body, "completed") &&
    body.completed !== undefined &&
    typeof body.completed !== "boolean"
  ) {
    details.push({
      field: "completed",
      message: "Field 'completed' must be a boolean",
    });
  }
  return details;
}

function formatMongooseError(err) {
  if (err?.name === "ValidationError" && err.errors) {
    const details = Object.entries(err.errors).map(([field, fieldErr]) => ({
      field,
      message: fieldErr.message,
    }));
    return { statusCode: 400, payload: { error: "Validation failed", details } };
  }

  if (err?.name === "StrictModeError") {
    return {
      statusCode: 400,
      payload: {
        error: "Validation failed",
        details: [
          {
            field: err.path ?? "body",
            message: `Unknown field '${err.path}' is not allowed`,
          },
        ],
      },
    };
  }

  if (err?.name === "CastError") {
    return {
      statusCode: 400,
      payload: {
        error: "Validation failed",
        details: [
          {
            field: err.path ?? "body",
            message: `Invalid value for field '${err.path}'`,
          },
        ],
      },
    };
  }

  return null;
}

function parseListFilter(searchParams) {
  const filter = {};
  if (!searchParams.has("completed")) {
    return { filter, error: null };
  }
  const raw = searchParams.get("completed");
  if (raw === "true") {
    filter.completed = true;
  } else if (raw === "false") {
    filter.completed = false;
  } else {
    return {
      filter: null,
      error: {
        field: "completed",
        message: "Query parameter must be 'true' or 'false'",
      },
    };
  }
  return { filter, error: null };
}

/**
 * Create an HTTP server backed by a Mongoose Todo model.
 *
 * Endpoints:
 *   GET    /todos       (uses Todo.find, optional ?completed=true|false)
 *   POST   /todos       (uses Todo.create)
 *   GET    /todos/:id   (uses Todo.findById)
 *   PATCH  /todos/:id   (uses Todo.findByIdAndUpdate)
 *   DELETE /todos/:id   (uses Todo.deleteOne)
 */
export function createServer(TodoModel = Todo) {
  return http.createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const url = new URL(req.url ?? "/", "http://localhost");
      const pathname = url.pathname;

      if (pathname === "/todos") {
        if (method === "GET") {
          const { filter, error } = parseListFilter(url.searchParams);
          if (error) {
            sendJson(res, 400, { error: "Validation failed", details: [error] });
            return;
          }
          const todos = await TodoModel.find(filter).sort({ createdAt: 1 });
          sendJson(res, 200, todos);
          return;
        }

        if (method === "POST") {
          const body = await readJsonBody(req);
          const objErr = ensurePlainObject(body);
          if (objErr) {
            sendJson(res, 400, { error: "Validation failed", details: [objErr] });
            return;
          }
          const typeErrors = validateInputTypes(body);
          if (typeErrors.length > 0) {
            sendJson(res, 400, {
              error: "Validation failed",
              details: typeErrors,
            });
            return;
          }

          const created = await TodoModel.create(body);
          sendJson(res, 201, created, {
            Location: `/todos/${encodeURIComponent(created.id)}`,
          });
          return;
        }

        sendJson(
          res,
          405,
          { error: `Method ${method} not allowed on /todos` },
          { Allow: "GET, POST" }
        );
        return;
      }

      const itemMatch = pathname.match(/^\/todos\/([^/]+)$/);
      if (itemMatch) {
        let id;
        try {
          id = decodeURIComponent(itemMatch[1]);
        } catch {
          sendJson(res, 400, { error: "Invalid todo ID encoding" });
          return;
        }

        if (method === "GET") {
          if (!mongoose.isValidObjectId(id)) {
            sendJson(res, 404, { error: "Todo not found" });
            return;
          }
          const todo = await TodoModel.findById(id);
          if (!todo) {
            sendJson(res, 404, { error: "Todo not found" });
            return;
          }
          sendJson(res, 200, todo);
          return;
        }

        if (method === "PATCH") {
          const body = await readJsonBody(req);
          const objErr = ensurePlainObject(body);
          if (objErr) {
            sendJson(res, 400, { error: "Validation failed", details: [objErr] });
            return;
          }
          if (Object.keys(body).length === 0) {
            sendJson(res, 400, {
              error: "Validation failed",
              details: [
                {
                  field: "body",
                  message: "Must provide at least one field",
                },
              ],
            });
            return;
          }
          const typeErrors = validateInputTypes(body);
          if (typeErrors.length > 0) {
            sendJson(res, 400, {
              error: "Validation failed",
              details: typeErrors,
            });
            return;
          }
          if (!mongoose.isValidObjectId(id)) {
            sendJson(res, 404, { error: "Todo not found" });
            return;
          }

          const immutableFields = ["_id", "id", "createdAt"].filter((f) =>
            Object.hasOwn(body, f)
          );
          if (immutableFields.length > 0) {
            sendJson(res, 400, {
              error: "Validation failed",
              details: immutableFields.map((field) => ({
                field,
                message: `Field '${field}' cannot be updated`,
              })),
            });
            return;
          }

          const updated = await TodoModel.findByIdAndUpdate(id, body, {
            returnDocument: "after",
            runValidators: true,
          });
          if (!updated) {
            sendJson(res, 404, { error: "Todo not found" });
            return;
          }
          sendJson(res, 200, updated);
          return;
        }

        if (method === "DELETE") {
          if (!mongoose.isValidObjectId(id)) {
            sendJson(res, 404, { error: "Todo not found" });
            return;
          }
          const result = await TodoModel.deleteOne({ _id: id });
          if (result.deletedCount === 0) {
            sendJson(res, 404, { error: "Todo not found" });
            return;
          }
          sendEmpty(res, 204);
          return;
        }

        sendJson(
          res,
          405,
          { error: `Method ${method} not allowed on /todos/:id` },
          { Allow: "GET, PATCH, DELETE" }
        );
        return;
      }

      sendJson(res, 404, { error: "Route not found" });
    } catch (err) {
      const mapped = formatMongooseError(err);
      if (mapped) {
        sendJson(res, mapped.statusCode, mapped.payload);
        return;
      }
      if (err && typeof err.statusCode === "number") {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      console.error("Unhandled server error:", err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Internal server error" });
      } else {
        res.end();
      }
    }
  });
}
