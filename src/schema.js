const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ISO_DATE_TIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function isValidIsoDateTime(value) {
  const match = ISO_DATE_TIME_REGEX.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (month < 1 || month > 12) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;

  // Verify the calendar day exists (e.g., reject Feb 30).
  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return false;
  }

  return !Number.isNaN(Date.parse(value));
}

function getValueType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") {
    return Number.isInteger(value) ? "integer" : "number";
  }
  return typeof value;
}

function matchesType(value, expectedType) {
  const actual = getValueType(value);
  if (expectedType === "number") {
    return actual === "number" || actual === "integer";
  }
  return actual === expectedType;
}

function validateValue(value, schema, fieldPath, errors) {
  if (value === null) {
    if (schema.nullable || schema.type === "null") {
      return null;
    }
    errors.push({
      field: fieldPath,
      message: `Expected type '${schema.type}' but received null`,
    });
    return value;
  }

  if (schema.type && !matchesType(value, schema.type)) {
    errors.push({
      field: fieldPath,
      message: `Expected type '${schema.type}' but received '${getValueType(value)}'`,
    });
    return value;
  }

  if (schema.enum && !schema.enum.includes(value)) {
    errors.push({
      field: fieldPath,
      message: `Must be one of: ${schema.enum.join(", ")}`,
    });
    return value;
  }

  if (typeof value === "string") {
    const normalized = schema.trim ? value.trim() : value;

    if (schema.minLength !== undefined && normalized.length < schema.minLength) {
      errors.push({
        field: fieldPath,
        message:
          schema.minLength === 1
            ? "Must be a non-empty string"
            : `Must be at least ${schema.minLength} characters long`,
      });
    }

    if (schema.maxLength !== undefined && normalized.length > schema.maxLength) {
      errors.push({
        field: fieldPath,
        message: `Must be at most ${schema.maxLength} characters long`,
      });
    }

    if (schema.pattern && !schema.pattern.test(normalized)) {
      errors.push({
        field: fieldPath,
        message: schema.patternMessage ?? `Must match pattern ${schema.pattern}`,
      });
    }

    if (schema.format === "uuid" && !UUID_REGEX.test(normalized)) {
      errors.push({
        field: fieldPath,
        message: "Must be a valid UUID",
      });
    }

    if (schema.format === "date-time" && !isValidIsoDateTime(normalized)) {
      errors.push({
        field: fieldPath,
        message: "Must be a valid ISO 8601 date-time string",
      });
    }

    return normalized;
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push({
        field: fieldPath,
        message: `Must be at least ${schema.minimum}`,
      });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push({
        field: fieldPath,
        message: `Must be at most ${schema.maximum}`,
      });
    }
    return value;
  }

  if (schema.type === "object" && schema.properties) {
    const output = {};
    const keys = Object.keys(value);

    if (schema.additionalProperties === false) {
      for (const key of keys) {
        if (!Object.hasOwn(schema.properties, key)) {
          const path = fieldPath ? `${fieldPath}.${key}` : key;
          errors.push({
            field: path,
            message: "Unknown field is not allowed",
          });
        }
      }
    }

    if (schema.required) {
      for (const reqKey of schema.required) {
        if (!Object.hasOwn(value, reqKey) || value[reqKey] === undefined) {
          const path = fieldPath ? `${fieldPath}.${reqKey}` : reqKey;
          errors.push({
            field: path,
            message: "Field is required",
          });
        }
      }
    }

    const definedKeyCount = keys.filter((k) => value[k] !== undefined).length;
    if (
      schema.minProperties !== undefined &&
      definedKeyCount < schema.minProperties
    ) {
      errors.push({
        field: fieldPath || "body",
        message:
          schema.minProperties === 1
            ? "Must provide at least one field"
            : `Must provide at least ${schema.minProperties} fields`,
      });
    }

    for (const [prop, propSchema] of Object.entries(schema.properties)) {
      const hasProp = Object.hasOwn(value, prop) && value[prop] !== undefined;
      if (!hasProp) {
        if (Object.hasOwn(propSchema, "default")) {
          output[prop] = propSchema.default;
        }
        continue;
      }
      const path = fieldPath ? `${fieldPath}.${prop}` : prop;
      output[prop] = validateValue(value[prop], propSchema, path, errors);
    }

    return output;
  }

  return value;
}

/**
 * Validate and normalize data against a JSON-Schema-style definition.
 *
 * @param {unknown} data
 * @param {object} schema
 * @returns {{ value: any, errors: Array<{ field: string, message: string }> }}
 */
export function validateSchema(data, schema) {
  const errors = [];
  if (schema.type === "object" && (data === null || typeof data !== "object" || Array.isArray(data))) {
    return {
      value: undefined,
      errors: [{ field: "body", message: "Request body must be a JSON object" }],
    };
  }
  const value = validateValue(data, schema, "", errors);
  return { value, errors };
}

/**
 * Error thrown when schema validation fails.
 */
export class ValidationError extends Error {
  /**
   * @param {Array<{ field: string, message: string }>} details
   * @param {string} [message]
   */
  constructor(details, message = "Validation failed") {
    super(message);
    this.name = "ValidationError";
    this.statusCode = 400;
    this.details = details;
  }
}

export const PRIORITY_VALUES = Object.freeze(["low", "medium", "high"]);

export const todoFields = Object.freeze({
  id: { type: "string", format: "uuid" },
  title: { type: "string", trim: true, minLength: 1, maxLength: 200 },
  description: { type: "string", trim: true, maxLength: 1000 },
  completed: { type: "boolean" },
  priority: { type: "string", enum: PRIORITY_VALUES },
  dueDate: { type: "string", format: "date-time", nullable: true },
  createdAt: { type: "string", format: "date-time" },
  updatedAt: { type: "string", format: "date-time" },
});

export const createTodoSchema = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["title"],
  properties: {
    title: todoFields.title,
    description: { ...todoFields.description, default: "" },
    completed: { ...todoFields.completed, default: false },
    priority: { ...todoFields.priority, default: "medium" },
    dueDate: { ...todoFields.dueDate, default: null },
  },
});

export const updateTodoSchema = Object.freeze({
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: {
    title: todoFields.title,
    description: todoFields.description,
    completed: todoFields.completed,
    priority: todoFields.priority,
    dueDate: todoFields.dueDate,
  },
});

export const todoRecordSchema = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "title",
    "description",
    "completed",
    "priority",
    "dueDate",
    "createdAt",
    "updatedAt",
  ],
  properties: todoFields,
});

export function validateCreateTodo(body) {
  return validateSchema(body, createTodoSchema);
}

export function validateUpdateTodo(body) {
  return validateSchema(body, updateTodoSchema);
}

export function validateTodoRecord(record) {
  return validateSchema(record, todoRecordSchema);
}
