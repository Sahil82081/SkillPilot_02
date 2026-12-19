import mongoose from "mongoose";
import { createServer } from "./app.js";
import { Todo } from "./models/Todo.js";

const PORT = Number.parseInt(process.env.PORT ?? "3000", 10);
const HOST = process.env.HOST ?? "127.0.0.1";
const MONGODB_URI =
  process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/todo_api";

const server = createServer(Todo);

async function start() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log(`Connected to MongoDB: ${MONGODB_URI}`);

    server.listen(PORT, HOST, () => {
      console.log(`Todo API listening on http://${HOST}:${PORT}`);
    });
  } catch (err) {
    console.error("Failed to connect to MongoDB:", err.message);
    process.exit(1);
  }
}

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  server.close(async (err) => {
    try {
      await mongoose.disconnect();
    } catch (disconnectErr) {
      console.error("Error disconnecting from MongoDB:", disconnectErr);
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

start();
