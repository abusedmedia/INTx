export type TestProperty = {
  type: string;
  description?: string;
  enum?: readonly string[];
};

export type TestParameters = {
  type: string;
  properties: Record<string, TestProperty>;
  required: string[];
};

const POSTGRES_TEST_SQL = `SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_type = 'BASE TABLE'
  AND table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY table_schema, table_name`;

/** Prefilled Test fields for a template. Omitted keys stay empty. */
export function defaultTestText(
  pluginKey: string | null | undefined,
  parameters: TestParameters,
): Record<string, string> {
  if (pluginKey !== "postgres" || !("sql" in parameters.properties)) return {};
  return { sql: POSTGRES_TEST_SQL };
}

export function argsFromTestInput(
  parameters: TestParameters,
  text: Record<string, string>,
  flags: Record<string, boolean>,
): { args: Record<string, unknown> } | { error: string } {
  const args: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(parameters.properties)) {
    const required = parameters.required.includes(name);
    if (property.type === "boolean") {
      args[name] = flags[name] === true;
      continue;
    }
    const raw = (text[name] ?? "").trim();
    if (property.enum && property.enum.length > 0) {
      const choice = property.enum.includes(raw) ? raw : "";
      if (!choice) {
        if (required) args[name] = property.enum[0];
        continue;
      }
      args[name] = choice;
      continue;
    }
    if (!raw) {
      if (required) return { error: `Enter ${name}.` };
      continue;
    }
    if (property.type === "number") {
      const value = Number(raw);
      if (!Number.isFinite(value)) return { error: `Enter a number for ${name}.` };
      args[name] = value;
      continue;
    }
    if (property.type === "array" || property.type === "object") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return { error: `Enter JSON for ${name}.` };
      }
      if (property.type === "array" && !Array.isArray(parsed)) return { error: `Enter a list for ${name}.` };
      if (property.type === "object" && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))) {
        return { error: `Enter an object for ${name}.` };
      }
      args[name] = parsed;
      continue;
    }
    args[name] = raw;
  }
  return { args };
}

export function argsFromRawJson(
  parameters: TestParameters,
  raw: string,
): { args: Record<string, unknown> } | { error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (parameters.required.length === 0) return { args: {} };
    return { error: "Enter JSON input." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { error: "Enter valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: "Enter a JSON object." };
  }
  const input = parsed as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!(key in parameters.properties)) return { error: `${key} is not a parameter on this tool.` };
  }
  const args: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(parameters.properties)) {
    const required = parameters.required.includes(name);
    const present = Object.prototype.hasOwnProperty.call(input, name) && input[name] !== undefined;
    if (!present) {
      if (required) return { error: `Missing ${name}.` };
      if (property.type === "boolean") args[name] = false;
      continue;
    }
    const read = readRawField(property, input[name], name);
    if ("error" in read) return read;
    args[name] = read.value;
  }
  return { args };
}

function readRawField(
  property: TestProperty,
  raw: unknown,
  name: string,
): { value: unknown } | { error: string } {
  if (property.enum && property.enum.length > 0) {
    if (typeof raw !== "string" || !property.enum.includes(raw)) {
      return { error: `${name} must be one of: ${property.enum.join(", ")}.` };
    }
    return { value: raw };
  }
  if (property.type === "boolean") {
    if (typeof raw !== "boolean") return { error: `${name} must be true or false.` };
    return { value: raw };
  }
  if (property.type === "number") {
    if (typeof raw !== "number" || !Number.isFinite(raw)) return { error: `${name} must be a number.` };
    return { value: raw };
  }
  if (property.type === "array") {
    if (!Array.isArray(raw)) return { error: `${name} must be a list.` };
    return { value: raw };
  }
  if (property.type === "object") {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: `${name} must be an object.` };
    return { value: raw };
  }
  const asString = scalarStringForPlaceholder(raw);
  if (asString === null) return { error: `${name} must be text, a number, true or false, or JSON.` };
  return { value: asString };
}

function scalarStringForPlaceholder(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return null;
}

export function prettyTestOutput(output: string): string {
  try {
    return JSON.stringify(JSON.parse(output), null, 2);
  } catch {
    return output;
  }
}
