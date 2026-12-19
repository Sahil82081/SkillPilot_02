import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  ValidationError,
  validateCreateTodo,
  validateTodoRecord,
  validateUpdateTodo,
} from "./schema.js";

const SCHEMA_VERSION = 1;

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS todos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
    description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
    due_date TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE INDEX IF NOT EXISTS idx_todos_completed ON todos (completed);
  CREATE INDEX IF NOT EXISTS idx_todos_priority ON todos (priority);
  CREATE INDEX IF NOT EXISTS idx_todos_created_at ON todos (created_at);
`;

function rowToTodo(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    completed: row.completed === 1,
    priority: row.priority,
    dueDate: row.due_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * SQLite-backed Todo store using Node's built-in node:sqlite module.
 * Enforces schema validation at both the application layer and SQLite table level.
 */
export class TodoStore {
  /**
   * @param {string} dbPath Path to the SQLite database file, or ":memory:".
   */
  constructor(dbPath = ":memory:") {
    this.dbPath = dbPath;
    this._db = null;
    this._stmts = null;
  }

  _ensureOpen() {
    if (this._db) return this._db;

    if (this.dbPath !== ":memory:") {
      mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }

    const db = new DatabaseSync(this.dbPath);
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec("PRAGMA foreign_keys = ON;");
    if (this.dbPath !== ":memory:") {
      db.exec("PRAGMA journal_mode = WAL;");
    }

    db.exec(SCHEMA_SQL);

    const versionRow = db.prepare("PRAGMA user_version").get();
    if (!versionRow || versionRow.user_version < SCHEMA_VERSION) {
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    }

    this._db = db;
    this._stmts = {
      getById: db.prepare(`
        SELECT id, title, description, completed, priority, due_date, created_at, updated_at
        FROM todos
        WHERE id = ?
      `),
      insert: db.prepare(`
        INSERT INTO todos (id, title, description, completed, priority, due_date, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `),
      deleteById: db.prepare(`
        DELETE FROM todos WHERE id = ?
      `),
    };

    return db;
  }

  /**
   * Return all todos ordered by creation time, optionally filtered by completed/priority.
   *
   * @param {{ completed?: boolean, priority?: string }} [filters]
   */
  list(filters = {}) {
    const db = this._ensureOpen();
    const conditions = [];
    const params = [];

    if (filters.completed !== undefined) {
      conditions.push("completed = ?");
      params.push(filters.completed ? 1 : 0);
    }

    if (filters.priority !== undefined) {
      conditions.push("priority = ?");
      params.push(filters.priority);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const rows = db
      .prepare(
        `SELECT id, title, description, completed, priority, due_date, created_at, updated_at
         FROM todos
         ${whereClause}
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(...params);

    return rows.map(rowToTodo);
  }

  /**
   * Retrieve a single todo by ID, or null if not found.
   *
   * @param {string} id
   */
  getById(id) {
    this._ensureOpen();
    const row = this._stmts.getById.get(id);
    return row ? rowToTodo(row) : null;
  }

  /**
   * Validate and persist a new todo.
   *
   * @param {object} payload
   */
  create(payload) {
    this._ensureOpen();
    const { value, errors } = validateCreateTodo(payload);
    if (errors.length > 0) {
      throw new ValidationError(errors);
    }

    const now = new Date().toISOString();
    const todo = {
      id: randomUUID(),
      title: value.title,
      description: value.description,
      completed: value.completed,
      priority: value.priority,
      dueDate: value.dueDate,
      createdAt: now,
      updatedAt: now,
    };

    const recordCheck = validateTodoRecord(todo);
    if (recordCheck.errors.length > 0) {
      throw new ValidationError(recordCheck.errors);
    }

    this._stmts.insert.run(
      todo.id,
      todo.title,
      todo.description,
      todo.completed ? 1 : 0,
      todo.priority,
      todo.dueDate,
      todo.createdAt,
      todo.updatedAt
    );

    return { ...todo };
  }

  /**
   * Validate and partially update an existing todo.
   * Returns the updated todo, or null if no todo exists with the given ID.
   *
   * @param {string} id
   * @param {object} patch
   */
  update(id, patch) {
    const db = this._ensureOpen();
    const { value, errors } = validateUpdateTodo(patch);
    if (errors.length > 0) {
      throw new ValidationError(errors);
    }

    const existingRow = this._stmts.getById.get(id);
    if (!existingRow) {
      return null;
    }

    const existing = rowToTodo(existingRow);
    const updated = {
      ...existing,
      ...value,
      updatedAt: new Date().toISOString(),
    };

    const recordCheck = validateTodoRecord(updated);
    if (recordCheck.errors.length > 0) {
      throw new ValidationError(recordCheck.errors);
    }

    const columnMap = {
      title: "title",
      description: "description",
      completed: "completed",
      priority: "priority",
      dueDate: "due_date",
    };

    const setClauses = [];
    const params = [];

    for (const [field, column] of Object.entries(columnMap)) {
      if (Object.hasOwn(value, field)) {
        setClauses.push(`${column} = ?`);
        params.push(
          field === "completed" ? (value[field] ? 1 : 0) : value[field]
        );
      }
    }

    setClauses.push("updated_at = ?");
    params.push(updated.updatedAt);
    params.push(id);

    const row = db
      .prepare(
        `UPDATE todos
         SET ${setClauses.join(", ")}
         WHERE id = ?
         RETURNING id, title, description, completed, priority, due_date, created_at, updated_at`
      )
      .get(...params);

    return row ? rowToTodo(row) : null;
  }

  /**
   * Delete a todo by ID. Returns true if a row was deleted, false otherwise.
   *
   * @param {string} id
   */
  delete(id) {
    this._ensureOpen();
    const result = this._stmts.deleteById.run(id);
    return result.changes > 0;
  }

  /**
   * Close the underlying SQLite database connection.
   */
  close() {
    if (this._db) {
      this._db.close();
      this._db = null;
      this._stmts = null;
    }
  }
}
