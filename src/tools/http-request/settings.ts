import { findPlaceholders, placeholderNamesIn, readRequestUrl } from "../instance-settings.ts";
import type { ToolHeader, ToolParameters, ToolSecret, ToolSettingValue, ToolSettingsMode } from "../types.ts";

const METHODS_WITHOUT_BODY = new Set(["GET", "DELETE"]);
function placeholderPattern(): RegExp {
  return /\{([a-z][a-z0-9_]{0,31})\}/g;
}
const MAX_FILLED_URL = 4000;
const MAX_PLACEHOLDER = 500;

export function acceptHttpSettings(
  values: Record<string, ToolSettingValue>,
  mode: ToolSettingsMode,
): { values: Record<string, ToolSettingValue> } | { error: string } {
  const method = stringValue(values.method);
  const url = stringValue(values.url);
  const body = stringValue(values.body);
  const headers = headerRows(values.headers);
  const secrets = secretRows(values.secrets);

  if (!url) {
    if (mode === "enable") return { error: "Enter a URL." };
  } else {
    const read = readRequestUrl(url);
    if ("error" in read) return read;
  }

  if (METHODS_WITHOUT_BODY.has(method) && body) return { error: "A GET or DELETE request has no body." };

  for (const secret of secrets) {
    if (secret.header && headers.some((header) => header.name.toLowerCase() === secret.header.toLowerCase())) {
      return { error: "Put a secret on its own header, not in the literal headers." };
    }
  }

  const names = placeholderNames({ ...values, method, url, body, headers, secrets });
  if (names.length > 8) return { error: "Use at most 8 placeholders." };

  return {
    values: { method, url, headers, body, secrets },
  };
}

export function httpParameters(values: Record<string, ToolSettingValue>): ToolParameters {
  const properties: ToolParameters["properties"] = {};
  const required: string[] = [];
  for (const name of placeholderNames(values)) {
    properties[name] = {
      type: "string",
      description: `Value for {${name}} in the request.`,
    };
    required.push(name);
  }
  return { type: "object", properties, required };
}

export function placeholderNames(values: Record<string, ToolSettingValue>): string[] {
  const method = stringValue(values.method);
  const names: string[] = [];
  collect(stringValue(values.url), names, true);
  if (!METHODS_WITHOUT_BODY.has(method)) collect(stringValue(values.body), names, false);
  return names;
}

export type HttpCall = {
  url: string;
  method: string;
  headers: [string, string][];
  body?: string;
};

export function buildHttpCall(
  values: Record<string, ToolSettingValue>,
  args: Record<string, unknown>,
  secrets: Record<string, string>,
): { call: HttpCall } | { error: string } {
  const method = stringValue(values.method);
  const template = stringValue(values.url);
  const read = readRequestUrl(template);
  if ("error" in read) return { error: "The request is not configured." };
  const names = placeholderNames(values);
  const filledUrl = fill(template, args, names, true);
  if (typeof filledUrl !== "string") return filledUrl;
  if (filledUrl.length > MAX_FILLED_URL) return { error: "The URL is too long." };
  const configured = new URL(template.replace(placeholderPattern(), "x"));
  let filled: URL;
  try {
    filled = new URL(filledUrl);
  } catch {
    return { error: "The URL is not valid." };
  }
  if (filled.protocol !== configured.protocol || filled.host !== configured.host || filled.username || filled.password) {
    return { error: "The URL is not valid." };
  }

  const headers = new Headers();
  for (const header of headerRows(values.headers)) headers.set(header.name, header.value);

  for (const row of secretRows(values.secrets)) {
    const value = secrets[row.name];
    if (!value) return { error: "The request secret is not set on the Worker." };
    headers.set(row.header, row.scheme ? `${row.scheme} ${value}` : value);
  }

  let body: string | undefined;
  if (!METHODS_WITHOUT_BODY.has(method)) {
    const templateBody = stringValue(values.body);
    if (templateBody) {
      const filledBody = fill(templateBody, args, names, false);
      if (typeof filledBody !== "string") return filledBody;
      body = filledBody;
    }
  }

  return {
    call: {
      url: filled.href,
      method,
      headers: [...headers.entries()],
      ...(body !== undefined ? { body } : {}),
    },
  };
}

function fill(
  template: string,
  args: Record<string, unknown>,
  names: readonly string[],
  encode: boolean,
): string | { error: string } {
  let missing: string | null = null;
  const result = template.replace(placeholderPattern(), (match, name: string) => {
    if (!names.includes(name)) return match;
    const value = placeholderValue(args[name]);
    if (value === null) {
      missing = `Pass ${name}.`;
      return match;
    }
    return encode ? encodeURIComponent(value) : value;
  });
  if (missing) return { error: missing };
  return result;
}

function placeholderValue(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > MAX_PLACEHOLDER) return null;
    return trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return null;
}

function collect(value: string, names: string[], strict: boolean) {
  const found = strict ? findPlaceholders(value) : { names: placeholderNamesIn(value) };
  if ("error" in found) return;
  for (const name of found.names) {
    if (!names.includes(name)) names.push(name);
  }
}

function headerRows(value: ToolSettingValue | undefined): ToolHeader[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ToolHeader => item !== null && typeof item === "object" && "value" in item);
}

function secretRows(value: ToolSettingValue | undefined): ToolSecret[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ToolSecret => item !== null && typeof item === "object" && "header" in item);
}

function stringValue(value: ToolSettingValue | undefined): string {
  return typeof value === "string" ? value : "";
}
