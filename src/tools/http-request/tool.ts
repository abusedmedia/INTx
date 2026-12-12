import { prefixedBinding } from "../instance-settings.ts";
import type { ToolPlugin, ToolSecret, ToolSettingValue } from "../types.ts";
import { performHttpRequest } from "./request.ts";
import { acceptHttpSettings, httpParameters } from "./settings.ts";

const HTTP_PREFIX = "HTTP_";

const tool: ToolPlugin = {
  key: "http_request",
  name: "API request",
  description:
    "Calls this HTTP request. Use when the person asks for what it returns. The result is the status and the body. JSON is parsed, text stays text, and any other type returns its name and size.",
  parameters: { type: "object", properties: {}, required: [] },
  settings: [
    {
      type: "choice",
      key: "method",
      label: "Method",
      description: "The HTTP method for this request.",
      choices: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    },
    {
      type: "url",
      key: "url",
      label: "URL",
      description:
        "https URL, or http for localhost. Use {name} in the path or query for a required value. Use {name?} in the query when the caller may omit it. The host stays fixed.",
      optional: true,
    },
    {
      type: "headers",
      key: "headers",
      label: "Headers",
      description: "Literal headers, such as Accept. Put a secret in the list below.",
    },
    {
      type: "text",
      key: "body",
      label: "Body",
      description: "Sent with POST, PUT, and PATCH. {name} is filled by the model. The name is lowercase. Leave it empty to send no body.",
      maxLength: 8000,
      optional: true,
    },
    {
      type: "secrets",
      key: "secrets",
      label: "Secrets",
      description: "Each name starts with HTTP_. The value stays on the Worker and is sent on that header.",
      prefix: HTTP_PREFIX,
    },
  ],
  acceptSettings: acceptHttpSettings,
  parametersFor: httpParameters,
  code: `let response = await fetch(url, { method, headers, body, redirect: "manual" });
const location = response.headers.get("location");
if (location && new URL(location, url).host === new URL(url).host) {
  response = await fetch(new URL(location, url), { method: "GET", redirect: "manual" });
}
const type = response.headers.get("content-type") ?? "";
const text = await response.text();
const body = type.includes("json") ? JSON.parse(text) : text;
return { status: response.status, body };`,
  async run(args, env, values) {
    if (!values) return JSON.stringify({ error: "The request is not configured." });
    const resolved = resolveHttpSecrets(env, values);
    if ("error" in resolved) return JSON.stringify({ error: resolved.error });
    return performHttpRequest(values, args, resolved.secrets);
  },
};

function resolveHttpSecrets(
  env: unknown,
  values: Record<string, ToolSettingValue>,
): { secrets: Record<string, string> } | { error: string } {
  const rows = Array.isArray(values.secrets) ? values.secrets.filter(secretRow) : [];
  const secrets: Record<string, string> = {};
  for (const row of rows) {
    const value = prefixedBinding(env as object, row.name, HTTP_PREFIX);
    if (typeof value !== "string" || !value.trim()) return { error: "The request secret is not set on the Worker." };
    secrets[row.name] = value;
  }
  return { secrets };
}

function secretRow(value: unknown): value is ToolSecret {
  return value !== null && typeof value === "object" && "header" in value;
}

export default tool;
