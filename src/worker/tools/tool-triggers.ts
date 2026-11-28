import { remoteToolName } from "../../tools/mcp/offer.ts";
import { MAX_TRIGGER_INPUT, webhookUrlError } from "../triggers/triggers.ts";
import { isCron } from "../triggers/cron.ts";

/** Large enough for a Dropbox base64 image upload on the tool API. */
const MAX_CALL_INPUT = 500_000;
const MAX_TOOL_CALLER = 64;

export type ToolTriggerInput = {
  scheduleEnabled: boolean;
  scheduleCron: string;
  scheduleInput: string;
  apiEnabled: boolean;
  webhookEnabled: boolean;
  webhookUrl: string;
  mcpEnabled: boolean;
};

export type ToolTriggerSettings = ToolTriggerInput & {
  apiTokenPrefix: string;
};

export type ToolCallTrigger = "schedule" | "api" | "agent" | "app" | "mcp";

export type ToolWebhookBody = {
  trigger: ToolCallTrigger;
  input: unknown;
  output: string;
  status: "done" | "error";
  error: string | null;
};

export function emptyToolTriggers(): ToolTriggerSettings {
  return {
    scheduleEnabled: false,
    scheduleCron: "",
    scheduleInput: "",
    apiEnabled: false,
    apiTokenPrefix: "",
    webhookEnabled: false,
    webhookUrl: "",
    mcpEnabled: false,
  };
}

export function isToolTriggerInput(value: unknown): value is ToolTriggerInput {
  if (!value || typeof value !== "object") return false;
  const body = value as Record<string, unknown>;
  return (
    typeof body.scheduleEnabled === "boolean" &&
    typeof body.scheduleCron === "string" &&
    typeof body.scheduleInput === "string" &&
    typeof body.apiEnabled === "boolean" &&
    typeof body.webhookEnabled === "boolean" &&
    typeof body.webhookUrl === "string" &&
    typeof body.mcpEnabled === "boolean"
  );
}

export function normalizeToolTriggerInput(input: ToolTriggerInput): ToolTriggerInput {
  return {
    scheduleEnabled: input.scheduleEnabled,
    scheduleCron: input.scheduleCron.trim(),
    scheduleInput: input.scheduleInput.trim(),
    apiEnabled: input.apiEnabled,
    webhookEnabled: input.webhookEnabled,
    webhookUrl: input.webhookUrl.trim(),
    mcpEnabled: input.mcpEnabled,
  };
}

export function toolTriggerError(input: ToolTriggerInput, mcpServer: boolean): string | null {
  if (input.scheduleCron.length > 80) return "Use a five-field cron expression in UTC.";
  if (input.scheduleInput.length > MAX_TRIGGER_INPUT) {
    return `Keep the schedule input within ${MAX_TRIGGER_INPUT} characters.`;
  }
  if (input.webhookUrl.length > 2000) return "Keep the webhook URL within 2000 characters.";
  if (input.scheduleEnabled && !isCron(input.scheduleCron)) {
    return "Use a five-field cron expression in UTC.";
  }
  if (input.scheduleEnabled || input.scheduleInput.length > 0) {
    const inputError = scheduleInputError(input.scheduleInput, mcpServer && input.scheduleEnabled);
    if (inputError) return inputError;
  }
  if (input.webhookEnabled) {
    const urlError = webhookUrlError(input.webhookUrl);
    if (urlError) return urlError;
  }
  return null;
}

export function scheduleInputError(text: string, mcpServer: boolean): string | null {
  const trimmed = text.trim();
  if (!trimmed) return mcpServer ? "Name the MCP tool to call." : null;
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return mcpServer
      ? "Send the MCP tool name and arguments as a JSON object."
      : "Send the arguments as a JSON object.";
  }
  const parsed = mcpServer ? readMcpCall(value) : readArgumentsObject(value);
  return "error" in parsed ? parsed.error : null;
}

export function readArgumentsObject(value: unknown): { arguments: Record<string, unknown> } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "Send the arguments as a JSON object." };
  }
  let encoded = "";
  try {
    encoded = JSON.stringify(value);
  } catch {
    return { error: "Send the arguments as a JSON object." };
  }
  if (encoded.length > MAX_CALL_INPUT) return { error: "The input is too long." };
  return { arguments: value as Record<string, unknown> };
}

export function readMcpCall(
  value: unknown,
): { name: string; arguments: Record<string, unknown> } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "Send the MCP tool name and arguments as a JSON object." };
  }
  const record = value as Record<string, unknown>;
  const name = remoteToolName(typeof record.name === "string" ? record.name : "");
  if (!name) return { error: "Name the MCP tool to call." };
  if (record.arguments === undefined) return { name, arguments: {} };
  const args = readArgumentsObject(record.arguments);
  if ("error" in args) return { error: "Send arguments as a JSON object." };
  return { name, arguments: args.arguments };
}

export function readApiBody(
  text: string,
  mcpServer: boolean,
): { value: unknown } | { error: string } {
  const trimmed = text.trim();
  if (!trimmed) {
    return mcpServer ? { error: "Name the MCP tool to call." } : { value: {} };
  }
  if (trimmed.length > MAX_CALL_INPUT) return { error: "The input is too long." };
  try {
    return { value: JSON.parse(trimmed) as unknown };
  } catch {
    return {
      error: mcpServer
        ? "Send the MCP tool name and arguments as a JSON object."
        : "Send the arguments as a JSON object.",
    };
  }
}

/** Optional label for Activities on an API tool call. Header name is X-Intx-Caller. */
export function readToolCaller(header: string | undefined): string {
  if (typeof header !== "string") return "";
  if (/[\u0000-\u001f\u007f]/.test(header)) return "";
  const text = header.trim().replace(/ +/g, " ");
  if (!text) return "";
  return text.slice(0, MAX_TOOL_CALLER);
}

/** The API body is the tool result. JSON is pretty-printed the same way Test shows it. */
export function toolApiResponse(output: string): { body: string; contentType: string } {
  try {
    return {
      body: JSON.stringify(JSON.parse(output), null, 2),
      contentType: "application/json; charset=utf-8",
    };
  } catch {
    return { body: output, contentType: "text/plain; charset=utf-8" };
  }
}

const TOOL_RUN_PATH = /^\/api\/tools\/[^/]+\/run$/;

export function isToolRunRequest(method: string, path: string): boolean {
  return method === "POST" && TOOL_RUN_PATH.test(path);
}
