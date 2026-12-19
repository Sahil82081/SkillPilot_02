# Todo List Backend

Zero-dependency Node.js REST API for managing todos with **SQLite persistent storage** (`node:sqlite`) and **multi-layer schema validation**:

- `GET /todos` — list todos (supports `?completed=true|false` and `?priority=low|medium|high`)
- `POST /todos` — create a todo
- `GET /todos/:id` — get a single todo by ID
- `PATCH /todos/:id` — partially update a todo by ID
- `DELETE /todos/:id` — delete a todo by ID

## Features

- **SQLite persistence (`node:sqlite`)**: Stores todos in `data/todos.db` (WAL mode, parameterized prepared statements, indexes, schema versioning via `PRAGMA user_version`).
- **Database-level constraints**: `STRICT` table definition with `NOT NULL` and `CHECK` constraints enforcing valid titles, descriptions, completion flags, and priorities.
- **Zero-dependency schema validator (`src/schema.js`)**: JSON-Schema-style validation with `type`, `required`, `additionalProperties: false`, `minProperties`, `trim`, `minLength`, `maxLength`, `enum`, `nullable`, `default`, and `format` (`uuid`, strict ISO 8601 `date-time`) rules. Returns structured `{ error, details: [{ field, message }] }` responses on `400 Bad Request`.
- **Defense in depth**: Requests are validated at the HTTP layer, again inside `TodoStore`, and finally constrained by SQLite itself.

## Requirements

- Node.js >= 22.5.0 (uses built-in `node:sqlite`, which may print an `ExperimentalWarning` on Node 22)

## Usage

Start the server:

```bash
npm start
```

Run in watch mode during development:

```bash
npm run dev
```

Run the test suite:

```bash
npm test
```

### Environment Variables

| Variable  | Default         | Description                     |
| --------- | --------------- | ------------------------------- |
| `PORT`    | `3000`          | Port to listen on               |
| `HOST`    | `127.0.0.1`     | Interface to bind to            |
| `DB_FILE` | `data/todos.db` | Path to the SQLite database file |

## Todo Schema

| Field         | Type              | Rules / Default                                   |
| ------------- | ----------------- | ------------------------------------------------- |
| `id`          | `string` (UUID)   | Server-generated                                  |
| `title`       | `string`          | Required on create, trimmed, length 1–200         |
| `description` | `string`          | Optional, trimmed, max length 1000, default `""`  |
| `completed`   | `boolean`         | Optional, default `false`                         |
| `priority`    | `string` (enum)   | `"low" \| "medium" \| "high"`, default `"medium"` |
| `dueDate`     | `string \| null`  | Optional ISO 8601 date-time or `null`, default `null` |
| `createdAt`   | `string` (ISO)    | Server-generated                                  |
| `updatedAt`   | `string` (ISO)    | Server-generated, updated on `PATCH`              |

Unknown fields are rejected (`additionalProperties: false`).

## API Reference

### `GET /todos`

Optional query parameters:

- `completed`: `true` or `false`
- `priority`: `low`, `medium`, or `high`

Returns `200 OK` with a JSON array of todos:

```json
[
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "title": "Buy groceries",
    "description": "Milk, eggs, bread",
    "completed": false,
    "priority": "medium",
    "dueDate": null,
    "createdAt": "2026-12-19T13:30:00.000Z",
    "updatedAt": "2026-12-19T13:30:00.000Z"
  }
]
```

### `POST /todos`

Request body:

```json
{
  "title": "Buy groceries",
  "description": "Milk, eggs, bread",
  "priority": "high",
  "dueDate": "2026-12-20T18:00:00.000Z"
}
```

Responses:

- `201 Created` — created todo JSON and `Location: /todos/:id` header.
- `400 Bad Request` — invalid JSON or schema validation failure with `details`.
- `413 Payload Too Large` — request body exceeds 1 MiB.

### `GET /todos/:id`

Responses:

- `200 OK` — todo JSON.
- `404 Not Found` — no todo with the given ID.

### `PATCH /todos/:id`

Accepts any subset (at least one field) of `title`, `description`, `completed`, `priority`, and `dueDate` (`null` clears `dueDate`).

Responses:

- `200 OK` — updated todo JSON.
- `400 Bad Request` — invalid JSON, empty object, unknown field, or failed schema validation.
- `404 Not Found` — no todo with the given ID.

### `DELETE /todos/:id`

Responses:

- `204 No Content` — todo deleted.
- `404 Not Found` — no todo with the given ID.

### Validation Error Example (`400 Bad Request`)

```json
{
  "error": "Validation failed",
  "details": [
    {
      "field": "priority",
      "message": "Must be one of: low, medium, high"
    }
  ]
}
```

### Examples (PowerShell)

```powershell
# List todos
Invoke-RestMethod http://127.0.0.1:3000/todos

# Create a todo
$todo = Invoke-RestMethod -Method Post http://127.0.0.1:3000/todos `
  -ContentType "application/json" `
  -Body '{"title":"Buy groceries","priority":"high"}'

# Update the todo
Invoke-RestMethod -Method Patch "http://127.0.0.1:3000/todos/$($todo.id)" `
  -ContentType "application/json" `
  -Body '{"completed":true}'

# Filter completed high-priority todos
Invoke-RestMethod "http://127.0.0.1:3000/todos?completed=true&priority=high"

# Delete the todo
Invoke-RestMethod -Method Delete "http://127.0.0.1:3000/todos/$($todo.id)"
```
