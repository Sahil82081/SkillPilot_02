import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createServer } from "../src/app.js";
import { ValidationError } from "../src/schema.js";
import { TodoStore } from "../src/store.js";

async function startTestServer(dbFile) {
  const store = new TodoStore(dbFile);
  const server = createServer(store);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    store,
    close: async () => {
      await new Promise((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve()))
      );
      store.close();
    },
  };
}

describe("Todo List API (SQLite + Schema Validation)", () => {
  let tmpDir;
  let dbFile;
  let app;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "todo-api-test-"));
    dbFile = path.join(tmpDir, "todos.db");
    app = await startTestServer(dbFile);
  });

  afterEach(async () => {
    await app.close();
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("GET /todos returns an empty array initially", async () => {
    const res = await fetch(`${app.baseUrl}/todos`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /application\/json/);
    assert.deepEqual(await res.json(), []);
  });

  it("POST /todos creates a todo with defaults and returns 201 + Location header", async () => {
    const res = await fetch(`${app.baseUrl}/todos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "  Buy groceries  " }),
    });

    assert.equal(res.status, 201);
    const created = await res.json();
    assert.equal(typeof created.id, "string");
    assert.ok(created.id.length > 0);
    assert.equal(created.title, "Buy groceries");
    assert.equal(created.description, "");
    assert.equal(created.completed, false);
    assert.equal(created.priority, "medium");
    assert.equal(created.dueDate, null);
    assert.ok(!Number.isNaN(Date.parse(created.createdAt)));
    assert.equal(created.updatedAt, created.createdAt);
    assert.equal(res.headers.get("location"), `/todos/${created.id}`);

    const listRes = await fetch(`${app.baseUrl}/todos`);
    assert.deepEqual(await listRes.json(), [created]);
  });

  it("POST /todos accepts all valid schema fields", async () => {
    const dueDate = "2026-12-31T18:30:00.000Z";
    const res = await fetch(`${app.baseUrl}/todos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Ship project",
        description: "  Complete SQLite + validation  ",
        completed: true,
        priority: "high",
        dueDate,
      }),
    });

    assert.equal(res.status, 201);
    const created = await res.json();
    assert.equal(created.title, "Ship project");
    assert.equal(created.description, "Complete SQLite + validation");
    assert.equal(created.completed, true);
    assert.equal(created.priority, "high");
    assert.equal(created.dueDate, dueDate);
  });

  it("GET /todos supports ?completed and ?priority filtering and validates query params", async () => {
    const create = (payload) =>
      fetch(`${app.baseUrl}/todos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => r.json());

    await create({ title: "Low open", priority: "low", completed: false });
    const highDone = await create({
      title: "High done",
      priority: "high",
      completed: true,
    });
    await create({ title: "High open", priority: "high", completed: false });

    const completedRes = await fetch(`${app.baseUrl}/todos?completed=true`);
    assert.equal(completedRes.status, 200);
    assert.deepEqual(await completedRes.json(), [highDone]);

    const combinedRes = await fetch(
      `${app.baseUrl}/todos?completed=true&priority=high`
    );
    assert.equal(combinedRes.status, 200);
    assert.deepEqual(await combinedRes.json(), [highDone]);

    const badCompleted = await fetch(`${app.baseUrl}/todos?completed=maybe`);
    assert.equal(badCompleted.status, 400);
    const badCompletedBody = await badCompleted.json();
    assert.equal(badCompletedBody.details[0].field, "completed");

    const badPriority = await fetch(`${app.baseUrl}/todos?priority=urgent`);
    assert.equal(badPriority.status, 400);
    const badPriorityBody = await badPriority.json();
    assert.equal(badPriorityBody.details[0].field, "priority");
  });

  it("GET /todos/:id returns a todo or 404 when missing", async () => {
    const createRes = await fetch(`${app.baseUrl}/todos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Read book" }),
    });
    const created = await createRes.json();

    const getRes = await fetch(`${app.baseUrl}/todos/${created.id}`);
    assert.equal(getRes.status, 200);
    assert.deepEqual(await getRes.json(), created);

    const missingRes = await fetch(`${app.baseUrl}/todos/does-not-exist`);
    assert.equal(missingRes.status, 404);
    assert.deepEqual(await missingRes.json(), { error: "Todo not found" });
  });

  it("PATCH /todos/:id partially updates fields, clears nullable dueDate, and updates updatedAt", async () => {
    const createRes = await fetch(`${app.baseUrl}/todos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Original",
        description: "Old desc",
        priority: "low",
        dueDate: "2026-12-25T10:00:00Z",
      }),
    });
    const created = await createRes.json();

    const patchRes = await fetch(`${app.baseUrl}/todos/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        completed: true,
        priority: "high",
        dueDate: null,
      }),
    });

    assert.equal(patchRes.status, 200);
    const updated = await patchRes.json();
    assert.equal(updated.id, created.id);
    assert.equal(updated.title, "Original");
    assert.equal(updated.description, "Old desc");
    assert.equal(updated.completed, true);
    assert.equal(updated.priority, "high");
    assert.equal(updated.dueDate, null);
    assert.equal(updated.createdAt, created.createdAt);
    assert.ok(Date.parse(updated.updatedAt) >= Date.parse(created.createdAt));

    const missingRes = await fetch(`${app.baseUrl}/todos/does-not-exist`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ completed: true }),
    });
    assert.equal(missingRes.status, 404);
  });

  it("POST /todos enforces schema validation and returns field-level error details", async () => {
    const cases = [
      { body: "", label: "empty body" },
      { body: "{not json", label: "malformed JSON" },
      { body: JSON.stringify(["a"]), label: "JSON array", field: "body" },
      { body: JSON.stringify({}), label: "missing title", field: "title" },
      {
        body: JSON.stringify({ title: "   " }),
        label: "blank title",
        field: "title",
      },
      {
        body: JSON.stringify({ title: "a".repeat(201) }),
        label: "title too long",
        field: "title",
      },
      {
        body: JSON.stringify({ title: 123 }),
        label: "non-string title",
        field: "title",
      },
      {
        body: JSON.stringify({ title: "Valid", description: "x".repeat(1001) }),
        label: "description too long",
        field: "description",
      },
      {
        body: JSON.stringify({ title: "Valid", completed: "yes" }),
        label: "non-boolean completed",
        field: "completed",
      },
      {
        body: JSON.stringify({ title: "Valid", priority: "critical" }),
        label: "invalid priority enum",
        field: "priority",
      },
      {
        body: JSON.stringify({ title: "Valid", dueDate: "2026-02-30T10:00:00Z" }),
        label: "invalid calendar date",
        field: "dueDate",
      },
      {
        body: JSON.stringify({ title: "Valid", dueDate: "2026-12-31" }),
        label: "date without time",
        field: "dueDate",
      },
      {
        body: JSON.stringify({ title: "Valid", extraField: true }),
        label: "unknown field",
        field: "extraField",
      },
    ];

    for (const { body, label, field } of cases) {
      const res = await fetch(`${app.baseUrl}/todos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      assert.equal(res.status, 400, `Expected 400 for ${label}`);
      const payload = await res.json();
      assert.equal(typeof payload.error, "string");
      if (field) {
        assert.ok(
          Array.isArray(payload.details),
          `Expected details array for ${label}`
        );
        assert.ok(
          payload.details.some((d) => d.field === field),
          `Expected error on field '${field}' for ${label}, got ${JSON.stringify(payload.details)}`
        );
      }
    }
  });

  it("PATCH /todos/:id enforces schema validation including minProperties and additionalProperties", async () => {
    const createRes = await fetch(`${app.baseUrl}/todos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Valid todo" }),
    });
    const created = await createRes.json();

    const invalidPatches = [
      { payload: {}, label: "empty patch" },
      { payload: { title: "   " }, label: "blank title" },
      { payload: { priority: "urgent" }, label: "invalid priority" },
      { payload: { unknown: 123 }, label: "unknown field" },
      { payload: { id: "00000000-0000-4000-8000-000000000000" }, label: "immutable id" },
    ];

    for (const { payload, label } of invalidPatches) {
      const res = await fetch(`${app.baseUrl}/todos/${created.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `Expected 400 for ${label}`);
      const body = await res.json();
      assert.equal(body.error, "Validation failed");
      assert.ok(Array.isArray(body.details) && body.details.length > 0);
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

  it("DELETE /todos/:id deletes only the matching todo and returns 204", async () => {
    const createTodo = async (title) => {
      const res = await fetch(`${app.baseUrl}/todos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      return res.json();
    };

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

  it("persists todos in SQLite across server restarts", async () => {
    const created = await Promise.all(
      ["One", "Two", "Three", "Four", "Five"].map((title) =>
        fetch(`${app.baseUrl}/todos`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, priority: "high" }),
        }).then((r) => r.json())
      )
    );

    assert.equal(created.length, 5);
    await app.close();

    app = await startTestServer(dbFile);
    const listRes = await fetch(`${app.baseUrl}/todos`);
    const items = await listRes.json();
    assert.equal(items.length, 5);
    assert.deepEqual(
      items.map((t) => t.title).sort(),
      ["Five", "Four", "One", "Three", "Two"]
    );
    assert.ok(items.every((t) => t.priority === "high"));
  });

  it("enforces schema validation at both TodoStore and SQLite CHECK constraint levels", async () => {
    assert.throws(
      () => app.store.create({ title: "", priority: "invalid" }),
      (err) => err instanceof ValidationError && err.statusCode === 400
    );

    // Ensure SQLite table itself rejects invalid rows even if accessed directly.
    const rawDb = new DatabaseSync(dbFile);
    try {
      const version = rawDb.prepare("PRAGMA user_version").get().user_version;
      assert.equal(version, 1);

      assert.throws(() => {
        rawDb
          .prepare(
            `INSERT INTO todos (id, title, description, completed, priority, due_date, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            "11111111-1111-4111-8111-111111111111",
            "Valid",
            "",
            0,
            "invalid-priority",
            null,
            new Date().toISOString(),
            new Date().toISOString()
          );
      }, /CHECK constraint failed/);

      assert.throws(() => {
        rawDb
          .prepare(
            `INSERT INTO todos (id, title, description, completed, priority, due_date, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            "22222222-2222-4222-8222-222222222222",
            "   ",
            "",
            0,
            "low",
            null,
            new Date().toISOString(),
            new Date().toISOString()
          );
      }, /CHECK constraint failed/);
    } finally {
      rawDb.close();
    }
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
});
