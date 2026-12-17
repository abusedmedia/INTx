import { DRIVE_FILE_SCOPE, DRIVE_SCOPE, scopeHas, type GoogleAccessMode, type PickerRecord } from "../google-access.ts";
import { sheetsPickerError } from "../picker-gate.ts";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SHEETS_ORIGIN = "https://sheets.googleapis.com";
const MAX_ID = 256;
const MAX_SHEET = 100;
const MAX_RANGE = 200;
/** Write and append only — read returns the full sheet (use range when the caller wants a slice). */
const MAX_WRITE_ROWS = 500;
const MAX_WRITE_COLS = 50;
const MAX_WRITE_CELL = 2_000;
const RATE_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded"]);

export const SHEETS_READ_OPERATIONS = ["list_sheets", "read"] as const;
export const SHEETS_WRITE_OPERATIONS = ["write", "append"] as const;
export const SHEETS_OPERATIONS = [...SHEETS_READ_OPERATIONS, ...SHEETS_WRITE_OPERATIONS] as const;

const WRITE_OPS = new Set<string>(SHEETS_WRITE_OPERATIONS);
const ALL_OPS = new Set<string>(SHEETS_OPERATIONS);

export type SheetsSecrets = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

type ListCall = { kind: "list"; spreadsheetId: string };
type ReadCall = { kind: "read"; spreadsheetId: string; range: string };
type WriteCall = { kind: "write"; spreadsheetId: string; range: string; values: string[][] };
type AppendCall = { kind: "append"; spreadsheetId: string; range: string; values: string[][] };
type SheetsCall = ListCall | ReadCall | WriteCall | AppendCall;

type CachedToken = { accessToken: string; expiresAt: number };

const tokenCache = new Map<string, CachedToken>();

export function clearSheetsTokens(): void {
  tokenCache.clear();
}

export function sheetsWriteEnabled(values: { write?: unknown } | undefined): boolean {
  return values?.write === "on";
}

export const SHEETS_READ_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
export const SHEETS_WRITE_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export function sheetsScopes(write: boolean, mode: GoogleAccessMode = "full"): string {
  const api = write ? SHEETS_WRITE_SCOPE : SHEETS_READ_SCOPE;
  return mode === "picker" ? `${DRIVE_FILE_SCOPE} ${api}` : api;
}

/** The write scope covers reads. The read-only scope does not cover writes. Picker also needs drive.file, and refuses a full Drive grant. */
export function sheetsGrantCovers(scope: string, write: boolean, mode: GoogleAccessMode = "full"): boolean {
  if (mode === "picker" && (!scopeHas(scope, DRIVE_FILE_SCOPE) || scopeHas(scope, DRIVE_SCOPE))) return false;
  if (scopeHas(scope, SHEETS_WRITE_SCOPE)) return true;
  return !write && scopeHas(scope, SHEETS_READ_SCOPE);
}

export async function runSheets(
  args: Record<string, unknown>,
  secrets: SheetsSecrets,
  writeEnabled: boolean,
  fetchImpl: typeof fetch = fetch,
  picker?: { items: PickerRecord[] },
): Promise<string> {
  const hidden = [secrets.clientId, secrets.clientSecret, secrets.refreshToken].filter((value) => value.length >= 8);
  const built = buildCall(args, writeEnabled);
  if ("error" in built) return seal({ error: built.error }, hidden);
  if (picker) {
    const blocked = sheetsPickerError(built.call.spreadsheetId, picker.items);
    if (blocked) return seal({ error: blocked }, hidden);
  }
  let tokens = hidden;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await accessToken(secrets, fetchImpl, attempt === 1);
      if ("error" in token) return seal({ error: token.error }, tokens);
      tokens = [...hidden, token.accessToken];
      const outcome = await perform(built.call, token.accessToken, fetchImpl);
      if ("unauthorized" in outcome) {
        tokenCache.delete(secrets.refreshToken);
        continue;
      }
      if ("error" in outcome) return seal({ error: outcome.error }, tokens);
      return seal(outcome.done, tokens);
    }
    return seal({ error: "Google refused the access token." }, tokens);
  } catch (error) {
    return seal({ error: failureMessage(error) }, tokens);
  }
}

function buildCall(args: Record<string, unknown>, writeEnabled: boolean): { call: SheetsCall } | { error: string } {
  const operation = typeof args.operation === "string" ? args.operation.trim() : "";
  if (!ALL_OPS.has(operation)) return { error: "Pass an operation." };
  if (WRITE_OPS.has(operation) && !writeEnabled) {
    return { error: "Turn on Write in Settings to change a spreadsheet." };
  }
  const spreadsheetId = readId(args.spreadsheetId, "a spreadsheet id");
  if (typeof spreadsheetId !== "string") return spreadsheetId;
  if (operation === "list_sheets") return { call: { kind: "list", spreadsheetId } };

  const sheet = readSheet(args.sheet);
  if (typeof sheet !== "string") return sheet;
  const rangePart = optionalRange(args.range);
  if (typeof rangePart !== "string" && rangePart !== undefined) return rangePart;
  const range = sheetRange(sheet, rangePart ?? "");

  if (operation === "read") return { call: { kind: "read", spreadsheetId, range } };

  const values = readValues(args.values);
  if ("error" in values) return values;
  if (operation === "write") return { call: { kind: "write", spreadsheetId, range, values: values.values } };
  return { call: { kind: "append", spreadsheetId, range, values: values.values } };
}

async function perform(
  call: SheetsCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  if (call.kind === "list") return performList(call, accessToken, fetchImpl);
  if (call.kind === "read") return performRead(call, accessToken, fetchImpl);
  if (call.kind === "write") return performWrite(call, accessToken, fetchImpl);
  return performAppend(call, accessToken, fetchImpl);
}

async function performList(
  call: ListCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const url = sheetsUrl(`/spreadsheets/${encodeURIComponent(call.spreadsheetId)}`, {
    fields: "spreadsheetId,properties.title,sheets.properties(sheetId,title,index)",
  });
  const sent = await sendJson("GET", url, accessToken, fetchImpl);
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const body = await readJson(sent.response);
  const title = nestedText(body, "properties", "title");
  const sheets = sheetsOf(body);
  return {
    done: {
      spreadsheetId: call.spreadsheetId,
      ...(title ? { title } : {}),
      sheets,
    },
  };
}

async function performRead(
  call: ReadCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const url = sheetsUrl(`/spreadsheets/${encodeURIComponent(call.spreadsheetId)}/values/${encodeURIComponent(call.range)}`, {
    majorDimension: "ROWS",
  });
  const sent = await sendJson("GET", url, accessToken, fetchImpl);
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const body = await readJson(sent.response);
  return {
    done: {
      spreadsheetId: call.spreadsheetId,
      range: typeof (body as { range?: unknown })?.range === "string" ? (body as { range: string }).range : call.range,
      rows: rowsOf(body),
    },
  };
}

async function performWrite(
  call: WriteCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const url = sheetsUrl(
    `/spreadsheets/${encodeURIComponent(call.spreadsheetId)}/values/${encodeURIComponent(call.range)}`,
    { valueInputOption: "USER_ENTERED" },
  );
  const sent = await sendJson("PUT", url, accessToken, fetchImpl, {
    range: call.range,
    majorDimension: "ROWS",
    values: call.values,
  });
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const body = await readJson(sent.response);
  return {
    done: {
      spreadsheetId: call.spreadsheetId,
      updatedRange: textField(body, "updatedRange") || call.range,
      updatedRows: numberField(body, "updatedRows"),
      updatedColumns: numberField(body, "updatedColumns"),
      updatedCells: numberField(body, "updatedCells"),
    },
  };
}

async function performAppend(
  call: AppendCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const url = sheetsUrl(
    `/spreadsheets/${encodeURIComponent(call.spreadsheetId)}/values/${encodeURIComponent(call.range)}:append`,
    { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
  );
  const sent = await sendJson("POST", url, accessToken, fetchImpl, {
    range: call.range,
    majorDimension: "ROWS",
    values: call.values,
  });
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const body = await readJson(sent.response);
  const updates =
    body && typeof body === "object" && (body as { updates?: unknown }).updates && typeof (body as { updates: unknown }).updates === "object"
      ? ((body as { updates: Record<string, unknown> }).updates)
      : null;
  const tableRange = updates && typeof updates.tableRange === "string" ? updates.tableRange : "";
  return {
    done: {
      spreadsheetId: call.spreadsheetId,
      updatedRange: (updates && typeof updates.updatedRange === "string" ? updates.updatedRange : "") || call.range,
      updatedRows: updates && typeof updates.updatedRows === "number" ? updates.updatedRows : 0,
      updatedCells: updates && typeof updates.updatedCells === "number" ? updates.updatedCells : 0,
      ...(tableRange ? { tableRange } : {}),
    },
  };
}

async function accessToken(
  secrets: SheetsSecrets,
  fetchImpl: typeof fetch,
  force: boolean,
): Promise<{ accessToken: string } | { error: string }> {
  const cached = force ? undefined : tokenCache.get(secrets.refreshToken);
  if (cached && cached.expiresAt > Date.now()) return { accessToken: cached.accessToken };
  const response = await sheetsFetch(fetchImpl, TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: secrets.refreshToken,
      client_id: secrets.clientId,
      client_secret: secrets.clientSecret,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await readJson(response);
  if (!response.ok) {
    tokenCache.delete(secrets.refreshToken);
    return { error: tokenFailure(body) };
  }
  const access = textField(body, "access_token");
  if (!access) return { error: "Google did not refresh the token." };
  const expiresIn = numberField(body, "expires_in");
  if (expiresIn > 120) {
    tokenCache.set(secrets.refreshToken, {
      accessToken: access,
      expiresAt: Date.now() + (expiresIn - 60) * 1000,
    });
  }
  return { accessToken: access };
}

async function sendJson(
  method: "GET" | "POST" | "PUT",
  url: string,
  accessToken: string,
  fetchImpl: typeof fetch,
  body?: unknown,
): Promise<{ response: Response } | { unauthorized: true }> {
  const headers = new Headers({ Authorization: `Bearer ${accessToken}` });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await sheetsFetch(fetchImpl, url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 401) {
    await response.body?.cancel();
    return { unauthorized: true };
  }
  return { response };
}

async function sheetsFetch(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const response = await fetchImpl(url, { ...init, redirect: "manual" });
  if (isRedirect(response)) {
    await response.body?.cancel();
    throw new Error("Google redirected the request.");
  }
  return response;
}

function sheetsUrl(path: string, query: Record<string, string | undefined>): string {
  const url = new URL(`/v4${path}`, SHEETS_ORIGIN);
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

function sheetRange(sheet: string, range: string): string {
  const quoted = quoteSheet(sheet);
  if (!range) return quoted;
  return `${quoted}!${range}`;
}

function quoteSheet(name: string): string {
  if (/^[A-Za-z0-9_]+$/.test(name)) return name;
  return `'${name.replace(/'/g, "''")}'`;
}

function sheetsOf(body: unknown): { sheetId: number; title: string; index: number }[] {
  if (!body || typeof body !== "object") return [];
  const sheets = (body as { sheets?: unknown }).sheets;
  if (!Array.isArray(sheets)) return [];
  const out: { sheetId: number; title: string; index: number }[] = [];
  for (const item of sheets.slice(0, 100)) {
    if (!item || typeof item !== "object") continue;
    const props = (item as { properties?: unknown }).properties;
    if (!props || typeof props !== "object") continue;
    const record = props as Record<string, unknown>;
    const title = typeof record.title === "string" ? record.title : "";
    const sheetId = typeof record.sheetId === "number" && Number.isSafeInteger(record.sheetId) ? record.sheetId : NaN;
    const index = typeof record.index === "number" && Number.isSafeInteger(record.index) ? record.index : NaN;
    if (!title || !Number.isSafeInteger(sheetId) || !Number.isSafeInteger(index)) continue;
    out.push({ sheetId, title, index });
  }
  return out;
}

function rowsOf(body: unknown): string[][] {
  if (!body || typeof body !== "object") return [];
  const raw = (body as { values?: unknown }).values;
  if (!Array.isArray(raw)) return [];
  const rows: string[][] = [];
  for (const row of raw) {
    if (!Array.isArray(row)) {
      rows.push([]);
      continue;
    }
    rows.push(
      row.map((cell) => {
        if (cell === null || cell === undefined) return "";
        return typeof cell === "string" ? cell : String(cell);
      }),
    );
  }
  return rows;
}

function readId(value: unknown, label: string): string | { error: string } {
  if (typeof value !== "string") return { error: `Pass ${label}.` };
  const id = value.trim();
  if (!id || id.length > MAX_ID || !/^[A-Za-z0-9_-]+$/.test(id)) return { error: `Pass ${label}.` };
  return id;
}

function readSheet(value: unknown): string | { error: string } {
  if (typeof value !== "string") return { error: "Pass a sheet name." };
  const name = value.trim();
  if (!name || name.length > MAX_SHEET || /[\u0000-\u001f]/.test(name)) return { error: "Pass a sheet name." };
  return name;
}

function optionalRange(value: unknown): string | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return { error: "Pass a range." };
  const range = value.trim();
  if (!range) return undefined;
  if (range.length > MAX_RANGE || /[\u0000-\u001f]/.test(range)) return { error: "Pass a range." };
  if (range.includes("!")) return { error: "Pass the range without the sheet name." };
  return range;
}

function readValues(value: unknown): { values: string[][] } | { error: string } {
  let raw = value;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return { error: "Pass the rows to write." };
    try {
      raw = JSON.parse(text) as unknown;
    } catch {
      return { error: "Pass the rows as a JSON list." };
    }
  }
  if (!Array.isArray(raw) || raw.length === 0) return { error: "Pass the rows to write." };
  if (raw.length > MAX_WRITE_ROWS) return { error: "Too many rows." };
  const values: string[][] = [];
  for (const row of raw) {
    if (!Array.isArray(row)) return { error: "Each row must be a list of cells." };
    if (row.length > MAX_WRITE_COLS) return { error: "A row has too many cells." };
    values.push(
      row.map((cell) => {
        if (cell === null || cell === undefined) return "";
        if (typeof cell === "string") return cell.length > MAX_WRITE_CELL ? cell.slice(0, MAX_WRITE_CELL) : cell;
        if (typeof cell === "number" && Number.isFinite(cell)) return String(cell);
        if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE";
        return "";
      }),
    );
  }
  return { values };
}

function isRedirect(response: Response): boolean {
  return response.type === "opaqueredirect" || response.status === 0 || (response.status >= 300 && response.status < 400);
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function readError(response: Response): Promise<string> {
  if (response.status === 401) {
    await response.body?.cancel();
    return "Google refused the access token.";
  }
  if (response.status === 429) {
    await response.body?.cancel();
    return "Google is rate limiting this call.";
  }
  if (response.status === 404) {
    await response.body?.cancel();
    return "Google did not find that spreadsheet.";
  }
  const text = await response.text();
  try {
    const body = JSON.parse(text) as { error?: { message?: unknown; status?: unknown; errors?: { reason?: unknown }[] } };
    const reasons = Array.isArray(body.error?.errors) ? body.error.errors : [];
    if (reasons.some((item) => typeof item.reason === "string" && RATE_REASONS.has(item.reason))) {
      return "Google is rate limiting this call.";
    }
    if (typeof body.error?.message === "string" && body.error.message.trim()) {
      return body.error.message.replace(/\s+/g, " ").trim().slice(0, 200);
    }
  } catch {
    return `Google returned ${response.status}.`;
  }
  return `Google returned ${response.status}.`;
}

function tokenFailure(body: unknown): string {
  const error = textField(body, "error");
  if (error === "invalid_grant") return "Google did not accept the refresh token.";
  if (error === "invalid_client") return "Google did not accept the client id or secret.";
  return "Google did not refresh the token.";
}

function textField(body: unknown, key: string): string {
  if (!body || typeof body !== "object") return "";
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function numberField(body: unknown, key: string): number {
  if (!body || typeof body !== "object") return 0;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function nestedText(body: unknown, outer: string, inner: string): string {
  if (!body || typeof body !== "object") return "";
  const nested = (body as Record<string, unknown>)[outer];
  return textField(nested, inner);
}

function failureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "Google redirected the request.") return message;
  if (/timeout|timed out|aborted/i.test(message)) return "The request timed out.";
  return "The request failed.";
}

function seal(body: Record<string, unknown>, hidden: readonly string[]): string {
  let json = JSON.stringify(body);
  for (const secret of hidden) {
    if (secret.length >= 8) json = json.split(secret).join("…");
  }
  return json;
}

export function operationsForWrite(writeEnabled: boolean): readonly string[] {
  return writeEnabled ? SHEETS_OPERATIONS : SHEETS_READ_OPERATIONS;
}
