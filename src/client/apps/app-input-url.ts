import { fieldsFromSchema, type ResponseField } from "../../response-model.ts";

/** Permalink and shell keys that input fields must never overwrite. */
export const RESERVED_APP_SEARCH_KEYS = new Set([
  "i",
  "interface",
  "a",
  "agent",
  "w",
  "tables",
]);

export function inputFieldsFromSchema(inputSchema: string | null | undefined): ResponseField[] {
  return fieldsFromSchema(inputSchema).filter((field) => !RESERVED_APP_SEARCH_KEYS.has(field.name));
}

/** Reads input-model fields from the Apps page query string. */
export function inputFromSearch(
  search: string,
  inputSchema: string | null | undefined,
): Record<string, unknown> | null {
  const fields = inputFieldsFromSchema(inputSchema);
  if (!fields.length) return null;
  const params = new URLSearchParams(search);
  const input: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = params.get(field.name);
    if (raw == null || raw === "") continue;
    if (field.type === "string") {
      input[field.name] = raw;
      continue;
    }
    if (field.type === "number") {
      const n = Number(raw);
      if (Number.isFinite(n)) input[field.name] = n;
      continue;
    }
    if (raw === "true") input[field.name] = true;
    else if (raw === "false") input[field.name] = false;
  }
  return Object.keys(input).length ? input : null;
}

/** Writes an input patch onto the Apps page query string. Only known model fields change. */
export function applyInputToSearch(
  url: URL,
  inputSchema: string | null | undefined,
  patch: Record<string, string | number | boolean | null>,
): void {
  const fields = inputFieldsFromSchema(inputSchema);
  if (!fields.length) return;
  const allowed = new Map(fields.map((field) => [field.name, field]));
  for (const [key, value] of Object.entries(patch)) {
    const field = allowed.get(key);
    if (!field) continue;
    if (value === null || value === "") {
      url.searchParams.delete(key);
      continue;
    }
    if (field.type === "boolean") {
      url.searchParams.set(key, value === true || value === "true" ? "true" : "false");
      continue;
    }
    if (field.type === "number") {
      const n = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(n)) {
        url.searchParams.delete(key);
        continue;
      }
      url.searchParams.set(key, String(n));
      continue;
    }
    url.searchParams.set(key, String(value));
  }
}
