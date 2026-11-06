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

export type ResponseSchema = {
  type: "object";
  properties: Record<string, { type: ResponseFieldType; description?: string }>;
  required: string[];
  additionalProperties: false;
};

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
  const properties: ResponseSchema["properties"] = {};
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
  return [
    "Your final reply is one JSON object and nothing else. Do not wrap it in markdown.",
    "Use these fields and no others:",
    ...fields.map((field) => {
      const description = field.description.trim();
      return description ? `- ${field.name} (${field.type}): ${description}` : `- ${field.name} (${field.type})`;
    }),
  ].join("\n");
}

export function agentCatalogLine(agent: { id: string; name: string; response_schema: string }): string {
  const name = agent.name.replace(/\s+/g, " ").trim().slice(0, 80);
  const fields = fieldsFromSchema(agent.response_schema);
  if (fields.length === 0) return `${agent.id} (${name}). Reply: {"type":"text","content":"markdown"}.`;
  const listed = fields.map((field) => `${field.name} (${field.type})`).join(", ");
  return `${agent.id} (${name}). JSON reply: ${listed}.`;
}

export function withReplyShape(description: string, fields: ResponseField[]): string {
  const note =
    fields.length === 0
      ? 'Returns {"type":"text","content":"..."} with markdown in content.'
      : `Returns a JSON object with ${fields.map((field) => `${field.name} (${field.type})`).join(", ")}.`;
  const suffix = ` ${note}`;
  const room = TOOL_DESCRIPTION_LIMIT - suffix.length;
  if (room < 1) return note.slice(0, TOOL_DESCRIPTION_LIMIT);
  return `${description.slice(0, room).trimEnd()}${suffix}`;
}

/** The object when it has each field, in order, and no others. */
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
  const value = parseObject(text);
  if (!value) return null;
  const matched = matchResponseObject(value, fields);
  if (!matched) return null;
  return JSON.stringify(matched, null, 2);
}

function parseObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const fenced = FENCE.exec(trimmed);
  const source = fenced?.[1]?.trim() ?? trimmed;
  try {
    const parsed = JSON.parse(source) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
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
