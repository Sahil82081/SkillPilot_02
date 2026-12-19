# Todo List Backend

Node.js REST API for managing todos with **MongoDB + Mongoose** persistent storage and schema validation:

- `GET /todos` — list todos via `Todo.find()` (optional `?completed=true|false`)
- `POST /todos` — create a todo via `Todo.create()`
- `GET /todos/:id` — get a todo by ID via `Todo.findById()`
- `PATCH /todos/:id` — update a todo by ID via `Todo.findByIdAndUpdate()`
- `DELETE /todos/:id` — delete a todo by ID via `Todo.deleteOne()`

## Requirements

- Node.js >= 20
- MongoDB running locally (or a reachable MongoDB URI such as MongoDB Atlas)

## Setup & Usage

Install dependencies:

```bash
npm install
```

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

> If MongoDB is running at a non-default URI, set `MONGODB_URI` (for the server) or `TEST_MONGODB_URI` (for the integration tests).

### Environment Variables

| Variable           | Default                              | Description                  |
| ------------------ | ------------------------------------ | ---------------------------- |
| `PORT`             | `3000`                               | Port to listen on            |
| `HOST`             | `127.0.0.1`                          | Interface to bind to         |
| `MONGODB_URI`      | `mongodb://127.0.0.1:27017/todo_api` | MongoDB connection string    |
| `TEST_MONGODB_URI` | `mongodb://127.0.0.1:27017/todo_api_test` | MongoDB URI used by `npm test` |

## Mongoose Todo Schema (`src/models/Todo.js`)

| Field       | Type      | Rules / Default                                     |
| ----------- | --------- | --------------------------------------------------- |
| `title`     | `String`  | Required, trimmed, non-empty, max length 200        |
| `completed` | `Boolean` | Defaults to `false`                                 |
| `createdAt` | `Date`    | Defaults to `Date.now`, immutable                   |

Schema options: `strict: "throw"` (rejects unknown fields with `400 Bad Request`), `versionKey: false`, and a `toJSON` transform returning `{ id, title, completed, createdAt }`.

## API Reference

### `GET /todos`

Optional query parameter: `completed=true|false`.

Returns `200 OK`:

```json
[
  {
    "id": "676419a1c3f4a8e9b2d10001",
    "title": "Buy groceries",
    "completed": false,
    "createdAt": "2026-12-19T13:37:19.108Z"
  }
]
```

### `POST /todos`

Request body:

```json
{
  "title": "Buy groceries",
  "completed": false
}
```

Responses:

- `201 Created` — created todo JSON and `Location: /todos/:id` header.
- `400 Bad Request` — invalid JSON, missing/invalid `title`, non-boolean `completed`, or unknown fields.
- `413 Payload Too Large` — request body exceeds 1 MiB.

### `GET /todos/:id`

Responses:

- `200 OK` — todo JSON.
- `404 Not Found` — invalid ID or no todo found.

### `PATCH /todos/:id`

Accepts `title` and/or `completed` (at least one field required; `id`, `_id`, and `createdAt` cannot be modified).

Responses:

- `200 OK` — updated todo JSON.
- `400 Bad Request` — invalid JSON, empty object, schema validation error, unknown field, or immutable field.
- `404 Not Found` — invalid ID or no todo found.

### `DELETE /todos/:id`

Responses:

- `204 No Content` — todo deleted.
- `404 Not Found` — invalid ID or no todo found.

### Persistence Test (PowerShell)

```powershell
# 1. Start the server
npm start

# 2. Create a todo (in a second terminal)
$todo = Invoke-RestMethod -Method Post http://127.0.0.1:3000/todos `
  -ContentType "application/json" `
  -Body '{"title":"Buy groceries"}'

# 3. Stop the server (Ctrl+C), start it again with npm start, then fetch todos
Invoke-RestMethod http://127.0.0.1:3000/todos

# 4. Delete the todo
Invoke-RestMethod -Method Delete "http://127.0.0.1:3000/todos/$($todo.id)"
```
