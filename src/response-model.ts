export const MAX_RESPONSE_FIELDS = 16;
export const MAX_RESPONSE_FIELD_DESCRIPTION = 200;

const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;
const TOOL_DESCRIPTION_LIMIT = 500;

export const RESPONSE_FIELD_TYPES = ["string", "number", "boolean"] as const;

export type ResponseFieldType = (typeof RESPONSE_FIELD_TYPES)[number];

export type ResponseField = {
  name: string;
  type: ResponseFieldType;
  description: string;
};

/** Any JSON Schema object passed to a model for a structured reply. */
export type ResponseSchema = Record<string, unknown>;

export const MAX_API_RESPONSE_SCHEMA = 32_000;

export class ResponseModelError extends Error {
  constructor(message = "The reply did not match the JSON model.") {
    super(message);
    this.name = "ResponseModelError";
  }
}

export function readResponseModel(value: unknown): { fields: ResponseField[] } | { error: string } {
  if (value === null) return { fields: [] };
  if (!Array.isArray(value)) return { error: "Send the JSON fields as a list." };
  if (value.length > MAX_RESPONSE_FIELDS) return { error: "Define between 1 and 16 JSON fields." };
  const fields: ResponseField[] = [];
  const names = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { error: "Name each JSON field with letters, numbers, and underscores." };
    }
    const record = item as Record<string, unknown>;
    if (typeof record.name !== "string" || !FIELD_NAME.test(record.name.trim())) {
      return { error: "Name each JSON field with letters, numbers, and underscores." };
    }
    const name = record.name.trim();
    if (names.has(name)) return { error: "Give each JSON field its own name." };
    names.add(name);
    if (!isFieldType(record.type)) return { error: "Each JSON field is text, a number, or yes or no." };
    const description = record.description === undefined ? "" : record.description;
    if (typeof description !== "string" || description.trim().length > MAX_RESPONSE_FIELD_DESCRIPTION) {
      return { error: "Keep each JSON field description within 200 characters." };
    }
    fields.push({ name, type: record.type, description: description.trim() });
  }
  return { fields };
}

export function schemaOf(fields: ResponseField[]): ResponseSchema {
  const properties: Record<string, { type: ResponseFieldType; description?: string }> = {};
  for (const field of fields) {
    properties[field.name] = field.description
      ? { type: field.type, description: field.description }
      : { type: field.type };
  }
  return {
    type: "object",
    properties,
    required: fields.map((field) => field.name),
    additionalProperties: false,
  };
}

export function schemaText(fields: ResponseField[]): string {
  if (fields.length === 0) return "";
  return JSON.stringify(schemaOf(fields));
}

export function fieldsFromSchema(text: string | null | undefined): ResponseField[] {
  const read = readResponseSchemaText(text ?? "");
  return "fields" in read ? read.fields : [];
}

/** Empty text clears the JSON reply. Non-empty text must be one object schema. */
export function readResponseSchemaText(text: string): { fields: ResponseField[] } | { error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { fields: [] };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { error: "The JSON schema must be valid JSON." };
  }
  return readResponseSchema(value);
}

export function readResponseSchema(value: unknown): { fields: ResponseField[] } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "The JSON schema must be an object with type object and properties." };
  }
  const record = value as Record<string, unknown>;
  if (record.type !== "object") {
    return { error: "The JSON schema must use type object." };
  }
  if (!record.properties || typeof record.properties !== "object" || Array.isArray(record.properties)) {
    return { error: "The JSON schema must list properties." };
  }
  const properties = record.properties as Record<string, unknown>;
  const required = Array.isArray(record.required)
    ? record.required.filter((item): item is string => typeof item === "string")
    : Object.keys(properties);
  if (required.length < 1 || required.length > MAX_RESPONSE_FIELDS) {
    return { error: "Define between 1 and 16 JSON fields." };
  }
  const fields: ResponseField[] = [];
  const seen = new Set<string>();
  for (const name of required) {
    if (!FIELD_NAME.test(name)) {
      return { error: "Name each JSON field with letters, numbers, and underscores." };
    }
    if (seen.has(name)) return { error: "Give each JSON field its own name." };
    seen.add(name);
    const prop = properties[name];
    if (!prop || typeof prop !== "object" || Array.isArray(prop)) {
      return { error: "Each property needs a type of string, number, or boolean." };
    }
    const type = (prop as { type?: unknown }).type;
    if (!isFieldType(type)) return { error: "Each JSON field is text, a number, or yes or no." };
    const description = (prop as { description?: unknown }).description;
    if (description !== undefined && typeof description !== "string") {
      return { error: "Keep each JSON field description within 200 characters." };
    }
    if (typeof description === "string" && description.trim().length > MAX_RESPONSE_FIELD_DESCRIPTION) {
      return { error: "Keep each JSON field description within 200 characters." };
    }
    fields.push({
      name,
      type,
      description: typeof description === "string" ? description.trim() : "",
    });
  }
  return { fields };
}

export function responseModelPrompt(fields: ResponseField[]): string {
  if (fields.length === 0) return "";
  return jsonSchemaPrompt(schemaOf(fields));
}

/** Empty text clears the API reply schema. Non-empty text must be one JSON object. */
export function readApiResponseSchemaText(text: string): { schema: ResponseSchema } | { empty: true } | { error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { empty: true };
  if (trimmed.length > MAX_API_RESPONSE_SCHEMA) {
    return { error: `Keep the JSON schema within ${MAX_API_RESPONSE_SCHEMA} characters.` };
  }
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { error: "The JSON schema must be valid JSON." };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "The JSON schema must be a JSON object." };
  }
  return { schema: value as ResponseSchema };
}

export function parseApiResponseSchema(text: string | null | undefined): ResponseSchema | null {
  const read = readApiResponseSchemaText(text ?? "");
  return "schema" in read ? read.schema : null;
}

export function jsonSchemaPrompt(schema: ResponseSchema): string {
  return [
    "Your final reply is one JSON value and nothing else. Do not wrap it in markdown.",
    "Match this JSON Schema:",
    JSON.stringify(schema),
  ].join("\n");
}

export function agentCatalogLine(agent: {
  id: string;
  name: string;
  /** When false, the catalog lists only database calls (no plain-language turn). Defaults to true. */
  plainLanguage?: boolean;
  apiResponseSchema?: string;
  dbCalls?: { name: string; inputSchema: string; outputSchema: string }[];
  fileCalls?: { name: string; inputSchema: string; outputSchema: string }[];
}): string {
  const name = agent.name.replace(/\s+/g, " ").trim().slice(0, 80);
  const plainLanguage = agent.plainLanguage !== false;
  const schema = parseApiResponseSchema(agent.apiResponseSchema);
  const reply = plainLanguage
    ? schema
      ? `${agent.id} (${name}). JSON reply: ${clipCatalogSchema(JSON.stringify(schema))}.`
      : `${agent.id} (${name}). Reply: {"type":"text","content":"markdown"}.`
    : `${agent.id} (${name}). Database only.`;
  const calls = (agent.dbCalls ?? []).filter((call) => call.outputSchema.trim());
  const fileCalls = (agent.fileCalls ?? []).filter((call) => call.outputSchema.trim());
  const fileListed = fileCalls
    .map((call) => {
      const input = call.inputSchema.trim();
      const output = clipCatalogSchema(call.outputSchema);
      return `File call ${call.name}. Input: ${input ? clipCatalogSchema(input) : "{}"}. Output: ${output}. Call with intx.callAgentFiles.`;
    })
    .join(" ");
  if (calls.length === 0 && !fileListed) return reply;
  const listed = calls
    .map((call) => {
      const input = call.inputSchema.trim();
      const output = clipCatalogSchema(call.outputSchema);
      const fields = `Input: ${input ? clipCatalogSchema(input) : "{}"}. Output: ${output}.`;
      return call.name ? `Database call ${call.name}. ${fields}` : `Database input: ${input ? clipCatalogSchema(input) : "{}"}. Database output: ${output}.`;
    })
    .join(" ");
  return [reply, calls.length ? listed : "", fileListed].filter(Boolean).join(" ");
}

function clipCatalogSchema(listed: string): string {
  const compact = listed.replace(/\s+/g, " ").trim();
  return compact.length > 180 ? `${compact.slice(0, 177)}...` : compact;
}

export function withReplyShape(description: string, kind: "widget" | "text" | "json" = "widget"): string {
  const note =
    kind === "text"
      ? "Returns plain text."
      : kind === "json"
        ? "Returns JSON matching this agent's API reply schema."
        : 'Returns {"type":"text","content":"..."} with markdown in content.';
  const suffix = ` ${note}`;
  const room = TOOL_DESCRIPTION_LIMIT - suffix.length;
  if (room < 1) return note.slice(0, TOOL_DESCRIPTION_LIMIT);
  return `${description.slice(0, room).trimEnd()}${suffix}`;
}

/** The object when it has each field, in order, and no others. Used for app input models. */
export function matchResponseObject(
  value: unknown,
  fields: ResponseField[],
): Record<string, string | number | boolean> | null {
  if (fields.length === 0) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== fields.length) return null;
  const ordered: Record<string, string | number | boolean> = {};
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(record, field.name)) return null;
    const raw = record[field.name];
    if (!matchesType(raw, field.type)) return null;
    ordered[field.name] = raw;
  }
  return ordered;
}

/** Canonical JSON when the text is that object, including a markdown fence. */
export function acceptReply(text: string, fields: ResponseField[]): string | null {
  if (fields.length === 0) return null;
  const value = parseJsonValue(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const matched = matchResponseObject(value, fields);
  if (!matched) return null;
  return JSON.stringify(matched, null, 2);
}

/** Any JSON value from the model, including a markdown fence. Shape is not enforced. */
export function acceptFreeReply(text: string): string | null {
  const value = parseJsonValue(text);
  if (value === undefined) return null;
  return JSON.stringify(value, null, 2);
}

function parseJsonValue(text: string): unknown {
  const trimmed = text.trim();
  const fenced = FENCE.exec(trimmed);
  const source = fenced?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(source) as unknown;
  } catch {
    return undefined;
  }
}

function matchesType(value: unknown, type: ResponseFieldType): value is string | number | boolean {
  if (type === "string") return typeof value === "string";
  if (type === "boolean") return typeof value === "boolean";
  return typeof value === "number" && Number.isFinite(value);
}

function isFieldType(value: unknown): value is ResponseFieldType {
  return value === "string" || value === "number" || value === "boolean";
}
