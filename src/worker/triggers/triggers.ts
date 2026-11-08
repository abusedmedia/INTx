import { readApiResponseSchemaText } from "../../response-model.ts";
import { isCron } from "./cron.ts";

export const MAX_TRIGGER_INPUT = 4000;

export type TriggerInput = {
  scheduleEnabled: boolean;
  scheduleCron: string;
  scheduleInput: string;
  apiEnabled: boolean;
  apiResponseSchema: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  mcpEnabled: boolean;
};

export type TriggerSettings = TriggerInput & {
  apiTokenPrefix: string;
};

export type FunctionParameters = {
  type: "object";
  properties: Record<string, { type: string; description?: string }>;
  required: string[];
};

export const DEFAULT_FUNCTION_PARAMETERS: FunctionParameters = {
  type: "object",
  properties: {
    input: { type: "string", description: "What the agent should do." },
  },
  required: ["input"],
};

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export function emptyTriggerSettings(): TriggerSettings {
  return {
    scheduleEnabled: false,
    scheduleCron: "",
    scheduleInput: "",
    apiEnabled: false,
    apiResponseSchema: "",
    apiTokenPrefix: "",
    webhookEnabled: false,
    webhookUrl: "",
    mcpEnabled: false,
  };
}

export function isTriggerInput(value: unknown): value is TriggerInput {
  if (!value || typeof value !== "object") return false;
  const body = value as Record<string, unknown>;
  return (
    typeof body.scheduleEnabled === "boolean" &&
    typeof body.scheduleCron === "string" &&
    typeof body.scheduleInput === "string" &&
    typeof body.apiEnabled === "boolean" &&
    typeof body.apiResponseSchema === "string" &&
    typeof body.webhookEnabled === "boolean" &&
    typeof body.webhookUrl === "string" &&
    typeof body.mcpEnabled === "boolean"
  );
}

export function normalizeTriggerInput(input: TriggerInput): TriggerInput {
  return {
    scheduleEnabled: input.scheduleEnabled,
    scheduleCron: input.scheduleCron.trim(),
    scheduleInput: input.scheduleInput.trim(),
    apiEnabled: input.apiEnabled,
    apiResponseSchema: typeof input.apiResponseSchema === "string" ? input.apiResponseSchema.trim() : "",
    webhookEnabled: input.webhookEnabled,
    webhookUrl: input.webhookUrl.trim(),
    mcpEnabled: input.mcpEnabled,
  };
}

/** Validates triggers and returns the API reply schema text to store. */
export function readTriggerInput(
  input: TriggerInput,
): { input: TriggerInput; apiResponseSchema: string } | { error: string } {
  const normalized = normalizeTriggerInput(input);
  if (normalized.scheduleCron.length > 80) return { error: "Use a five-field cron expression in UTC." };
  if (normalized.scheduleInput.length > MAX_TRIGGER_INPUT) {
    return { error: `Keep the schedule input within ${MAX_TRIGGER_INPUT} characters.` };
  }
  if (normalized.webhookUrl.length > 2000) return { error: "Keep the webhook URL within 2000 characters." };

  const read = readApiResponseSchemaText(normalized.apiResponseSchema);
  if ("error" in read) return { error: read.error };
  if (normalized.apiEnabled && "empty" in read) {
    return { error: "Paste a JSON schema for the API reply." };
  }
  const apiResponseSchema = "schema" in read ? JSON.stringify(read.schema, null, 2) : "";

  if (normalized.scheduleEnabled && !isCron(normalized.scheduleCron)) {
    return { error: "Use a five-field cron expression in UTC." };
  }
  if (normalized.webhookEnabled) {
    const urlError = webhookUrlError(normalized.webhookUrl);
    if (urlError) return { error: urlError };
  }
  return {
    input: { ...normalized, apiResponseSchema },
    apiResponseSchema,
  };
}

export function triggerError(input: TriggerInput): string | null {
  const read = readTriggerInput(input);
  return "error" in read ? read.error : null;
}

export function webhookUrlError(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Enter an http or https webhook URL.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "Enter an http or https webhook URL.";
  }
  if (!url.hostname) return "Enter an http or https webhook URL.";
  return null;
}

export function readFunctionParameters(
  text: string,
): { parameters: FunctionParameters } | { error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { parameters: DEFAULT_FUNCTION_PARAMETERS };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { error: "Function parameters must be a JSON object." };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "Function parameters must be a JSON object." };
  }
  const record = value as Record<string, unknown>;
  if (record.type !== undefined && record.type !== "object") {
    return { error: "Function parameters must be a JSON object." };
  }
  const properties = record.properties ?? DEFAULT_FUNCTION_PARAMETERS.properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) {
    return { error: "Function parameters need a properties object." };
  }
  const entries = Object.entries(properties as Record<string, unknown>);
  if (entries.length < 1 || entries.length > 16) {
    return { error: "Define between 1 and 16 function parameters." };
  }
  const parsed: FunctionParameters["properties"] = {};
  for (const [key, raw] of entries) {
    if (!PARAM_NAME.test(key)) {
      return { error: "Name each parameter with letters, numbers, and underscores." };
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { error: "Each parameter needs a type." };
    }
    const prop = raw as Record<string, unknown>;
    if (typeof prop.type !== "string" || prop.type.trim().length < 1 || prop.type.length > 32) {
      return { error: "Each parameter needs a type." };
    }
    if (
      prop.description !== undefined &&
      (typeof prop.description !== "string" || prop.description.length > 200)
    ) {
      return { error: "Keep each parameter description within 200 characters." };
    }
    parsed[key] =
      typeof prop.description === "string"
        ? { type: prop.type.trim(), description: prop.description }
        : { type: prop.type.trim() };
  }
  let required: string[] = [];
  if (record.required !== undefined) {
    if (!Array.isArray(record.required) || record.required.some((item) => typeof item !== "string")) {
      return { error: "Required parameters must be a list of names." };
    }
    required = record.required;
    if (required.some((name) => !(name in parsed))) {
      return { error: "Required parameters must be listed in properties." };
    }
  }
  return { parameters: { type: "object", properties: parsed, required } };
}

export function inputFromToolArguments(args: Record<string, unknown>): string {
  if (typeof args.input === "string") return args.input.slice(0, MAX_TRIGGER_INPUT);
  const keys = Object.keys(args);
  if (keys.length === 0) return "";
  return JSON.stringify(args).slice(0, MAX_TRIGGER_INPUT);
}

const AGENT_RUN_PATH = /^\/api\/agents\/[^/]+\/run$/;
const AGENT_RUN_STATUS_PATH = /^\/api\/agents\/[^/]+\/runs\/[^/]+$/;

export function isAgentRunRequest(method: string, path: string): boolean {
  if (method === "POST" && AGENT_RUN_PATH.test(path)) return true;
  return method === "GET" && AGENT_RUN_STATUS_PATH.test(path);
}

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function tokenHashMatches(hash: string, token: string): Promise<boolean> {
  if (!hash || !token) return false;
  const actual = await hashToken(token);
  return timingSafeEqual(actual, hash);
}

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}
