import mongoose from "mongoose";

/**
 * Mongoose schema for a Todo document.
 *
 * Fields:
 *   - title: required, trimmed non-empty string (max 200 chars)
 *   - completed: boolean, defaults to false
 *   - createdAt: Date, defaults to current timestamp
 */
export const todoSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "Field 'title' is required"],
      trim: true,
      minlength: [1, "Field 'title' must be a non-empty string"],
      maxlength: [200, "Field 'title' must be at most 200 characters long"],
    },
    completed: {
      type: Boolean,
      default: false,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      immutable: true,
    },
  },
  {
    strict: "throw",
    versionKey: false,
    toJSON: {
      transform(_doc, ret) {
        return {
          id: ret._id.toString(),
          title: ret.title,
          completed: ret.completed,
          createdAt:
            ret.createdAt instanceof Date
              ? ret.createdAt.toISOString()
              : ret.createdAt,
        };
      },
    },
  }
);

export const Todo = mongoose.models.Todo ?? mongoose.model("Todo", todoSchema);
