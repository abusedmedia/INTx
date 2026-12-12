import { parseRequestUrl } from "./request-url.ts";
import { CODE_SECRET_PREFIX, type ToolHeader, type ToolPlugin, type ToolSecret, type ToolSetting, type ToolSettingValue, type ToolSettingsMode } from "./types.ts";

/** `{name}` is required; `{name?}` is optional and belongs in the query string only. */
export function placeholderPattern(): RegExp {
  return /\{([a-z][a-z0-9_]{0,31})(\?)?\}/g;
}

function samplePlaceholders(value: string): string {
  return value.replace(placeholderPattern(), "x");
}
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const BLOCKED_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "cookie", "authorization", "proxy-authorization"]);
export { CODE_SECRET_PREFIX };
const MAX_SECRETS = 8;
const SECRET_SCHEME = /^[A-Za-z][A-Za-z0-9._-]{0,31}$/;
const MAX_HEADERS = 8;
const MAX_HEADER_VALUE = 200;
const MAX_URL = 2000;

export function isTemplatePlugin(plugin: { settings?: readonly unknown[] }): boolean {
  return (plugin.settings?.length ?? 0) > 0;
}

export function isSecretName(name: string, prefix: string): boolean {
  if (!prefix || !name.startsWith(prefix) || name.length <= prefix.length || name.length > 64) return false;
  const rest = name.slice(prefix.length);
  return /^[A-Z0-9_]+$/.test(rest);
}

export function readCodeSecretNames(raw: unknown): { secrets: string[] } | { error: string } {
  if (raw === undefined || raw === null) return { secrets: [] };
  if (!Array.isArray(raw)) return { error: "Enter secrets as a list." };
  if (raw.length > MAX_SECRETS) return { error: `Use at most ${MAX_SECRETS} secrets.` };
  const secrets: string[] = [];
  for (const item of raw) {
    const name = typeof item === "string" ? item.trim() : "";
    if (!name) continue;
    if (!isSecretName(name, CODE_SECRET_PREFIX)) {
      return { error: `Secrets start with ${CODE_SECRET_PREFIX} and use capitals, numbers, and underscores.` };
    }
    if (!secrets.includes(name)) secrets.push(name);
  }
  return { secrets };
}

export function codeSecretValues(
  env: object,
  names: readonly string[],
): { secrets: Record<string, string> } | { error: string } {
  const secrets: Record<string, string> = {};
  for (const name of names) {
    if (!isSecretName(name, CODE_SECRET_PREFIX)) continue;
    const value = prefixedBinding(env, name, CODE_SECRET_PREFIX);
    if (typeof value !== "string" || !value.trim()) return { error: `${name} is not set on the Worker.` };
    secrets[name] = value;
  }
  return { secrets };
}

export function prefixedBinding(env: object, name: string, prefix: string): unknown {
  if (!isSecretName(name, prefix)) return undefined;
  return (env as Record<string, unknown>)[name];
}

export function defaultSettingValues(fields: readonly ToolSetting[]): Record<string, ToolSettingValue> {
  const values: Record<string, ToolSettingValue> = {};
  for (const field of fields) {
    if (field.type === "headers" || field.type === "secrets") values[field.key] = [];
    else if (field.type === "choice") values[field.key] = field.choices[0] ?? "";
    else if (field.type === "string" || field.type === "text" || field.type === "secret") values[field.key] = field.default ?? "";
    else values[field.key] = "";
  }
  return values;
}

export function normalizeInstanceSettings(
  plugin: ToolPlugin,
  input: unknown,
  mode: ToolSettingsMode,
): { values: Record<string, ToolSettingValue> } | { error: string } {
  if (!plugin.settings?.length) return { error: "This tool has no settings." };
  const read = readSettingValues(plugin.settings, input);
  if ("error" in read) return read;
  if (!plugin.acceptSettings) return read;
  return plugin.acceptSettings(read.values, mode);
}

export function readStoredSettings(
  plugin: ToolPlugin,
  raw: string,
): Record<string, ToolSettingValue> {
  const empty = defaultSettingValues(plugin.settings ?? []);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return empty;
  }
  const read = normalizeInstanceSettings(plugin, parsed, "save");
  if ("error" in read) return empty;
  return read.values;
}

export function placeholderNamesIn(value: string): string[] {
  const names: string[] = [];
  for (const match of value.matchAll(placeholderPattern())) {
    const name = match[1];
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

export function optionalPlaceholderNamesIn(value: string): string[] {
  const names: string[] = [];
  for (const match of value.matchAll(placeholderPattern())) {
    if (match[2] !== "?") continue;
    const name = match[1];
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

export function findPlaceholders(value: string): { names: string[] } | { error: string } {
  const names: string[] = [];
  const stripped = samplePlaceholders(value);
  if (stripped.includes("{") || stripped.includes("}")) {
    return { error: "Use {name} for a value the model fills in. Use {name?} for an optional query value. The name is lowercase." };
  }
  const forms = new Map<string, boolean>();
  for (const match of value.matchAll(placeholderPattern())) {
    const name = match[1];
    if (!name) continue;
    const optional = match[2] === "?";
    const prior = forms.get(name);
    if (prior !== undefined && prior !== optional) {
      return { error: `Use either {${name}} or {${name}?}, not both.` };
    }
    forms.set(name, optional);
    if (!names.includes(name)) names.push(name);
  }
  if (names.length > 8) return { error: "Use at most 8 placeholders." };
  return { names };
}

/** An https URL, or http for localhost. Placeholders belong in the path or the query. */
export function readRequestUrl(
  input: string,
): { url: string; names: string[]; optionalNames: string[] } | { error: string } {
  const trimmed = input.trim();
  if (!trimmed) return { error: "Enter an https URL." };
  if (trimmed.length > MAX_URL) return { error: "The URL is too long." };
  if (trimmed.includes("#")) return { error: "Remove the # from the URL." };
  const scheme = trimmed.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (!scheme) return { error: "Enter an https URL." };
  const after = trimmed.slice(scheme[0].length);
  const slash = after.search(/[/?]/);
  const authority = slash === -1 ? after : after.slice(0, slash);
  if (authority.includes("@")) return { error: "Remove the username and password from the URL." };
  if (authority.includes("{") || authority.includes("}")) {
    return { error: "Keep the host fixed. Use {name} in the path or the query." };
  }
  const queryIndex = queryStringIndex(trimmed);
  const pathPart = queryIndex === -1 ? trimmed : trimmed.slice(0, queryIndex);
  if (/\{[a-z][a-z0-9_]{0,31}\?\}/.test(pathPart)) {
    return { error: "Use {name?} only in the query." };
  }

  const names = findPlaceholders(trimmed);
  if ("error" in names) return names;
  const optionalNames = optionalPlaceholderNamesIn(trimmed);
  if (queryIndex === -1 && optionalNames.length > 0) {
    return { error: "Optional placeholders belong in the query." };
  }
  const sample = samplePlaceholders(trimmed);
  const parsed = parseRequestUrl(sample);
  if (!parsed) return { error: "Enter an https URL." };
  return { url: trimmed, names: names.names, optionalNames };
}

function queryStringIndex(url: string): number {
  for (let index = 0; index < url.length; index += 1) {
    if (url[index] !== "?") continue;
    if (url[index + 1] === "}") continue;
    return index;
  }
  return -1;
}

function readSettingValues(
  fields: readonly ToolSetting[],
  input: unknown,
): { values: Record<string, ToolSettingValue> } | { error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "Enter the tool settings." };
  const record = input as Record<string, unknown>;
  const values: Record<string, ToolSettingValue> = {};
  for (const field of fields) {
    const raw = Object.prototype.hasOwnProperty.call(record, field.key) ? record[field.key] : undefined;
    const read = readField(field, raw);
    if ("error" in read) return read;
    values[field.key] = read.value;
  }
  return { values };
}

function readField(field: ToolSetting, raw: unknown): { value: ToolSettingValue } | { error: string } {
  if (field.type === "choice") return readChoice(field.choices, raw, field.label);
  if (field.type === "headers") return readHeaders(raw, field.label);
  if (field.type === "secrets") return readSecrets(field, raw);
  if (field.type === "secret") return readSecret(field, raw);
  if (field.type === "url") return readUrl(field, raw);
  return readText(field, raw);
}

function readChoice(
  choices: readonly string[],
  raw: unknown,
  label: string,
): { value: string } | { error: string } {
  if (raw === undefined) return { value: choices[0] ?? "" };
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!choices.includes(value)) return { error: `Choose a ${label.toLowerCase()}.` };
  return { value };
}

function readText(
  field: Extract<ToolSetting, { type: "string" | "text" }>,
  raw: unknown,
): { value: string } | { error: string } {
  if (raw === undefined || raw === null) {
    if (field.optional) return { value: field.default ?? "" };
    return { error: `Enter ${field.label.toLowerCase()}.` };
  }
  if (typeof raw !== "string") return { error: `Enter ${field.label.toLowerCase()}.` };
  const value = raw.trim();
  if (!value && field.optional) return { value: "" };
  if (!value) return { error: `Enter ${field.label.toLowerCase()}.` };
  if (value.length > field.maxLength) return { error: `${field.label} is too long.` };
  return { value };
}

function readSecret(
  field: Extract<ToolSetting, { type: "secret" }>,
  raw: unknown,
): { value: string } | { error: string } {
  if (raw === undefined || raw === null || raw === "") {
    if (field.optional) return { value: "" };
    return { error: `Name the ${field.label.toLowerCase()}.` };
  }
  if (typeof raw !== "string") return { error: `Name the ${field.label.toLowerCase()}.` };
  const name = raw.trim();
  if (!name) return field.optional ? { value: "" } : { error: `Name the ${field.label.toLowerCase()}.` };
  if (!isSecretName(name, field.prefix)) {
    return { error: `${field.label} starts with ${field.prefix} and uses capitals, numbers, and underscores.` };
  }
  return { value: name };
}

function readUrl(field: Extract<ToolSetting, { type: "url" }>, raw: unknown): { value: string } | { error: string } {
  if (raw === undefined || raw === null || raw === "") {
    if (field.optional) return { value: "" };
    return { error: "Enter an https URL." };
  }
  if (typeof raw !== "string") return { error: "Enter an https URL." };
  const trimmed = raw.trim();
  if (!trimmed) return field.optional ? { value: "" } : { error: "Enter an https URL." };
  const read = readRequestUrl(trimmed);
  if ("error" in read) return read;
  return { value: read.url };
}

function readSecrets(
  field: Extract<ToolSetting, { type: "secrets" }>,
  raw: unknown,
): { value: ToolSecret[] } | { error: string } {
  if (raw === undefined || raw === null) return { value: [] };
  if (!Array.isArray(raw)) return { error: `Enter ${field.label.toLowerCase()} as a list.` };
  if (raw.length > MAX_SECRETS) return { error: `Use at most ${MAX_SECRETS} secrets.` };
  const secrets: ToolSecret[] = [];
  const headers = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: "Name each secret." };
    const record = item as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const header = typeof record.header === "string" ? record.header.trim() : "";
    const scheme = typeof record.scheme === "string" ? record.scheme.trim() : "";
    if (!name && !header && !scheme) continue;
    if (!isSecretName(name, field.prefix)) {
      return { error: `${field.label} start with ${field.prefix} and use capitals, numbers, and underscores.` };
    }
    if (!HEADER_NAME.test(header)) return { error: "Use a header name of letters, numbers, and hyphens." };
    if (scheme && !SECRET_SCHEME.test(scheme)) return { error: "Use a scheme such as Bearer, or leave it empty." };
    const lower = header.toLowerCase();
    if (headers.has(lower)) return { error: "Use each secret header once." };
    headers.add(lower);
    secrets.push({ name, header, scheme });
  }
  return { value: secrets };
}

function readHeaders(raw: unknown, label: string): { value: ToolHeader[] } | { error: string } {
  if (raw === undefined || raw === null) return { value: [] };
  if (!Array.isArray(raw)) return { error: `Enter ${label.toLowerCase()} as a list.` };
  if (raw.length > MAX_HEADERS) return { error: `Use at most ${MAX_HEADERS} headers.` };
  const headers: ToolHeader[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { error: "Name each header." };
    const record = item as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const value = typeof record.value === "string" ? record.value.trim() : "";
    if (!name && !value) continue;
    if (!HEADER_NAME.test(name) || BLOCKED_HEADERS.has(name.toLowerCase())) {
      return { error: "Use a header name of letters, numbers, and hyphens." };
    }
    if (!value) return { error: "Enter a value for each header." };
    if (value.length > MAX_HEADER_VALUE) return { error: "A header value is too long." };
    if (/[\r\n{}]/.test(value)) return { error: "A header value cannot contain a placeholder or a new line." };
    headers.push({ name, value });
  }
  return { value: headers };
}
