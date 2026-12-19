import http from "node:http";
import {
  PRIORITY_VALUES,
  ValidationError,
  validateCreateTodo,
  validateUpdateTodo,
} from "./schema.js";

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

function parseListFilters(searchParams) {
  const filters = {};
  const errors = [];

  if (searchParams.has("completed")) {
    const raw = searchParams.get("completed");
    if (raw === "true") {
      filters.completed = true;
    } else if (raw === "false") {
      filters.completed = false;
    } else {
      errors.push({
        field: "completed",
        message: "Query parameter must be 'true' or 'false'",
      });
    }
  }

  if (searchParams.has("priority")) {
    const raw = searchParams.get("priority");
    if (PRIORITY_VALUES.includes(raw)) {
      filters.priority = raw;
    } else {
      errors.push({
        field: "priority",
        message: `Query parameter must be one of: ${PRIORITY_VALUES.join(", ")}`,
      });
    }
  }

  return { filters, errors };
}

/**
 * Create an HTTP server wired to the given TodoStore.
 *
 * Endpoints:
 *   GET    /todos       (optional query filters: ?completed=true|false&priority=low|medium|high)
 *   POST   /todos
 *   GET    /todos/:id
 *   PATCH  /todos/:id
 *   DELETE /todos/:id
 */
export function createServer(store) {
  return http.createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const url = new URL(req.url ?? "/", "http://localhost");
      const pathname = url.pathname;

      if (pathname === "/todos") {
        if (method === "GET") {
          const { filters, errors } = parseListFilters(url.searchParams);
          if (errors.length > 0) {
            sendJson(res, 400, { error: "Validation failed", details: errors });
            return;
          }
          const todos = await store.list(filters);
          sendJson(res, 200, todos);
          return;
        }

        if (method === "POST") {
          const body = await readJsonBody(req);
          const { value, errors } = validateCreateTodo(body);
          if (errors.length > 0) {
            sendJson(res, 400, { error: "Validation failed", details: errors });
            return;
          }
          const created = await store.create(value);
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
          const todo = await store.getById(id);
          if (!todo) {
            sendJson(res, 404, { error: "Todo not found" });
            return;
          }
          sendJson(res, 200, todo);
          return;
        }

        if (method === "PATCH") {
          const body = await readJsonBody(req);
          const { value, errors } = validateUpdateTodo(body);
          if (errors.length > 0) {
            sendJson(res, 400, { error: "Validation failed", details: errors });
            return;
          }
          const updated = await store.update(id, value);
          if (!updated) {
            sendJson(res, 404, { error: "Todo not found" });
            return;
          }
          sendJson(res, 200, updated);
          return;
        }

        if (method === "DELETE") {
          const deleted = await store.delete(id);
          if (!deleted) {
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
      if (err instanceof ValidationError) {
        sendJson(res, err.statusCode, {
          error: err.message,
          details: err.details,
        });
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
