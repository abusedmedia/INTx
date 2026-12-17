import { DRIVE_FILE_SCOPE, DRIVE_SCOPE, scopeHas, type GoogleAccessMode, type PickerRecord } from "../google-access.ts";
import { docsPickerError } from "../picker-gate.ts";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DOCS_ORIGIN = "https://docs.googleapis.com";
const MAX_ID = 256;
const MAX_TAB = 100;
const MAX_TEXT = 200_000;
const RATE_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded"]);

export const DOCS_READ_OPERATIONS = ["list_tabs", "read"] as const;
export const DOCS_WRITE_OPERATIONS = ["write", "append"] as const;
export const DOCS_OPERATIONS = [...DOCS_READ_OPERATIONS, ...DOCS_WRITE_OPERATIONS] as const;

const WRITE_OPS = new Set<string>(DOCS_WRITE_OPERATIONS);
const ALL_OPS = new Set<string>(DOCS_OPERATIONS);
const TAB_LIST = "tabProperties(tabId,title,index)";
const TAB_END = "tabProperties(tabId,title,index),documentTab(body(content(endIndex)))";

export type DocsSecrets = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

type ListCall = { kind: "list"; documentId: string };
type ReadCall = { kind: "read"; documentId: string; tab?: string };
type WriteCall = { kind: "write"; documentId: string; tab?: string; text: string };
type AppendCall = { kind: "append"; documentId: string; tab?: string; text: string };
type DocsCall = ListCall | ReadCall | WriteCall | AppendCall;

type DocTab = { tabId: string; title: string; index: number; content: unknown };

type CachedToken = { accessToken: string; expiresAt: number };

const tokenCache = new Map<string, CachedToken>();

export function clearDocsTokens(): void {
  tokenCache.clear();
}

export function docsWriteEnabled(values: { write?: unknown } | undefined): boolean {
  return values?.write === "on";
}

export const DOCS_READ_SCOPE = "https://www.googleapis.com/auth/documents.readonly";
export const DOCS_WRITE_SCOPE = "https://www.googleapis.com/auth/documents";

export function docsScopes(write: boolean, mode: GoogleAccessMode = "full"): string {
  const api = write ? DOCS_WRITE_SCOPE : DOCS_READ_SCOPE;
  return mode === "picker" ? `${DRIVE_FILE_SCOPE} ${api}` : api;
}

/** The write scope covers reads. The read-only scope does not cover writes. Picker also needs drive.file, and refuses a full Drive grant. */
export function docsGrantCovers(scope: string, write: boolean, mode: GoogleAccessMode = "full"): boolean {
  if (mode === "picker" && (!scopeHas(scope, DRIVE_FILE_SCOPE) || scopeHas(scope, DRIVE_SCOPE))) return false;
  if (scopeHas(scope, DOCS_WRITE_SCOPE)) return true;
  return !write && scopeHas(scope, DOCS_READ_SCOPE);
}

export function operationsForWrite(writeEnabled: boolean): readonly string[] {
  return writeEnabled ? DOCS_OPERATIONS : DOCS_READ_OPERATIONS;
}

export async function runDocs(
  args: Record<string, unknown>,
  secrets: DocsSecrets,
  writeEnabled: boolean,
  fetchImpl: typeof fetch = fetch,
  picker?: { items: PickerRecord[] },
): Promise<string> {
  const hidden = [secrets.clientId, secrets.clientSecret, secrets.refreshToken].filter((value) => value.length >= 8);
  const built = buildCall(args, writeEnabled);
  if ("error" in built) return seal({ error: built.error }, hidden);
  if (picker) {
    const blocked = docsPickerError(built.call.documentId, picker.items);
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

function buildCall(args: Record<string, unknown>, writeEnabled: boolean): { call: DocsCall } | { error: string } {
  const operation = typeof args.operation === "string" ? args.operation.trim() : "";
  if (!ALL_OPS.has(operation)) return { error: "Pass an operation." };
  if (WRITE_OPS.has(operation) && !writeEnabled) {
    return { error: "Turn on Write in Settings to change a document." };
  }
  const documentId = readId(args.documentId, "a document id");
  if (typeof documentId !== "string") return documentId;
  const tab = optionalTab(args.tab);
  if (typeof tab !== "string" && tab !== undefined) return tab;
  if (operation === "list_tabs") return { call: { kind: "list", documentId } };
  if (operation === "read") return { call: { kind: "read", documentId, ...(tab ? { tab } : {}) } };

  const text = readText(args.text, operation === "append" ? "append" : "write", operation === "write");
  if ("error" in text) return text;
  if (operation === "write") return { call: { kind: "write", documentId, ...(tab ? { tab } : {}), text: text.text } };
  return { call: { kind: "append", documentId, ...(tab ? { tab } : {}), text: text.text } };
}

async function perform(
  call: DocsCall,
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
  const loaded = await loadDocument(call.documentId, accessToken, fetchImpl, tabTree(TAB_LIST));
  if ("unauthorized" in loaded || "error" in loaded) return loaded;
  const tabs = tabsOf(loaded.body);
  const title = textField(loaded.body, "title");
  return {
    done: {
      documentId: call.documentId,
      ...(title ? { title } : {}),
      tabs: tabs.map(tabSummary),
    },
  };
}

async function performRead(
  call: ReadCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const loaded = await loadDocument(call.documentId, accessToken, fetchImpl);
  if ("unauthorized" in loaded || "error" in loaded) return loaded;
  const chosen = chooseTab(loaded.body, call.tab);
  if ("error" in chosen) return chosen;
  const title = textField(loaded.body, "title");
  const tabs = tabsOf(loaded.body);
  return {
    done: {
      documentId: call.documentId,
      ...(title ? { title } : {}),
      ...(chosen.tab ? { tab: chosen.tab.title } : {}),
      text: textOfContent(chosen.content),
      ...(call.tab || tabs.length < 2 ? {} : { tabs: tabs.map(tabSummary) }),
    },
  };
}

async function performWrite(
  call: WriteCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const loaded = await loadDocument(call.documentId, accessToken, fetchImpl, tabTree(TAB_END));
  if ("unauthorized" in loaded || "error" in loaded) return loaded;
  const chosen = chooseTab(loaded.body, call.tab);
  if ("error" in chosen) return chosen;
  const end = endIndexOf(chosen.content);
  if (end === null) return { error: "Google did not return the document." };
  const text = call.text.endsWith("\n") ? call.text.slice(0, -1) : call.text;
  const requests: Record<string, unknown>[] = [];
  if (end > 2) {
    requests.push({
      deleteContentRange: { range: rangeOf(1, end - 1, chosen.tab?.tabId) },
    });
  }
  if (text) {
    requests.push({
      insertText: { text, location: locationOf(1, chosen.tab?.tabId) },
    });
  }
  if (requests.length > 0) {
    const updated = await batchUpdate(call.documentId, requests, accessToken, fetchImpl);
    if ("unauthorized" in updated || "error" in updated) return updated;
  }
  const title = textField(loaded.body, "title");
  return {
    done: {
      documentId: call.documentId,
      ...(title ? { title } : {}),
      ...(chosen.tab ? { tab: chosen.tab.title } : {}),
      characters: text.length,
    },
  };
}

async function performAppend(
  call: AppendCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  let tabId: string | undefined;
  let tabTitle: string | undefined;
  let title = "";
  if (call.tab) {
    const loaded = await loadDocument(call.documentId, accessToken, fetchImpl, tabTree(TAB_LIST));
    if ("unauthorized" in loaded || "error" in loaded) return loaded;
    const chosen = chooseTab(loaded.body, call.tab);
    if ("error" in chosen) return chosen;
    tabId = chosen.tab?.tabId;
    tabTitle = chosen.tab?.title;
    title = textField(loaded.body, "title");
  }
  const end: Record<string, unknown> = {};
  if (tabId) end.tabId = tabId;
  const updated = await batchUpdate(
    call.documentId,
    [{ insertText: { text: call.text, endOfSegmentLocation: end } }],
    accessToken,
    fetchImpl,
  );
  if ("unauthorized" in updated || "error" in updated) return updated;
  return {
    done: {
      documentId: call.documentId,
      ...(title ? { title } : {}),
      ...(tabTitle ? { tab: tabTitle } : {}),
      characters: call.text.length,
    },
  };
}

async function loadDocument(
  documentId: string,
  accessToken: string,
  fetchImpl: typeof fetch,
  fields?: string,
): Promise<{ body: unknown } | { unauthorized: true } | { error: string }> {
  const url = docsUrl(`/documents/${encodeURIComponent(documentId)}`, {
    includeTabsContent: "true",
    fields,
  });
  const sent = await sendJson("GET", url, accessToken, fetchImpl);
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  return { body: await readJson(sent.response) };
}

async function batchUpdate(
  documentId: string,
  requests: Record<string, unknown>[],
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: true } | { unauthorized: true } | { error: string }> {
  const url = docsUrl(`/documents/${encodeURIComponent(documentId)}:batchUpdate`, {});
  const sent = await sendJson("POST", url, accessToken, fetchImpl, { requests });
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  await sent.response.body?.cancel();
  return { done: true };
}

function tabTree(leaf: string): string {
  return `tabs(${leaf},childTabs(${leaf},childTabs(${leaf})))`;
}

function chooseTab(body: unknown, tabName: string | undefined): { tab: DocTab | null; content: unknown } | { error: string } {
  const tabs = tabsOf(body);
  if (!tabName) {
    if (tabs.length > 0) return { tab: tabs[0] ?? null, content: tabs[0]?.content ?? [] };
    return { tab: null, content: bodyContent(body) };
  }
  const matches = tabs.filter((tab) => tab.title === tabName);
  if (matches.length === 0) return { error: "Pass a tab name from list_tabs." };
  if (matches.length > 1) return { error: "More than one tab has that name." };
  const tab = matches[0];
  if (!tab) return { error: "Pass a tab name from list_tabs." };
  return { tab, content: tab.content };
}

function tabsOf(body: unknown): DocTab[] {
  const out: DocTab[] = [];
  if (!body || typeof body !== "object") return out;
  collectTabs((body as { tabs?: unknown }).tabs, out);
  return out;
}

function collectTabs(node: unknown, out: DocTab[]): void {
  if (!Array.isArray(node)) return;
  for (const item of node) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const props = record.tabProperties;
    if (props && typeof props === "object") {
      const fields = props as Record<string, unknown>;
      const tabId = typeof fields.tabId === "string" ? fields.tabId : "";
      const title = typeof fields.title === "string" ? fields.title : "";
      const index = typeof fields.index === "number" && Number.isSafeInteger(fields.index) ? fields.index : out.length;
      if (tabId && title) out.push({ tabId, title, index, content: tabContent(record.documentTab) });
    }
    collectTabs(record.childTabs, out);
  }
}

function tabContent(documentTab: unknown): unknown {
  if (!documentTab || typeof documentTab !== "object") return [];
  const body = (documentTab as { body?: unknown }).body;
  if (!body || typeof body !== "object") return [];
  return (body as { content?: unknown }).content ?? [];
}

function bodyContent(body: unknown): unknown {
  if (!body || typeof body !== "object") return [];
  const documentBody = (body as { body?: unknown }).body;
  if (!documentBody || typeof documentBody !== "object") return [];
  return (documentBody as { content?: unknown }).content ?? [];
}

function tabSummary(tab: DocTab): { tabId: string; title: string; index: number } {
  return { tabId: tab.tabId, title: tab.title, index: tab.index };
}

function textOfContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  let out = "";
  for (const element of content) out += textOfElement(element);
  return out;
}

function textOfElement(element: unknown): string {
  if (!element || typeof element !== "object") return "";
  const record = element as Record<string, unknown>;
  if (record.paragraph && typeof record.paragraph === "object") return textOfParagraph(record.paragraph);
  if (record.table && typeof record.table === "object") return textOfTable(record.table);
  if (record.tableOfContents && typeof record.tableOfContents === "object") {
    return textOfContent((record.tableOfContents as { content?: unknown }).content);
  }
  return "";
}

function textOfParagraph(paragraph: unknown): string {
  if (!paragraph || typeof paragraph !== "object") return "";
  const elements = (paragraph as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) return "";
  let out = "";
  for (const element of elements) {
    if (!element || typeof element !== "object") continue;
    const textRun = (element as { textRun?: unknown }).textRun;
    if (!textRun || typeof textRun !== "object") continue;
    const content = (textRun as { content?: unknown }).content;
    if (typeof content === "string") out += content;
  }
  return out;
}

function textOfTable(table: unknown): string {
  if (!table || typeof table !== "object") return "";
  const rows = (table as { tableRows?: unknown }).tableRows;
  if (!Array.isArray(rows)) return "";
  let out = "";
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const cells = (row as { tableCells?: unknown }).tableCells;
    if (!Array.isArray(cells)) continue;
    for (const cell of cells) {
      if (!cell || typeof cell !== "object") continue;
      out += textOfContent((cell as { content?: unknown }).content);
    }
  }
  return out;
}

/** The body always ends with a newline, and that newline cannot be deleted. */
function endIndexOf(content: unknown): number | null {
  if (!Array.isArray(content)) return null;
  if (content.length === 0) return 2;
  let end = 0;
  for (const element of content) {
    if (!element || typeof element !== "object") continue;
    const value = (element as { endIndex?: unknown }).endIndex;
    if (typeof value === "number" && Number.isSafeInteger(value) && value > end) end = value;
  }
  return end >= 2 ? end : null;
}

function rangeOf(startIndex: number, endIndex: number, tabId: string | undefined): Record<string, unknown> {
  return { startIndex, endIndex, ...(tabId ? { tabId } : {}) };
}

function locationOf(index: number, tabId: string | undefined): Record<string, unknown> {
  return { index, ...(tabId ? { tabId } : {}) };
}

async function accessToken(
  secrets: DocsSecrets,
  fetchImpl: typeof fetch,
  force: boolean,
): Promise<{ accessToken: string } | { error: string }> {
  const cached = force ? undefined : tokenCache.get(secrets.refreshToken);
  if (cached && cached.expiresAt > Date.now()) return { accessToken: cached.accessToken };
  const response = await docsFetch(fetchImpl, TOKEN_URL, {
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
  method: "GET" | "POST",
  url: string,
  accessToken: string,
  fetchImpl: typeof fetch,
  body?: unknown,
): Promise<{ response: Response } | { unauthorized: true }> {
  const headers = new Headers({ Authorization: `Bearer ${accessToken}` });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await docsFetch(fetchImpl, url, {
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

async function docsFetch(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const response = await fetchImpl(url, { ...init, redirect: "manual" });
  if (isRedirect(response)) {
    await response.body?.cancel();
    throw new Error("Google redirected the request.");
  }
  return response;
}

function docsUrl(path: string, query: Record<string, string | undefined>): string {
  const url = new URL(`/v1${path}`, DOCS_ORIGIN);
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

function readId(value: unknown, label: string): string | { error: string } {
  if (typeof value !== "string") return { error: `Pass ${label}.` };
  const id = value.trim();
  if (!id || id.length > MAX_ID || !/^[A-Za-z0-9_-]+$/.test(id)) return { error: `Pass ${label}.` };
  return id;
}

function optionalTab(value: unknown): string | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return { error: "Pass a tab name." };
  const name = value.trim();
  if (!name) return undefined;
  if (name.length > MAX_TAB || /[\u0000-\u001f]/.test(name)) return { error: "Pass a tab name." };
  return name;
}

function readText(value: unknown, label: string, allowEmpty: boolean): { text: string } | { error: string } {
  if (typeof value !== "string") return { error: `Pass the text to ${label}.` };
  const text = value.replace(/[\u0000-\u0008\u000c-\u001f]/g, "");
  if (!allowEmpty && !text) return { error: `Pass the text to ${label}.` };
  if (text.length > MAX_TEXT) return { error: "The text is too long." };
  return { text };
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
    return "Google did not find that document.";
  }
  const text = await response.text();
  try {
    const body = JSON.parse(text) as { error?: { message?: unknown; errors?: { reason?: unknown }[] } };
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
