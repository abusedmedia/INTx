const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_ORIGIN = "https://gmail.googleapis.com";
const MAX_ID = 128;
const MAX_QUERY = 500;
const MAX_TEXT = 10_000;
const MAX_HEADER = 500;
const PAGE = 10;
const RATE_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded"]);

export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_COMPOSE_SCOPE = "https://www.googleapis.com/auth/gmail.compose";
export const GMAIL_READ_OPERATIONS = ["search", "get"] as const;
export const GMAIL_DRAFT_OPERATIONS = ["list_drafts", "get_draft", "create_draft", "update_draft", "delete_draft"] as const;
export const GMAIL_OPERATIONS = [...GMAIL_READ_OPERATIONS, ...GMAIL_DRAFT_OPERATIONS] as const;

const DRAFT_OPS = new Set<string>(GMAIL_DRAFT_OPERATIONS);
const ALL_OPS = new Set<string>(GMAIL_OPERATIONS);

export type GmailSecrets = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

type SearchCall = { kind: "search"; query: string; pageToken: string };
type GetCall = { kind: "get"; id: string };
type ListDraftsCall = { kind: "list_drafts"; pageToken: string };
type DraftCall = { kind: "get_draft" | "delete_draft"; id: string };
type WriteDraftCall = { kind: "create_draft" | "update_draft"; id: string; raw: string };
type GmailCall = SearchCall | GetCall | ListDraftsCall | DraftCall | WriteDraftCall;

type CachedToken = { accessToken: string; expiresAt: number };
const tokenCache = new Map<string, CachedToken>();

export function clearGmailTokens(): void {
  tokenCache.clear();
}

export function gmailDraftsEnabled(values: { drafts?: unknown } | undefined): boolean {
  return values?.drafts === "on";
}

export function operationsForDrafts(drafts: boolean): readonly string[] {
  return drafts ? GMAIL_OPERATIONS : GMAIL_READ_OPERATIONS;
}

export function gmailScopes(drafts: boolean): string {
  return drafts ? `${GMAIL_READ_SCOPE} ${GMAIL_COMPOSE_SCOPE}` : GMAIL_READ_SCOPE;
}

export async function runGmail(
  args: Record<string, unknown>,
  secrets: GmailSecrets,
  draftsEnabled: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const hidden = [secrets.clientId, secrets.clientSecret, secrets.refreshToken].filter((value) => value.length >= 8);
  const built = buildCall(args, draftsEnabled);
  if ("error" in built) return seal({ error: built.error }, hidden);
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

function buildCall(args: Record<string, unknown>, draftsEnabled: boolean): { call: GmailCall } | { error: string } {
  const operation = typeof args.operation === "string" ? args.operation.trim() : "";
  if (!ALL_OPS.has(operation)) return { error: "Pass an operation." };
  if (DRAFT_OPS.has(operation) && !draftsEnabled) return { error: "Turn on Drafts in Settings to use drafts." };
  if (operation === "search") {
    const query = readText(args.query, "a search query", MAX_QUERY, false);
    if (typeof query !== "string") return query;
    const pageToken = readOptional(args.pageToken, "a page token");
    if (typeof pageToken !== "string") return pageToken;
    return { call: { kind: "search", query, pageToken } };
  }
  if (operation === "list_drafts") {
    const pageToken = readOptional(args.pageToken, "a page token");
    if (typeof pageToken !== "string") return pageToken;
    return { call: { kind: "list_drafts", pageToken } };
  }
  if (operation === "get" || operation === "get_draft" || operation === "delete_draft") {
    const id = readId(operation === "get" ? args.messageId : args.draftId, operation === "get" ? "a message id" : "a draft id");
    if (typeof id !== "string") return id;
    if (operation === "get") return { call: { kind: "get", id } };
    return { call: { kind: operation, id } };
  }
  const draft = draftMessage(args, operation === "update_draft");
  if ("error" in draft) return draft;
  return {
    call: {
      kind: operation === "update_draft" ? "update_draft" : "create_draft",
      id: draft.id,
      raw: draft.raw,
    },
  };
}

function draftMessage(
  args: Record<string, unknown>,
  needsId: boolean,
): { id: string; raw: string } | { error: string } {
  const id = needsId ? readId(args.draftId, "a draft id") : "";
  if (typeof id !== "string") return id;
  const to = readText(args.to, "a recipient", 500, true);
  if (typeof to !== "string") return to;
  const subject = readText(args.subject, "a subject", 500, true);
  if (typeof subject !== "string") return subject;
  const body = readText(args.body, "a message body", MAX_TEXT, true);
  if (typeof body !== "string") return body;
  const raw = rfc822({ to, subject, body });
  return { id, raw };
}

async function perform(
  call: GmailCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  if (call.kind === "search") return searchMessages(call, accessToken, fetchImpl);
  if (call.kind === "get") return readMessage(call.id, accessToken, fetchImpl);
  if (call.kind === "list_drafts") return listDrafts(call, accessToken, fetchImpl);
  if (call.kind === "get_draft") return readDraft(call.id, accessToken, fetchImpl);
  if (call.kind === "delete_draft") return removeDraft(call.id, accessToken, fetchImpl);
  if (call.kind === "create_draft" || call.kind === "update_draft") return saveDraft(call, accessToken, fetchImpl);
  return { error: "That operation is not available." };
}

async function searchMessages(
  call: SearchCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const listed = await sendJson("GET", gmailUrl("/users/me/messages", { q: call.query, maxResults: String(PAGE), pageToken: call.pageToken }), accessToken, fetchImpl);
  if ("unauthorized" in listed || "error" in listed) return listed;
  const ids = messageIds(listed.body);
  const messages = [];
  for (const id of ids) {
    const loaded = await sendJson(
      "GET",
      gmailUrl(`/users/me/messages/${encodeURIComponent(id)}`, { format: "metadata", metadataHeaders: "Subject" }),
      accessToken,
      fetchImpl,
    );
    if ("unauthorized" in loaded) return loaded;
    if ("error" in loaded) continue;
    messages.push(messageSummary(loaded.body));
  }
  const next = textField(listed.body, "nextPageToken");
  return { done: { messages, ...(next ? { pageToken: next } : {}) } };
}

async function readMessage(
  id: string,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const loaded = await sendJson("GET", gmailUrl(`/users/me/messages/${encodeURIComponent(id)}`, { format: "full" }), accessToken, fetchImpl);
  if ("unauthorized" in loaded || "error" in loaded) return loaded;
  const summary = messageSummary(loaded.body);
  const text = plainText(recordField(loaded.body, "payload")).slice(0, MAX_TEXT);
  return { done: { ...summary, text } };
}

async function listDrafts(
  call: ListDraftsCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const listed = await sendJson("GET", gmailUrl("/users/me/drafts", { maxResults: String(PAGE), pageToken: call.pageToken }), accessToken, fetchImpl);
  if ("unauthorized" in listed || "error" in listed) return listed;
  const drafts = Array.isArray(listed.body.drafts)
    ? listed.body.drafts.slice(0, PAGE).flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const id = textField(item as Record<string, unknown>, "id");
        const message = recordField(item as Record<string, unknown>, "message");
        const messageId = textField(message, "id");
        return id ? [{ id, ...(messageId ? { messageId } : {}) }] : [];
      })
    : [];
  const next = textField(listed.body, "nextPageToken");
  return { done: { drafts, ...(next ? { pageToken: next } : {}) } };
}

async function readDraft(
  id: string,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const loaded = await sendJson("GET", gmailUrl(`/users/me/drafts/${encodeURIComponent(id)}`, { format: "full" }), accessToken, fetchImpl);
  if ("unauthorized" in loaded || "error" in loaded) return loaded;
  const message = recordField(loaded.body, "message");
  const summary = messageSummary(message);
  return { done: { id, ...summary, text: plainText(recordField(message, "payload")).slice(0, MAX_TEXT) } };
}

async function removeDraft(
  id: string,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const removed = await sendJson("DELETE", gmailUrl(`/users/me/drafts/${encodeURIComponent(id)}`, {}), accessToken, fetchImpl);
  if ("unauthorized" in removed || "error" in removed) return removed;
  return { done: { id, deleted: true } };
}

async function saveDraft(
  call: WriteDraftCall,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ done: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const path = call.kind === "update_draft" ? `/users/me/drafts/${encodeURIComponent(call.id)}` : "/users/me/drafts";
  const method = call.kind === "update_draft" ? "PUT" : "POST";
  const saved = await sendJson(method, gmailUrl(path, {}), accessToken, fetchImpl, { message: { raw: call.raw } });
  if ("unauthorized" in saved || "error" in saved) return saved;
  const id = textField(saved.body, "id");
  const message = recordField(saved.body, "message");
  return { done: { id: id || call.id, messageId: textField(message, "id") } };
}

async function accessToken(
  secrets: GmailSecrets,
  fetchImpl: typeof fetch,
  force: boolean,
): Promise<{ accessToken: string } | { error: string }> {
  const cached = force ? undefined : tokenCache.get(secrets.refreshToken);
  if (cached && cached.expiresAt > Date.now()) return { accessToken: cached.accessToken };
  const response = await gmailFetch(fetchImpl, TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: secrets.refreshToken,
      client_id: secrets.clientId,
      client_secret: secrets.clientSecret,
    }).toString(),
  });
  const body = await readJson(response);
  if (!response.ok) {
    tokenCache.delete(secrets.refreshToken);
    return { error: "Google did not refresh the token." };
  }
  const access = textField(body, "access_token");
  if (!access) return { error: "Google did not refresh the token." };
  const expiresIn = numberField(body, "expires_in");
  if (expiresIn > 120) {
    tokenCache.set(secrets.refreshToken, { accessToken: access, expiresAt: Date.now() + (expiresIn - 60) * 1000 });
  }
  return { accessToken: access };
}

async function sendJson(
  method: "GET" | "POST" | "PUT" | "DELETE",
  url: string,
  accessToken: string,
  fetchImpl: typeof fetch,
  body?: unknown,
): Promise<{ body: Record<string, unknown> } | { unauthorized: true } | { error: string }> {
  const headers = new Headers({ Authorization: `Bearer ${accessToken}` });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await gmailFetch(fetchImpl, url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401) {
    await response.body?.cancel();
    return { unauthorized: true };
  }
  if (response.status === 204) return { body: {} };
  const json = await readJson(response);
  if (!response.ok) return { error: googleError(json, response.status) };
  return { body: json };
}

async function gmailFetch(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const response = await fetchImpl(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(20_000) });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new Error("Google redirected the request.");
  }
  return response;
}

function gmailUrl(path: string, query: Record<string, string>): string {
  const url = new URL(`/gmail/v1${path}`, GMAIL_ORIGIN);
  for (const [key, value] of Object.entries(query)) {
    if (!value) continue;
    if (key === "metadataHeaders") {
      url.searchParams.append("metadataHeaders", "From");
      url.searchParams.append("metadataHeaders", "Subject");
      url.searchParams.append("metadataHeaders", "Date");
      continue;
    }
    url.searchParams.set(key, value);
  }
  return url.toString();
}

function messageIds(body: Record<string, unknown>): string[] {
  if (!Array.isArray(body.messages)) return [];
  const ids: string[] = [];
  for (const item of body.messages) {
    if (!item || typeof item !== "object") continue;
    const id = textField(item as Record<string, unknown>, "id");
    if (id) ids.push(id);
  }
  return ids.slice(0, PAGE);
}

function messageSummary(body: Record<string, unknown>): Record<string, unknown> {
  const headers = headerMap(recordField(body, "payload"));
  return {
    id: textField(body, "id"),
    threadId: textField(body, "threadId"),
    from: clip(headers.get("from") ?? ""),
    subject: clip(headers.get("subject") ?? ""),
    date: clip(headers.get("date") ?? ""),
    snippet: clip(textField(body, "snippet")),
  };
}

function headerMap(payload: Record<string, unknown>): Map<string, string> {
  const headers = new Map<string, string>();
  if (!Array.isArray(payload.headers)) return headers;
  for (const header of payload.headers) {
    if (!header || typeof header !== "object") continue;
    const name = textField(header as Record<string, unknown>, "name").toLowerCase();
    const value = textField(header as Record<string, unknown>, "value");
    if (name && value && !headers.has(name)) headers.set(name, value);
  }
  return headers;
}

function plainText(payload: Record<string, unknown>): string {
  const mime = textField(payload, "mimeType");
  const data = textField(recordField(payload, "body"), "data");
  if (mime === "text/plain" && data) return decodeBase64Url(data);
  if (!Array.isArray(payload.parts)) return mime.startsWith("text/") && data ? decodeBase64Url(data) : "";
  let text = "";
  for (const part of payload.parts) {
    if (!part || typeof part !== "object") continue;
    const next = plainText(part as Record<string, unknown>);
    if (next) text = text ? `${text}\n${next}` : next;
    if (text.length >= MAX_TEXT) break;
  }
  return text;
}

function rfc822(message: { to: string; subject: string; body: string }): string {
  const lines = [
    `To: ${message.to.replace(/[\r\n]/g, " ")}`,
    `Subject: ${message.subject.replace(/[\r\n]/g, " ")}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    message.body,
  ];
  return base64Url(new TextEncoder().encode(lines.join("\r\n")));
}

function decodeBase64Url(value: string): string {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function googleError(body: Record<string, unknown>, status: number): string {
  const error = recordField(body, "error");
  const reasons = Array.isArray(error.errors) ? error.errors : [];
  for (const item of reasons) {
    if (!item || typeof item !== "object") continue;
    const reason = textField(item as Record<string, unknown>, "reason");
    if (RATE_REASONS.has(reason)) return "Google limited the request. Try again shortly.";
  }
  if (status === 404) return "Google could not find that mail.";
  if (status === 403) return "Google refused that mail request.";
  return "Google could not complete the request.";
}

function readId(value: unknown, label: string): string | { error: string } {
  if (typeof value !== "string") return { error: `Pass ${label}.` };
  const id = value.trim();
  if (!id || id.length > MAX_ID || !/^[A-Za-z0-9_-]+$/.test(id)) return { error: `Pass ${label}.` };
  return id;
}

function readOptional(value: unknown, label: string): string | { error: string } {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return { error: `Pass ${label}.` };
  const text = value.trim();
  if (text.length > 256 || /[\u0000-\u001f]/.test(text)) return { error: `Pass ${label}.` };
  return text;
}

function readText(value: unknown, label: string, max: number, required: boolean): string | { error: string } {
  if (value === undefined || value === null || value === "") {
    return required ? { error: `Pass ${label}.` } : "";
  }
  if (typeof value !== "string") return { error: `Pass ${label}.` };
  const text = value.trim();
  if (!text && required) return { error: `Pass ${label}.` };
  if (text.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) return { error: `Pass ${label}.` };
  return text;
}

function textField(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === "string" ? value : "";
}

function numberField(body: Record<string, unknown>, key: string): number {
  const value = body[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function recordField(body: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = body[key];
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function clip(value: string): string {
  return value.length > MAX_HEADER ? value.slice(0, MAX_HEADER) : value;
}

function seal(body: Record<string, unknown>, hidden: string[]): string {
  const json = JSON.stringify(body);
  return hidden.reduce((text, secret) => text.split(secret).join("[redacted]"), json);
}

function failureMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Google could not be reached.";
}
