import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./app.js";
import { TodoStore } from "./store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number.parseInt(process.env.PORT ?? "3000", 10);
const HOST = process.env.HOST ?? "127.0.0.1";
const DB_FILE =
  process.env.DB_FILE ?? path.join(__dirname, "..", "data", "todos.db");

const store = new TodoStore(DB_FILE);
const server = createServer(store);

server.listen(PORT, HOST, () => {
  console.log(`Todo API listening on http://${HOST}:${PORT}`);
  console.log(`Database file: ${DB_FILE}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  server.close((err) => {
    try {
      store.close();
    } catch (closeErr) {
      console.error("Error closing database:", closeErr);
      process.exitCode = 1;
    }
    if (err) {
      console.error("Error closing server:", err);
      process.exitCode = 1;
    }
    process.exit();
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
