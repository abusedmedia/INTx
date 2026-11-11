import { ownedQueryError, type AgentSqlValue } from "./agent-store.ts";

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const FIELD_TYPES = new Set(["string", "number", "boolean"]);
const MAX_FIELDS = 16;
const MAX_SCHEMA = 8_000;
const MAX_DESCRIPTION = 200;
const VALUE_LIMIT = 100_000;

export type DbFieldType = "string" | "number" | "boolean";

export type DbField = {
  name: string;
  type: DbFieldType;
  description: string;
  required: boolean;
};

export type DbOutputShape = { kind: "object"; fields: DbField[] } | { kind: "array"; fields: DbField[] };

export type AgentDbCall = {
  enabled: boolean;
  inputSchema: string;
  outputSchema: string;
  statement: string;
  params: string[];
};

export function emptyAgentDbCall(): AgentDbCall {
  return {
    enabled: false,
    inputSchema: "",
    outputSchema: "",
    statement: "",
    params: [],
  };
}

export function readAgentDbCallInput(value: unknown): { call: AgentDbCall } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Send the database call." };
  const body = value as Record<string, unknown>;
  if (
    typeof body.enabled !== "boolean" ||
    typeof body.inputSchema !== "string" ||
    typeof body.outputSchema !== "string" ||
    typeof body.statement !== "string" ||
    !Array.isArray(body.params) ||
    body.params.some((item) => typeof item !== "string")
  ) {
    return { error: "Send the database call." };
  }

  const inputText = body.inputSchema.trim();
  const outputText = body.outputSchema.trim();
  const statement = body.statement.trim();
  const params = (body.params as string[]).map((item) => item.trim());
  if (!body.enabled && !inputText && !outputText && !statement && params.length === 0) {
    return { call: emptyAgentDbCall() };
  }
  if (params.length > MAX_FIELDS) return { error: `Use at most ${MAX_FIELDS} values.` };
  for (const name of params) {
    if (!FIELD_NAME.test(name) || name.startsWith("__")) return { error: "Name each value with an input field." };
  }

  const input = readInputSchema(inputText);
  if ("error" in input) return input;
  const output = readOutputSchema(outputText);
  if ("error" in output) return output;
  if (body.enabled && output.fields.length === 0) return { error: "Paste a JSON schema for the output." };
  if (body.enabled && !statement) return { error: "Write one SELECT statement." };

  const known = new Set(input.fields.map((field) => field.name));
  for (const name of params) {
    if (!known.has(name)) return { error: `${name} is not an input field.` };
  }
  if (statement) {
    const queryError = ownedQueryError(statement, params.map(() => null));
    if (queryError === "Use agent_write to change rows." || queryError === "Use agent_schema to change tables.") {
      return { error: "Write one SELECT statement." };
    }
    if (queryError) return { error: queryError };
  } else if (params.length > 0) {
    return { error: "Write one SELECT statement." };
  }

  return {
    call: {
      enabled: body.enabled,
      inputSchema: input.schema || (body.enabled ? JSON.stringify(objectSchema([]), null, 2) : ""),
      outputSchema: output.schema,
      statement,
      params,
    },
  };
}

export function bindDbPayload(
  call: Pick<AgentDbCall, "inputSchema" | "params">,
  payload: Record<string, unknown>,
): { params: AgentSqlValue[] } | { error: string } {
  const input = readInputSchema(call.inputSchema);
  if ("error" in input) return input;
  const fields = new Map(input.fields.map((field) => [field.name, field]));
  for (const key of Object.keys(payload)) {
    if (!fields.has(key)) return { error: `${key} is not an input field.` };
  }
  for (const field of input.fields) {
    if (!field.required || Object.prototype.hasOwnProperty.call(payload, field.name)) continue;
    return { error: `Send ${field.name}.` };
  }
  const params: AgentSqlValue[] = [];
  for (const name of call.params) {
    const field = fields.get(name);
    if (!field) return { error: `${name} is not an input field.` };
    if (!Object.prototype.hasOwnProperty.call(payload, name)) {
      params.push(null);
      continue;
    }
    const read = readInputValue(field, payload[name]);
    if ("error" in read) return read;
    params.push(read.value);
  }
  return { params };
}

export function shapeDbRows(
  outputSchema: string,
  rows: readonly Record<string, string | number | null>[],
): { value: unknown } | { error: string } {
  const output = readOutputSchema(outputSchema);
  if ("error" in output) return output;
  if (output.fields.length === 0) return { error: "This agent does not accept database calls." };
  if (output.kind === "object") {
    if (rows.length === 0) return { error: "The query returned no row." };
    if (rows.length > 1) return { error: "The query returned more than one row." };
    return projectRow(rows[0] ?? {}, output.fields);
  }
  const shaped: Record<string, string | number | boolean | null>[] = [];
  for (const row of rows) {
    const projected = projectRow(row, output.fields);
    if ("error" in projected) return projected;
    shaped.push(projected.value);
  }
  return { value: shaped };
}

function readInputSchema(text: string): { fields: DbField[]; schema: string } | { error: string } {
  if (!text) return { fields: [], schema: "" };
  const parsed = parseSchema(text, "The input schema must be valid JSON.");
  if ("error" in parsed) return parsed;
  if (parsed.record.type !== "object") return { error: "The input schema must be a JSON object." };
  const fields = readFields(parsed.record);
  if ("error" in fields) return fields;
  return { fields: fields.fields, schema: JSON.stringify(objectSchema(fields.fields), null, 2) };
}

function readOutputSchema(
  text: string,
): { kind: DbOutputShape["kind"]; fields: DbField[]; schema: string } | { error: string } {
  if (!text) return { kind: "object", fields: [], schema: "" };
  const parsed = parseSchema(text, "The output schema must be valid JSON.");
  if ("error" in parsed) return parsed;
  if (parsed.record.type === "array") {
    const items = parsed.record.items;
    if (!items || typeof items !== "object" || Array.isArray(items)) {
      return { error: "The output schema must be one object or a list of objects." };
    }
    const item = items as Record<string, unknown>;
    if (item.type !== "object") return { error: "The output schema must be one object or a list of objects." };
    const fields = readFields(item);
    if ("error" in fields) return fields;
    if (fields.fields.length === 0) return { error: "The output needs at least one field." };
    return {
      kind: "array",
      fields: fields.fields,
      schema: JSON.stringify({ type: "array", items: objectSchema(fields.fields) }, null, 2),
    };
  }
  if (parsed.record.type !== "object") {
    return { error: "The output schema must be one object or a list of objects." };
  }
  const fields = readFields(parsed.record);
  if ("error" in fields) return fields;
  if (fields.fields.length === 0) return { error: "The output needs at least one field." };
  return { kind: "object", fields: fields.fields, schema: JSON.stringify(objectSchema(fields.fields), null, 2) };
}

function parseSchema(text: string, invalid: string): { record: Record<string, unknown> } | { error: string } {
  if (text.length > MAX_SCHEMA) return { error: `Keep the JSON schema within ${MAX_SCHEMA} characters.` };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: invalid };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: invalid };
  return { record: value as Record<string, unknown> };
}

function readFields(record: Record<string, unknown>): { fields: DbField[] } | { error: string } {
  if (!record.properties || typeof record.properties !== "object" || Array.isArray(record.properties)) {
    return { error: "The JSON schema must list properties." };
  }
  const properties = record.properties as Record<string, unknown>;
  const names = Object.keys(properties);
  if (names.length > MAX_FIELDS) return { error: `Define at most ${MAX_FIELDS} fields.` };
  const required = new Set<string>();
  if (record.required === undefined) {
    for (const name of names) required.add(name);
  } else if (!Array.isArray(record.required)) {
    return { error: "List required fields by name." };
  } else {
    for (const item of record.required) {
      if (typeof item !== "string" || !Object.prototype.hasOwnProperty.call(properties, item)) {
        return { error: "List required fields by name." };
      }
      required.add(item);
    }
  }
  const fields: DbField[] = [];
  for (const name of names) {
    if (!FIELD_NAME.test(name) || name.startsWith("__")) {
      return { error: "Name each field with letters, numbers, and underscores." };
    }
    const prop = properties[name];
    if (!prop || typeof prop !== "object" || Array.isArray(prop)) {
      return { error: "Each field is text, a number, or yes or no." };
    }
    const type = (prop as { type?: unknown }).type;
    if (typeof type !== "string" || !FIELD_TYPES.has(type)) {
      return { error: "Each field is text, a number, or yes or no." };
    }
    const description = (prop as { description?: unknown }).description;
    if (description !== undefined && typeof description !== "string") {
      return { error: "Keep each field description within 200 characters." };
    }
    if (typeof description === "string" && description.trim().length > MAX_DESCRIPTION) {
      return { error: "Keep each field description within 200 characters." };
    }
    fields.push({
      name,
      type: type as DbFieldType,
      description: typeof description === "string" ? description.trim() : "",
      required: required.has(name),
    });
  }
  return { fields };
}

function objectSchema(fields: readonly DbField[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const field of fields) {
    properties[field.name] = field.description
      ? { type: field.type, description: field.description }
      : { type: field.type };
    if (field.required) required.push(field.name);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

function readInputValue(field: DbField, value: unknown): { value: AgentSqlValue } | { error: string } {
  if (value === null) {
    if (field.required) return { error: `Send ${field.name}.` };
    return { value: null };
  }
  if (field.type === "string") {
    if (typeof value !== "string") return { error: `${field.name} must be text.` };
    if (value.length > VALUE_LIMIT) return { error: "A value is too long." };
    return { value };
  }
  if (field.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return { error: `${field.name} must be a number.` };
    return { value };
  }
  if (typeof value !== "boolean") return { error: `${field.name} must be yes or no.` };
  return { value: value ? 1 : 0 };
}

function projectRow(
  row: Record<string, string | number | null>,
  fields: readonly DbField[],
): { value: Record<string, string | number | boolean | null> } | { error: string } {
  const value: Record<string, string | number | boolean | null> = {};
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(row, field.name)) {
      return { error: `The query did not return ${field.name}.` };
    }
    const cell = row[field.name];
    if (cell === null) {
      if (field.required) return { error: `The query returned no value for ${field.name}.` };
      value[field.name] = null;
      continue;
    }
    if (field.type === "string") {
      if (typeof cell !== "string") return { error: `${field.name} must be text.` };
      value[field.name] = cell;
      continue;
    }
    if (field.type === "number") {
      if (typeof cell !== "number" || !Number.isFinite(cell)) return { error: `${field.name} must be a number.` };
      value[field.name] = cell;
      continue;
    }
    if (cell === 1 || cell === 0) {
      value[field.name] = cell === 1;
      continue;
    }
    return { error: `${field.name} must be yes or no.` };
  }
  return { value };
}
