import {
  findPlaceholders,
  optionalPlaceholderNamesIn,
  placeholderNamesIn,
  placeholderPattern,
  readRequestUrl,
} from "../instance-settings.ts";
import type { ToolHeader, ToolParameters, ToolSecret, ToolSettingValue, ToolSettingsMode } from "../types.ts";

const METHODS_WITHOUT_BODY = new Set(["GET", "DELETE"]);
const MAX_FILLED_URL = 4000;
const MAX_URL_PLACEHOLDER = 500;
const MAX_BODY_PLACEHOLDER = 1_000_000;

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
  if (optionalPlaceholderNamesIn(body).length > 0) {
    return { error: "Optional placeholders belong in the URL query." };
  }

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
  const optional = new Set(optionalUrlPlaceholderNames(values));
  for (const name of placeholderNames(values)) {
    const optionalQuery = optional.has(name);
    properties[name] = {
      type: "string",
      description: optionalQuery
        ? `Optional value for {${name}?} in the query. Omit it to leave the parameter out.`
        : `Value for {${name}} in the request.`,
    };
    if (!optionalQuery) required.push(name);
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

function optionalUrlPlaceholderNames(values: Record<string, ToolSettingValue>): string[] {
  return optionalPlaceholderNamesIn(stringValue(values.url));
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
  const optional = optionalUrlPlaceholderNames(values);
  const optionalSet = new Set(optional);
  const absentOptional = optional.filter((name) => !hasPlaceholderValue(args[name], true));
  const urlTemplate = stripOptionalQueryPlaceholders(template, absentOptional);
  const filledUrl = fill(urlTemplate, args, names, true, optionalSet);
  if (typeof filledUrl !== "string") return filledUrl;
  if (filledUrl.length > MAX_FILLED_URL) return { error: "The URL is too long." };
  const configured = new URL(samplePlaceholders(template));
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
      const filledBody = fill(templateBody, args, names, false, new Set());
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
  optional: ReadonlySet<string>,
): string | { error: string } {
  const max = encode ? MAX_URL_PLACEHOLDER : MAX_BODY_PLACEHOLDER;
  let failure: string | null = null;
  const pattern = placeholderPattern();
  const result = template.replace(pattern, (match, name: string, optionalMark: string | undefined) => {
    if (!names.includes(name) || failure) return match;
    const value = placeholderText(args[name], max, !encode);
    if (typeof value !== "string") {
      if (optionalMark === "?" || optional.has(name)) {
        failure = `Left ${match} in the URL after omitting optional parameters.`;
      } else {
        failure = value.error.replace("{name}", name);
      }
      return match;
    }
    return encode ? encodeURIComponent(value) : value;
  });
  if (failure) return { error: failure };
  return result;
}

function samplePlaceholders(value: string): string {
  return value.replace(placeholderPattern(), "x");
}

function hasPlaceholderValue(value: unknown, encode: boolean): boolean {
  const max = encode ? MAX_URL_PLACEHOLDER : MAX_BODY_PLACEHOLDER;
  return typeof placeholderText(value, max, !encode) === "string";
}

function stripOptionalQueryPlaceholders(template: string, absentNames: readonly string[]): string {
  let result = template;
  for (const name of absentNames) {
    const token = `\\{${escapeRegExp(name)}\\?\\}`;
    result = result.replace(new RegExp(`&[^&=]+=${token}`, "g"), "");
    result = result.replace(new RegExp(`\\?[^&=]+=${token}&`, "g"), "?");
    result = result.replace(new RegExp(`\\?[^&=]+=${token}$`), "");
  }
  return result;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function placeholderText(value: unknown, max: number, allowJson: boolean): string | { error: string } {
  let text: string | null = null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    text = trimmed ? trimmed : null;
  } else if (typeof value === "number" && Number.isFinite(value)) {
    text = String(value);
  } else if (typeof value === "boolean") {
    text = value ? "true" : "false";
  } else if (allowJson && value !== null && typeof value === "object") {
    try {
      text = JSON.stringify(value);
    } catch {
      text = null;
    }
  }
  if (!text) return { error: "Pass {name}." };
  if (text.length > max) return { error: "{name} is too long." };
  return text;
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