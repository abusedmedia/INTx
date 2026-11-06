import { transform } from "sucrase";
import { isToolKey } from "../../tools/select.ts";
import type { ToolParameters, ToolProperty } from "../../tools/types.ts";
import { choiceWidgetPrompt } from "../../widgets/registry.ts";

export const MAX_CRAFTED_PROMPT = 2000;
export const MAX_CRAFTED_MESSAGE = 4000;
export const MAX_CRAFTED_NAME = 80;
export const MAX_CRAFTED_DESCRIPTION = 1000;
export const MAX_CRAFTED_CODE = 12_000;
export const MAX_CRAFTED_PROPERTIES = 12;
export const CRAFTED_MAX_RESULT = 8000;
export const CRAFTED_CPU_MS = 100;
export const CRAFTED_SUBREQUESTS = 20;
export const CRAFTED_COMPATIBILITY_DATE = "2026-10-19";

const PROPERTY_TYPES = new Set(["string", "number", "boolean", "object", "array"]);
const PROPERTY_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const RUN_EXPORT = /export\s+(?:async\s+)?function\s+run\b/;

const BANNED: { pattern: RegExp; message: string }[] = [
  { pattern: /(^|[;\n])\s*import\s/m, message: "A tool cannot import other code." },
  { pattern: /\bimport\s*\(/, message: "A tool cannot import other code." },
  { pattern: /\bimport\s*\.\s*meta\b/, message: "A tool cannot import other code." },
  { pattern: /\brequire\s*\(/, message: "A tool cannot import other code." },
  { pattern: /\beval\s*\(/, message: "A tool cannot evaluate a string." },
  { pattern: /\bFunction\s*\(/, message: "A tool cannot evaluate a string." },
  { pattern: /cloudflare:/, message: "A tool cannot use Worker bindings." },
];

export const CRAFTED_MAIN = `import { run } from "./tool.js";

const MAX_RESULT = ${CRAFTED_MAX_RESULT};

export default {
  async fetch(request) {
    let args = {};
    let secrets = {};
    try {
      const body = await request.json();
      if (body && typeof body === "object" && !Array.isArray(body)) {
        if (body.args && typeof body.args === "object" && !Array.isArray(body.args)) args = body.args;
        if (body.secrets && typeof body.secrets === "object" && !Array.isArray(body.secrets)) secrets = body.secrets;
      }
    } catch {
      args = {};
      secrets = {};
    }
    const value = await run(args, secrets);
    let json;
    try {
      json = JSON.stringify(value === undefined ? null : value);
    } catch {
      return Response.json({ error: "The tool result is not JSON." });
    }
    if (typeof json !== "string" || json.length > MAX_RESULT) {
      return Response.json({ error: "The tool result is too long." });
    }
    return new Response(json, { headers: { "content-type": "application/json; charset=utf-8" } });
  },
};
`;

export type CraftedDraft = {
  name: string;
  description: string;
  parameters: ToolParameters;
  code: string;
};

export type CraftedWorkerCode = {
  compatibilityDate: string;
  mainModule: string;
  modules: Record<string, string>;
  globalOutbound: Fetcher | null;
  limits: { cpuMs: number; subRequests: number };
};

export const EMPTY_TOOL_PARAMETERS: ToolParameters = {
  type: "object",
  properties: {},
  required: [],
};

export function defaultToolName(existingCount: number): string {
  const count = Number.isInteger(existingCount) && existingCount > 0 ? existingCount : 0;
  return `Code tool ${count + 1}`;
}

export function generateToolId(taken: ReadonlySet<string>): string | null {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const id = `t${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
    if (isToolKey(id) && !taken.has(id)) return id;
  }
  return null;
}

export function normalizeCraftedKey(value: string): { key: string } | { error: string } {
  const key = value.trim();
  if (!isToolKey(key)) return { error: "Use a lowercase id of letters, numbers, and underscores." };
  return { key };
}

export function normalizeCraftedName(value: string): { name: string } | { error: string } {
  const name = value.trim();
  if (name.length < 1) return { error: "Name the tool." };
  if (name.length > MAX_CRAFTED_NAME) {
    return { error: `Name the tool in ${MAX_CRAFTED_NAME} characters or fewer.` };
  }
  return { name };
}

export function normalizeCraftedDescription(value: string): { description: string } | { error: string } {
  const description = value.trim();
  if (description.length > MAX_CRAFTED_DESCRIPTION) {
    return { error: `Describe the tool in ${MAX_CRAFTED_DESCRIPTION} characters or fewer.` };
  }
  return { description };
}

export function serializeCraftedDraft(draft: CraftedDraft): string {
  return JSON.stringify({
    name: draft.name,
    description: draft.description,
    parameters: draft.parameters,
    code: draft.code,
  });
}

export function craftedToolPrompt(): string {
  return [
    "You help the person configure and write one INTx code tool.",
    "Answer in plain sentences. Explain Settings and Triggers when asked; those are edited in the sidebar, and you cannot change them.",
    "Only when creating or changing the tool, also return the whole tool as one JSON object in a json fence.",
    "When you are only answering or guiding, do not return a json fence.",
    "When the person asks for a tool change, return the whole tool again and keep what they did not mention.",
    "The object has name, description, parameters, and code.",
    "name is a short label.",
    "description tells a model when to call the tool, then what it returns.",
    "parameters is an object with type \"object\", properties, and required.",
    "Each property has a type of string, number, boolean, object, or array, and a short description.",
    "required lists the property names that must be present. Use an empty array when nothing is required.",
    "code is a JavaScript module. Export one function: export async function run(args, secrets) { ... }",
    "run receives the arguments object and a secrets object, and returns a JSON object.",
    "secrets holds the Worker secret values named on the tool. The values are filled when the tool runs. Do not write a credential in the source.",
    "If a required value is missing or the wrong type, throw an Error with a short message.",
    "run may call fetch for an http or https URL, read the response, and return a short JSON object.",
    "Do not import code. Do not open a raw socket. Do not call eval or Function. Do not use Node.js or Worker bindings.",
    "Do not put a credential, token, or secret in the source.",
    "Example: {\"name\":\"Add\",\"description\":\"Adds two numbers. Use when the person asks for a sum. Returns the sum.\",\"parameters\":{\"type\":\"object\",\"properties\":{\"a\":{\"type\":\"number\",\"description\":\"First number.\"},\"b\":{\"type\":\"number\",\"description\":\"Second number.\"}},\"required\":[\"a\",\"b\"]},\"code\":\"export async function run(args) { return { sum: Number(args.a) + Number(args.b) }; }\"}",
    "When the person must choose before you can continue, the reply is a widget and nothing else.",
    choiceWidgetPrompt(),
    "Use that widget reply only for the choice.",
  ].join("\n");
}

export function craftedTurnPrompt(current: CraftedDraft | null, secretNames: readonly string[] = []): string {
  const base = craftedToolPrompt();
  const named = secretNames.length
    ? `The secrets argument has these keys: ${secretNames.join(", ")}.`
    : "The secrets argument is empty until secrets are saved on the tool.";
  if (!current) {
    return `${base}\n${named}\nThere is no tool yet. Answer and guide until they ask you to write it, then return the first tool JSON.`;
  }
  return [base, named, "The current tool follows.", "```json", serializeCraftedDraft(current), "```"].join("\n");
}

export function craftedChatReply(text: string): { draft: CraftedDraft | null; reply: string; error: string | null } {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const reply = text.replace(/```(?:json)?\s*[\s\S]*?```/gi, "").trim();
  if (fenced) {
    const draft = acceptCraftedDraft(fenced[1]);
    if ("error" in draft) return { draft: null, reply, error: draft.error };
    return { draft, reply: reply || "Updated the tool.", error: null };
  }
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    const draft = acceptCraftedDraft(trimmed);
    if (!("error" in draft)) return { draft, reply: "", error: null };
  }
  return { draft: null, reply: trimmed, error: null };
}

export function keyFromName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
  let key = slug.replace(/^[0-9_]+/, "");
  if (!key) key = "tool";
  key = key.slice(0, 64);
  return isToolKey(key) ? key : "tool";
}

export function uniqueToolKey(name: string, taken: ReadonlySet<string>): string | null {
  const base = keyFromName(name);
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n += 1) {
    const suffix = `_${n}`;
    const key = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    if (isToolKey(key) && !taken.has(key)) return key;
  }
  return null;
}

export function craftedWorkerCode(source: string, outbound: Fetcher | null): CraftedWorkerCode {
  return {
    compatibilityDate: CRAFTED_COMPATIBILITY_DATE,
    mainModule: "index.js",
    modules: {
      "index.js": CRAFTED_MAIN,
      "tool.js": source,
    },
    globalOutbound: outbound,
    limits: { cpuMs: CRAFTED_CPU_MS, subRequests: CRAFTED_SUBREQUESTS },
  };
}

export function acceptCraftedCode(
  value: string,
  exportError = "Export async function run(args).",
): { code: string } | { error: string } {
  const code = value.trim();
  if (code.length < 1) return { error: "The tool has no code." };
  if (code.length > MAX_CRAFTED_CODE) return { error: "The tool code is too long." };
  if (code.includes("\0")) return { error: "The tool code could not be read." };
  if (!RUN_EXPORT.test(code)) return { error: exportError };
  const withoutRun = code.replace(RUN_EXPORT, "function run");
  if (/(^|[;\n])\s*export\b/m.test(withoutRun)) return { error: "Export only run." };
  for (const banned of BANNED) {
    if (banned.pattern.test(code)) return { error: banned.message };
  }
  const parsed = syntaxError(code);
  if (parsed) return { error: parsed };
  return { code };
}

export function acceptCraftedDraft(text: string): CraftedDraft | { error: string } {
  const value = readJson(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "The model did not return a tool." };
  }
  const body = value as Record<string, unknown>;
  if (typeof body.name !== "string" || typeof body.description !== "string" || typeof body.code !== "string") {
    return { error: "The model did not return a tool." };
  }
  const named = normalizeCraftedName(body.name);
  if ("error" in named) return named;
  const name = named.name;
  const description = body.description.trim();
  if (description.length < 1) return { error: "Describe when to call the tool." };
  if (description.length > MAX_CRAFTED_DESCRIPTION) {
    return { error: `Describe the tool in ${MAX_CRAFTED_DESCRIPTION} characters or fewer.` };
  }
  const parameters = acceptParameters(body.parameters);
  if ("error" in parameters) return parameters;
  const code = acceptCraftedCode(body.code);
  if ("error" in code) return code;
  return { name, description, parameters, code: code.code };
}

export function acceptParameters(value: unknown): ToolParameters | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "The tool payload must be an object." };
  }
  const body = value as Record<string, unknown>;
  if (body.type !== "object") return { error: "The tool payload must be an object." };
  if (!body.properties || typeof body.properties !== "object" || Array.isArray(body.properties)) {
    return { error: "The tool payload must list its fields." };
  }
  const entries = Object.entries(body.properties as Record<string, unknown>);
  if (entries.length > MAX_CRAFTED_PROPERTIES) return { error: "The tool has too many fields." };
  const properties: Record<string, ToolProperty> = {};
  for (const [name, property] of entries) {
    if (!PROPERTY_NAME.test(name)) return { error: "A field name must start with a letter." };
    if (!property || typeof property !== "object" || Array.isArray(property)) {
      return { error: "Each field needs a type." };
    }
    const record = property as Record<string, unknown>;
    if (typeof record.type !== "string" || !PROPERTY_TYPES.has(record.type)) {
      return { error: "Each field type must be string, number, boolean, object, or array." };
    }
    const description = typeof record.description === "string" ? record.description.trim() : "";
    if (description.length > 240) return { error: "A field description is too long." };
    properties[name] = description ? { type: record.type, description } : { type: record.type };
  }
  if (!Array.isArray(body.required)) return { error: "List the required fields." };
  const required: string[] = [];
  for (const item of body.required) {
    if (typeof item !== "string" || !Object.hasOwn(properties, item)) {
      return { error: "Each required field must be a parameter." };
    }
    if (!required.includes(item)) required.push(item);
  }
  return { type: "object", properties, required };
}

function readJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fenced?.[1] ?? text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
}

function syntaxError(code: string): string | null {
  try {
    transform(code, { transforms: [], disableESTransforms: true });
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The tool code could not be read.";
    return `The tool code could not be read. ${message}`.slice(0, 300);
  }
}
