import { MAX_ARTIFACT_TEXT } from "../../tools/artifacts/paths.ts";

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const FIELD_TYPES = new Set(["string", "number", "boolean"]);
const MAX_FIELDS = 16;
const MAX_CALLS = 16;
const MAX_SCHEMA = 8_000;
const MAX_DESCRIPTION = 200;
const VALUE_LIMIT = 100_000;
const ARG_LIMIT = 200;

export const FILE_OPERATIONS = ["listTree", "readFile", "writeFile", "search"] as const;
export type FileOperation = (typeof FILE_OPERATIONS)[number];

const OPERATION_ARGS: Record<FileOperation, { names: string[]; required: string[] }> = {
  listTree: { names: ["path", "ref"], required: [] },
  readFile: { names: ["path", "ref"], required: ["path"] },
  writeFile: { names: ["path", "content", "ref", "message"], required: ["path", "content"] },
  search: { names: ["query", "path", "ref"], required: ["query"] },
};

export type FileField = {
  name: string;
  type: "string" | "number" | "boolean" | "array" | "object";
  required: boolean;
};

export type AgentFileCall = {
  name: string;
  enabled: boolean;
  operation: FileOperation;
  inputSchema: string;
  outputSchema: string;
  literals: Record<string, string>;
  params: Record<string, string>;
};

export function readAgentFileCallsInput(value: unknown): { calls: AgentFileCall[] } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Send the file calls." };
  const files = (value as { files?: unknown }).files;
  if (!Array.isArray(files)) return { error: "Send the file calls." };
  if (files.length > MAX_CALLS) return { error: `Save at most ${MAX_CALLS} file calls.` };
  const calls: AgentFileCall[] = [];
  const names = new Set<string>();
  for (const item of files) {
    const read = readAgentFileCallInput(item);
    if ("error" in read) return read;
    if (blankCall(read.call)) continue;
    if (names.has(read.call.name)) {
      return { error: read.call.name ? `${read.call.name} is already a file call.` : "Name each file call." };
    }
    names.add(read.call.name);
    calls.push(read.call);
  }
  return { calls };
}

export function selectAgentFileCall(
  calls: readonly AgentFileCall[],
  name: string,
): AgentFileCall | { error: string } {
  const enabled = calls.filter((call) => call.enabled);
  if (name) {
    const found = enabled.find((call) => call.name === name);
    if (!found) return { error: "This agent does not accept that file call." };
    return found;
  }
  if (enabled.length === 1) return enabled[0]!;
  if (enabled.length === 0) return { error: "This agent does not accept file calls." };
  return { error: "Name the file call." };
}

export function readAgentFileCallInput(value: unknown): { call: AgentFileCall } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Send the file call." };
  const body = value as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const operation = typeof body.operation === "string" ? body.operation : "";
  const inputText = schemaText(body.inputSchema);
  const outputText = schemaText(body.outputSchema);
  const literals = readStringMap(body.literals);
  const params = readStringMap(body.params);
  if (
    typeof body.enabled !== "boolean" ||
    inputText === null ||
    outputText === null ||
    !literals ||
    !params ||
    (body.name !== undefined && typeof body.name !== "string")
  ) {
    return { error: "Send the file call." };
  }
  if (!name && !body.enabled && !operation && !inputText && !outputText && !Object.keys(literals).length && !Object.keys(params).length) {
    return { call: emptyFileCall() };
  }
  if (!name || !FIELD_NAME.test(name) || name.startsWith("__")) {
    return { error: "Name each file call with letters, numbers, and underscores." };
  }
  if (!FILE_OPERATIONS.includes(operation as FileOperation)) {
    return { error: "Choose list, read, write, or search." };
  }
  const spec = OPERATION_ARGS[operation as FileOperation];
  const known = new Set(spec.names);
  for (const key of Object.keys(literals)) {
    if (!known.has(key)) return { error: `${key} is not an argument of this operation.` };
  }
  for (const key of Object.keys(params)) {
    if (!known.has(key)) return { error: `${key} is not an argument of this operation.` };
    if (Object.prototype.hasOwnProperty.call(literals, key)) {
      return { error: `${key} is both a fixed value and an input field.` };
    }
  }
  for (const key of spec.required) {
    if (!Object.prototype.hasOwnProperty.call(literals, key) && !Object.prototype.hasOwnProperty.call(params, key)) {
      return { error: `${key} needs a fixed value or an input field.` };
    }
  }
  for (const [key, literal] of Object.entries(literals)) {
    const limit = key === "content" ? MAX_ARTIFACT_TEXT : ARG_LIMIT;
    if (!literal.trim() || literal.length > limit) return { error: `Enter ${key}.` };
  }
  const input = readInputSchema(inputText);
  if ("error" in input) return input;
  const output = readOutputSchema(outputText);
  if ("error" in output) return output;
  if (body.enabled && !inputText) return { error: "Paste a JSON schema for the input." };
  if (body.enabled && output.fields.length === 0) return { error: "Paste a JSON schema for the output." };
  const fields = new Map(input.fields.map((field) => [field.name, field]));
  for (const fieldName of Object.values(params)) {
    const field = fields.get(fieldName);
    if (!field) return { error: `${fieldName} is not an input field.` };
    if (field.type !== "string") return { error: `${fieldName} must be text.` };
  }
  return {
    call: {
      name,
      enabled: body.enabled,
      operation: operation as FileOperation,
      inputSchema: input.schema,
      outputSchema: output.schema,
      literals,
      params,
    },
  };
}

export function bindFilePayload(
  call: Pick<AgentFileCall, "inputSchema" | "literals" | "params">,
  payload: Record<string, unknown>,
): { args: Record<string, string> } | { error: string } {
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
  const args: Record<string, string> = { ...call.literals };
  for (const [arg, fieldName] of Object.entries(call.params)) {
    const field = fields.get(fieldName);
    if (!field) return { error: `${fieldName} is not an input field.` };
    if (!Object.prototype.hasOwnProperty.call(payload, fieldName)) continue;
    const read = readInputValue(field, payload[fieldName]);
    if ("error" in read) return read;
    if (typeof read.value !== "string") return { error: `${fieldName} must be text.` };
    args[arg] = read.value;
  }
  return { args };
}

export function checkFileResult(outputSchema: string, value: unknown): { ok: true } | { error: string } {
  const output = readOutputSchema(outputSchema);
  if ("error" in output) return output;
  if (output.kind === "array") {
    if (!Array.isArray(value)) return { error: "The result does not match the output schema." };
    for (const item of value) {
      const checked = checkFields(item, output.fields);
      if ("error" in checked) return checked;
    }
    return { ok: true };
  }
  return checkFields(value, output.fields);
}

function emptyFileCall(): AgentFileCall {
  return {
    name: "",
    enabled: false,
    operation: "listTree",
    inputSchema: "",
    outputSchema: "",
    literals: {},
    params: {},
  };
}

function blankCall(call: AgentFileCall): boolean {
  return (
    !call.name &&
    !call.enabled &&
    !call.inputSchema &&
    !call.outputSchema &&
    Object.keys(call.literals).length === 0 &&
    Object.keys(call.params).length === 0
  );
}

function readStringMap(value: unknown): Record<string, string> | null {
  if (value === undefined || value === null || value === "") return {};
  let record: unknown = value;
  if (typeof value === "string") {
    try {
      record = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(record)) {
    if (typeof item !== "string") return null;
    out[key] = item;
  }
  return out;
}

function schemaText(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "object" && !Array.isArray(value)) {
    try {
      return JSON.stringify(value);
    } catch {
      return null;
    }
  }
  return null;
}

function readInputSchema(text: string): { fields: FileField[]; schema: string } | { error: string } {
  if (!text) return { fields: [], schema: "" };
  const parsed = parseSchema(text, "The input schema must be valid JSON.");
  if ("error" in parsed) return parsed;
  if (parsed.record.type !== "object") return { error: "The input schema must be a JSON object." };
  const fields = readFields(parsed.record, false);
  if ("error" in fields) return fields;
  return { fields: fields.fields, schema: JSON.stringify(objectSchema(fields.fields), null, 2) };
}

function readOutputSchema(
  text: string,
): { kind: "object" | "array"; fields: FileField[]; schema: string } | { error: string } {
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
    const fields = readFields(item, true);
    if ("error" in fields) return fields;
    if (fields.fields.length === 0) return { error: "The output needs at least one field." };
    return { kind: "array", fields: fields.fields, schema: text };
  }
  if (parsed.record.type !== "object") {
    return { error: "The output schema must be one object or a list of objects." };
  }
  const fields = readFields(parsed.record, true);
  if ("error" in fields) return fields;
  if (fields.fields.length === 0 && text) return { error: "The output needs at least one field." };
  return { kind: "object", fields: fields.fields, schema: text };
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

function readFields(record: Record<string, unknown>, allowNested: boolean): { fields: FileField[] } | { error: string } {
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
  const fields: FileField[] = [];
  for (const name of names) {
    if (!FIELD_NAME.test(name) || name.startsWith("__")) {
      return { error: "Name each field with letters, numbers, and underscores." };
    }
    const prop = properties[name];
    if (!prop || typeof prop !== "object" || Array.isArray(prop)) {
      return { error: "Each field is text, a number, or yes or no." };
    }
    const typeValue = (prop as { type?: unknown }).type;
    const type = fieldType(typeValue);
    if (!type) {
      if (!allowNested || (typeValue !== "array" && typeValue !== "object")) {
        return { error: "Each field is text, a number, or yes or no." };
      }
      fields.push({
        name,
        type: typeValue === "array" ? "array" : "object",
        required: required.has(name),
      });
      continue;
    }
    fields.push({ name, type: type.type, required: required.has(name) && !type.nullable });
  }
  return { fields };
}

function fieldType(value: unknown): { type: FileField["type"]; nullable: boolean } | null {
  if (typeof value === "string" && FIELD_TYPES.has(value)) return { type: value as FileField["type"], nullable: false };
  if (value === "integer") return { type: "number", nullable: false };
  return null;
}

function objectSchema(fields: readonly FileField[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const field of fields) {
    properties[field.name] = { type: field.type };
    if (field.required) required.push(field.name);
  }
  return { type: "object", properties, required, additionalProperties: true };
}

function readInputValue(
  field: FileField,
  value: unknown,
): { value: string | number | boolean | null } | { error: string } {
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
  return { value };
}

function checkFields(value: unknown, fields: readonly FileField[]): { ok: true } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "The result does not match the output schema." };
  }
  const record = value as Record<string, unknown>;
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(record, field.name)) {
      if (field.required) return { error: "The result does not match the output schema." };
      continue;
    }
    const cell = record[field.name];
    if (cell === null || cell === undefined) {
      if (field.required) return { error: "The result does not match the output schema." };
      continue;
    }
    if (field.type === "array" && !Array.isArray(cell)) {
      return { error: "The result does not match the output schema." };
    }
    if (field.type === "object" && (!cell || typeof cell !== "object" || Array.isArray(cell))) {
      return { error: "The result does not match the output schema." };
    }
    if (field.type === "string" && typeof cell !== "string") {
      return { error: "The result does not match the output schema." };
    }
    if (field.type === "number" && (typeof cell !== "number" || !Number.isFinite(cell))) {
      return { error: "The result does not match the output schema." };
    }
    if (field.type === "boolean" && typeof cell !== "boolean") {
      return { error: "The result does not match the output schema." };
    }
  }
  return { ok: true };
}
