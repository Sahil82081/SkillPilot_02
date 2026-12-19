import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import mongoose from "mongoose";
import { createServer } from "../src/app.js";
import { Todo, todoSchema } from "../src/models/Todo.js";

const TEST_MONGODB_URI =
  process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017/todo_api_test";

async function startTestServer() {
  const server = createServer(Todo);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve()))
      ),
  };
}

describe("Todo Mongoose Schema", () => {
  it("defines title, completed, and createdAt fields with defaults", async () => {
    assert.ok(todoSchema.path("title"));
    assert.ok(todoSchema.path("completed"));
    assert.ok(todoSchema.path("createdAt"));

    const doc = new Todo({ title: "  Buy groceries  " });
    await doc.validate();

    const json = doc.toJSON();
    assert.equal(typeof json.id, "string");
    assert.equal(json.title, "Buy groceries");
    assert.equal(json.completed, false);
    assert.ok(!Number.isNaN(Date.parse(json.createdAt)));
    assert.equal(json.__v, undefined);
    assert.equal(json._id, undefined);
  });

  it("requires a non-empty title", async () => {
    const missing = new Todo({});
    await assert.rejects(
      () => missing.validate(),
      (err) => err.name === "ValidationError" && Boolean(err.errors.title)
    );

    const blank = new Todo({ title: "   " });
    await assert.rejects(
      () => blank.validate(),
      (err) => err.name === "ValidationError" && Boolean(err.errors.title)
    );
  });

  it("rejects titles longer than 200 characters and unknown fields", async () => {
    const tooLong = new Todo({ title: "a".repeat(201) });
    await assert.rejects(
      () => tooLong.validate(),
      (err) => err.name === "ValidationError" && Boolean(err.errors.title)
    );

    assert.throws(
      () => new Todo({ title: "Valid", unknownField: true }),
      (err) => err.name === "StrictModeError" && err.path === "unknownField"
    );
  });
});

let mongoAvailable = false;
try {
  await mongoose.connect(TEST_MONGODB_URI, {
    serverSelectionTimeoutMS: 2000,
  });
  mongoAvailable = true;
} catch {
  mongoAvailable = false;
}

describe(
  "Todo List API (MongoDB + Mongoose)",
  { skip: !mongoAvailable ? "MongoDB is not running on TEST_MONGODB_URI" : false },
  () => {
    let app;

    before(async () => {
      app = await startTestServer();
    });

    beforeEach(async () => {
      await Todo.deleteMany({});
    });

    after(async () => {
      await app.close();
      await Todo.deleteMany({});
      await mongoose.disconnect();
    });

    it("GET /todos returns an empty array initially", async () => {
      const res = await fetch(`${app.baseUrl}/todos`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type"), /application\/json/);
      assert.deepEqual(await res.json(), []);
    });

    it("POST /todos creates a todo using Mongoose create() and returns 201 + Location header", async () => {
      const res = await fetch(`${app.baseUrl}/todos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "  Buy groceries  " }),
      });

      assert.equal(res.status, 201);
      const created = await res.json();
      assert.ok(mongoose.isValidObjectId(created.id));
      assert.equal(created.title, "Buy groceries");
      assert.equal(created.completed, false);
      assert.ok(!Number.isNaN(Date.parse(created.createdAt)));
      assert.equal(res.headers.get("location"), `/todos/${created.id}`);

      const listRes = await fetch(`${app.baseUrl}/todos`);
      assert.deepEqual(await listRes.json(), [created]);
    });

    it("GET /todos supports ?completed filter and validates query param", async () => {
      const post = (payload) =>
        fetch(`${app.baseUrl}/todos`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }).then((r) => r.json());

      const openTodo = await post({ title: "Open task", completed: false });
      const doneTodo = await post({ title: "Done task", completed: true });

      const doneRes = await fetch(`${app.baseUrl}/todos?completed=true`);
      assert.equal(doneRes.status, 200);
      assert.deepEqual(await doneRes.json(), [doneTodo]);

      const openRes = await fetch(`${app.baseUrl}/todos?completed=false`);
      assert.equal(openRes.status, 200);
      assert.deepEqual(await openRes.json(), [openTodo]);

      const badRes = await fetch(`${app.baseUrl}/todos?completed=maybe`);
      assert.equal(badRes.status, 400);
    });

    it("GET /todos/:id returns a todo or 404 for unknown/invalid IDs", async () => {
      const createRes = await fetch(`${app.baseUrl}/todos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Read book" }),
      });
      const created = await createRes.json();

      const getRes = await fetch(`${app.baseUrl}/todos/${created.id}`);
      assert.equal(getRes.status, 200);
      assert.deepEqual(await getRes.json(), created);

      const invalidRes = await fetch(`${app.baseUrl}/todos/does-not-exist`);
      assert.equal(invalidRes.status, 404);

      const missingId = new mongoose.Types.ObjectId().toString();
      const missingRes = await fetch(`${app.baseUrl}/todos/${missingId}`);
      assert.equal(missingRes.status, 404);
    });

    it("PATCH /todos/:id updates fields and validates schema rules", async () => {
      const createRes = await fetch(`${app.baseUrl}/todos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Original" }),
      });
      const created = await createRes.json();

      const patchRes = await fetch(`${app.baseUrl}/todos/${created.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Updated", completed: true }),
      });
      assert.equal(patchRes.status, 200);
      const updated = await patchRes.json();
      assert.equal(updated.id, created.id);
      assert.equal(updated.title, "Updated");
      assert.equal(updated.completed, true);
      assert.equal(updated.createdAt, created.createdAt);

      const invalidPatches = [
        {},
        { title: "   " },
        { completed: "yes" },
        { unknownField: true },
        { createdAt: "2020-01-01T00:00:00.000Z" },
      ];
      for (const payload of invalidPatches) {
        const res = await fetch(`${app.baseUrl}/todos/${created.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(payload)}`);
      }
    });

    it("POST /todos validates payloads and rejects invalid JSON", async () => {
      const cases = [
        { body: "", label: "empty body" },
        { body: "{not json", label: "malformed JSON" },
        { body: JSON.stringify(["a"]), label: "JSON array" },
        { body: JSON.stringify({}), label: "missing title" },
        { body: JSON.stringify({ title: "   " }), label: "blank title" },
        { body: JSON.stringify({ title: 123 }), label: "non-string title" },
        {
          body: JSON.stringify({ title: "a".repeat(201) }),
          label: "title too long",
        },
        {
          body: JSON.stringify({ title: "Valid", completed: "yes" }),
          label: "non-boolean completed",
        },
        {
          body: JSON.stringify({ title: "Valid", extra: true }),
          label: "unknown field",
        },
      ];

      for (const { body, label } of cases) {
        const res = await fetch(`${app.baseUrl}/todos`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
        assert.equal(res.status, 400, `Expected 400 for ${label}`);
      }
    });

    it("POST /todos rejects bodies larger than 1 MiB with 413", async () => {
      const oversized = JSON.stringify({ title: "a".repeat(1024 * 1024 + 10) });
      const res = await fetch(`${app.baseUrl}/todos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: oversized,
      });
      assert.equal(res.status, 413);
    });

    it("DELETE /todos/:id deletes using Mongoose deleteOne() and returns 204", async () => {
      const createTodo = (title) =>
        fetch(`${app.baseUrl}/todos`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title }),
        }).then((r) => r.json());

      const first = await createTodo("First");
      const second = await createTodo("Second");

      const delRes = await fetch(`${app.baseUrl}/todos/${first.id}`, {
        method: "DELETE",
      });
      assert.equal(delRes.status, 204);
      assert.equal(await delRes.text(), "");

      const listRes = await fetch(`${app.baseUrl}/todos`);
      assert.deepEqual(await listRes.json(), [second]);

      const delAgain = await fetch(`${app.baseUrl}/todos/${first.id}`, {
        method: "DELETE",
      });
      assert.equal(delAgain.status, 404);
    });

    it("persists todos across server restarts and MongoDB reconnect", async () => {
      await Promise.all(
        ["One", "Two", "Three"].map((title) =>
          fetch(`${app.baseUrl}/todos`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title }),
          })
        )
      );

      await app.close();
      await mongoose.disconnect();

      await mongoose.connect(TEST_MONGODB_URI);
      app = await startTestServer();

      const listRes = await fetch(`${app.baseUrl}/todos`);
      const items = await listRes.json();
      assert.equal(items.length, 3);
      assert.deepEqual(
        items.map((t) => t.title).sort(),
        ["One", "Three", "Two"]
      );
    });

    it("returns 405 with Allow header for unsupported methods and 404 for unknown routes", async () => {
      const methodOnCollection = await fetch(`${app.baseUrl}/todos`, {
        method: "PUT",
      });
      assert.equal(methodOnCollection.status, 405);
      assert.equal(methodOnCollection.headers.get("allow"), "GET, POST");

      const methodOnItem = await fetch(`${app.baseUrl}/todos/123`, {
        method: "POST",
      });
      assert.equal(methodOnItem.status, 405);
      assert.equal(methodOnItem.headers.get("allow"), "GET, PATCH, DELETE");

      const unknownRoute = await fetch(`${app.baseUrl}/unknown`);
      assert.equal(unknownRoute.status, 404);

      const badEncoding = await fetch(`${app.baseUrl}/todos/%E0%A4%A`, {
        method: "DELETE",
      });
      assert.equal(badEncoding.status, 400);
    });
  }
);
