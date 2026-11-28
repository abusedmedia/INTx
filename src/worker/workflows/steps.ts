import type { FunctionParameters } from "../triggers/triggers.ts";

export const MAX_WORKFLOW_STEPS = 20;
export const MAX_WORKFLOW_NAME = 80;
export const MAX_WORKFLOW_DESCRIPTION = 2000;
export const MAX_STEP_JSON = 8000;
export const MAX_JOB_JSON = 100_000;
export const MAX_STEP_RETRIES = 5;

const STEP_ID = /^s_[a-z0-9]{8}$/;
const REF = /\{\{\s*(input|steps)\.([A-Za-z0-9_.-]+)\s*\}\}/g;
const EXACT_REF = /^\{\{\s*(input|steps)\.([A-Za-z0-9_.-]+)\s*\}\}$/;

export type WorkflowStepDef = {
  id: string;
  name: string;
  toolKey: string;
  args: unknown;
  retries: number;
};

export type WorkflowDefinition = {
  name: string;
  description: string;
  inputSchema: string;
  steps: WorkflowStepDef[];
  outputMap: string;
};

export type StepContext = {
  input: unknown;
  steps: Record<string, unknown>;
};

export function newStepId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `s_${hex}`;
}

export function readWorkflowDefinition(value: {
  name: unknown;
  description: unknown;
  inputSchema: unknown;
  steps: unknown;
  outputMap: unknown;
}): WorkflowDefinition | { error: string } {
  if (typeof value.name !== "string") return { error: "Name the workflow." };
  const name = value.name.trim();
  if (!name) return { error: "Name the workflow." };
  if (name.length > MAX_WORKFLOW_NAME) {
    return { error: `Name the workflow in ${MAX_WORKFLOW_NAME} characters or fewer.` };
  }
  const description = typeof value.description === "string" ? value.description.trim() : "";
  if (description.length > MAX_WORKFLOW_DESCRIPTION) {
    return { error: `Keep the description within ${MAX_WORKFLOW_DESCRIPTION} characters.` };
  }
  const inputSchema = typeof value.inputSchema === "string" ? value.inputSchema.trim() : "";
  const schemaError = inputSchemaError(inputSchema || "{}");
  if (schemaError) return { error: schemaError };
  const outputMap = typeof value.outputMap === "string" ? value.outputMap.trim() : "";
  if (outputMap) {
    const mapped = parseJson(outputMap);
    if ("error" in mapped) return { error: "The output mapping must be JSON." };
    if (outputMap.length > MAX_STEP_JSON) return { error: "The output mapping is too long." };
  }
  const steps = readSteps(value.steps);
  if ("error" in steps) return steps;
  return {
    name,
    description,
    inputSchema: inputSchema || "{}",
    steps,
    outputMap,
  };
}

export function readSteps(value: unknown): WorkflowStepDef[] | { error: string } {
  if (!Array.isArray(value)) return { error: "Send the steps as a list." };
  if (value.length > MAX_WORKFLOW_STEPS) {
    return { error: `Use at most ${MAX_WORKFLOW_STEPS} steps.` };
  }
  const steps: WorkflowStepDef[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const step = readStep(item);
    if ("error" in step) return step;
    if (seen.has(step.id)) return { error: "Each step needs its own id." };
    seen.add(step.id);
    steps.push(step);
  }
  return steps;
}

export function inputObjectError(schemaText: string, input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return "Send the input as a JSON object.";
  }
  let encoded = "";
  try {
    encoded = JSON.stringify(input);
  } catch {
    return "Send the input as a JSON object.";
  }
  if (encoded.length > MAX_JOB_JSON) return "The input is too long.";
  const schema = readSchema(schemaText);
  if (!schema) return null;
  const record = input as Record<string, unknown>;
  for (const name of schema.required) {
    if (record[name] === undefined) return `The input needs ${name}.`;
  }
  for (const [name, field] of Object.entries(schema.properties)) {
    if (record[name] === undefined) continue;
    if (!valueMatches(record[name], field.type)) return `${name} must be ${field.type}.`;
  }
  return null;
}

export function parametersFromSchema(schemaText: string): FunctionParameters {
  const schema = readSchema(schemaText);
  if (!schema) return { type: "object", properties: {}, required: [] };
  const properties: FunctionParameters["properties"] = {};
  for (const [name, field] of Object.entries(schema.properties)) {
    properties[name] = {
      type: field.type,
      ...(field.description ? { description: field.description } : {}),
    };
  }
  return {
    type: "object",
    properties,
    required: schema.required.filter((name) => name in properties),
  };
}

/** Replace {{input.path}} and {{steps.stepId.path}}. A string that is only a reference keeps the value's type. */
export function mapTemplate(value: unknown, context: StepContext): unknown {
  if (typeof value === "string") return mapString(value, context);
  if (Array.isArray(value)) return value.map((item) => mapTemplate(item, context));
  if (value && typeof value === "object") {
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) next[key] = mapTemplate(item, context);
    return next;
  }
  return value;
}

export function jsonText(value: unknown, limit = MAX_JOB_JSON): string | { error: string } {
  let text = "";
  try {
    text = JSON.stringify(value);
  } catch {
    return { error: "The value could not be stored." };
  }
  if (text.length > limit) return { error: "The value is too long." };
  return text;
}

function readStep(value: unknown): WorkflowStepDef | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Each step needs a tool." };
  const body = value as Record<string, unknown>;
  const id = typeof body.id === "string" && STEP_ID.test(body.id) ? body.id : newStepId();
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_WORKFLOW_NAME) return { error: "Name each step." };
  const toolKey = typeof body.toolKey === "string" ? body.toolKey.trim() : "";
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(toolKey)) return { error: "Each step needs an enabled tool." };
  if (body.args === undefined) return { error: "Each step needs an arguments object." };
  const argsText = jsonText(body.args, MAX_STEP_JSON);
  if (typeof argsText !== "string") return { error: "Each step's arguments must be JSON." };
  const retries = body.retries === undefined ? 1 : body.retries;
  if (typeof retries !== "number" || !Number.isInteger(retries) || retries < 0 || retries > MAX_STEP_RETRIES) {
    return { error: `Retries are a whole number from 0 to ${MAX_STEP_RETRIES}.` };
  }
  return { id, name, toolKey, args: body.args, retries };
}

function inputSchemaError(text: string): string | null {
  if (text.length > MAX_STEP_JSON) return "The input schema is too long.";
  const parsed = parseJson(text);
  if ("error" in parsed) return "The input schema must be a JSON object.";
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return "The input schema must be a JSON object.";
  }
  const body = parsed.value as { type?: unknown };
  if (body.type !== undefined && body.type !== "object") return "The input schema must describe an object.";
  return readSchema(text) ? null : "The input schema must describe an object.";
}

function readSchema(text: string): {
  properties: Record<string, { type: string; description?: string }>;
  required: string[];
} | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed === "{}") return { properties: {}, required: [] };
  const parsed = parseJson(trimmed);
  if ("error" in parsed || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return null;
  }
  const body = parsed.value as {
    type?: unknown;
    properties?: unknown;
    required?: unknown;
  };
  if (body.type !== undefined && body.type !== "object") return null;
  const properties: Record<string, { type: string; description?: string }> = {};
  if (body.properties !== undefined) {
    if (!body.properties || typeof body.properties !== "object" || Array.isArray(body.properties)) return null;
    for (const [name, field] of Object.entries(body.properties)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) return null;
      const type = field && typeof field === "object" && typeof (field as { type?: unknown }).type === "string"
        ? (field as { type: string }).type
        : "string";
      const description =
        field && typeof field === "object" && typeof (field as { description?: unknown }).description === "string"
          ? (field as { description: string }).description
          : undefined;
      properties[name] = { type, ...(description ? { description } : {}) };
    }
  }
  const required = Array.isArray(body.required)
    ? body.required.filter((item): item is string => typeof item === "string" && item in properties)
    : [];
  return { properties, required };
}

function valueMatches(value: unknown, type: string): boolean {
  if (type === "string") return typeof value === "string";
  if (type === "number" || type === "integer") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "object") return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (type === "array") return Array.isArray(value);
  return true;
}

function mapString(text: string, context: StepContext): unknown {
  const exact = EXACT_REF.exec(text);
  if (exact) return lookup(exact[1] ?? "", exact[2] ?? "", context);
  if (!text.includes("{{")) return text;
  return text.replace(REF, (_full, root: string, path: string) => {
    const value = lookup(root, path, context);
    if (value === undefined || value === null) return "";
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  });
}

function lookup(root: string, path: string, context: StepContext): unknown {
  const base = root === "input" ? context.input : context.steps;
  return dig(base, path.split(".").filter(Boolean));
}

function dig(value: unknown, path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function parseJson(text: string): { value: unknown } | { error: string } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return { error: "Invalid JSON." };
  }
}
