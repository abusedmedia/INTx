import { MCP_CONNECT, MCP_TOKEN_REFUSED } from "./key.ts";
import { resourceMetadataUrl } from "./oauth.ts";
import { compareText, remoteToolName, type RemoteTool } from "./offer.ts";
import { bearerHeader } from "./settings.ts";

const VERSIONS = ["2025-06-18", "2025-03-26"];
const MAX_ARGUMENTS = 100_000;
const MAX_RESPONSE = 2_000_000;
const MAX_RESULT = 20_000;
const MAX_PAGES = 4;
const REQUEST_TIMEOUT = 10_000;
// A tool can research or crawl for minutes. The turn step stops at 15 minutes.
const CALL_TIMEOUT = 14 * 60 * 1000;
export const MAX_MCP_TOOLS = 40;

export type McpAuth = {
  url: string;
  token: string;
};

type FetchImpl = (input: string, init: RequestInit) => Promise<Response>;

type Session = {
  url: string;
  token: string;
  sessionId: string | null;
  version: string;
  nextId: number;
  fetchImpl: FetchImpl;
};

export async function mcpListTools(
  auth: McpAuth,
  fetchImpl: FetchImpl = fetch,
): Promise<{ tools: RemoteTool[]; truncated: boolean } | { error: string }> {
  const opened = await openSession(auth, fetchImpl);
  if ("error" in opened) return opened;
  const tools: RemoteTool[] = [];
  const seen = new Set<string>();
  let cursor = "";
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = cursor ? { cursor } : {};
    const listed = await rpc(opened, "tools/list", params);
    if ("error" in listed) return listed;
    const batch = readToolPage(listed.result);
    for (const tool of batch.tools) {
      if (seen.has(tool.name)) continue;
      seen.add(tool.name);
      tools.push(tool);
    }
    cursor = batch.cursor;
    if (tools.length >= MAX_MCP_TOOLS) {
      truncated = tools.length > MAX_MCP_TOOLS || cursor.length > 0;
      break;
    }
    if (!cursor) break;
    if (page === MAX_PAGES - 1) truncated = true;
  }
  tools.sort((a, b) => compareText(a.name, b.name) || compareText(a.title, b.title));
  return { tools: tools.slice(0, MAX_MCP_TOOLS), truncated };
}

export async function mcpCallTool(
  auth: McpAuth,
  name: string,
  args: Record<string, unknown>,
  fetchImpl: FetchImpl = fetch,
): Promise<string> {
  const remote = remoteToolName(name);
  if (!remote) return JSON.stringify({ error: "Choose a tool." });
  const payload = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  let encoded: string;
  try {
    encoded = JSON.stringify(payload);
  } catch {
    return JSON.stringify({ error: "The arguments are too long." });
  }
  if (encoded.length > MAX_ARGUMENTS) return JSON.stringify({ error: "The arguments are too long." });
  const opened = await openSession(auth, fetchImpl);
  if ("error" in opened) return JSON.stringify({ error: opened.error });
  const called = await rpc(opened, "tools/call", { name: remote, arguments: payload }, CALL_TIMEOUT);
  if ("error" in called) return JSON.stringify({ error: called.error });
  return packMcpResult(called.result, auth.token);
}

async function openSession(auth: McpAuth, fetchImpl: FetchImpl): Promise<Session | { error: string }> {
  const session: Session = {
    url: auth.url,
    token: auth.token,
    sessionId: null,
    version: VERSIONS[0] ?? "2025-06-18",
    nextId: 1,
    fetchImpl,
  };
  let last = "The MCP server does not support this client.";
  for (const version of VERSIONS) {
    session.sessionId = null;
    session.version = version;
    const init = await rpc(session, "initialize", {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: "INTx", version: "0.0.0" },
    });
    if ("error" in init) {
      last = init.error;
      if (!versionRejected(init.error)) return init;
      continue;
    }
    const agreed = negotiated(init.result, version);
    session.version = agreed;
    await rpc(session, "notifications/initialized");
    return session;
  }
  return { error: last };
}

async function rpc(
  session: Session,
  method: string,
  params?: unknown,
  timeout = REQUEST_TIMEOUT,
): Promise<{ result: unknown } | { error: string }> {
  const id = method.startsWith("notifications/") ? null : session.nextId++;
  const body: Record<string, unknown> = { jsonrpc: "2.0", method };
  if (id !== null) body.id = id;
  if (params !== undefined) body.params = params;
  const posted = await post(session, body, timeout);
  if ("error" in posted) return posted;
  if (id === null) return { result: null };
  const message = posted.message;
  if (!message || !sameId(message.id, id)) return { error: "The MCP server returned an unexpected response." };
  if (message.error) return { error: publicError(errorMessage(message.error), session.token) };
  return { result: message.result ?? null };
}

async function post(
  session: Session,
  body: Record<string, unknown>,
  timeout = REQUEST_TIMEOUT,
): Promise<{ message: RpcMessage | null } | { error: string }> {
  const headers = new Headers();
  headers.set("Content-Type", "application/json");
  headers.set("Accept", "application/json, text/event-stream");
  headers.set("MCP-Protocol-Version", session.version);
  if (session.sessionId) headers.set("Mcp-Session-Id", session.sessionId);
  const authorization = bearerHeader(session.token);
  if (authorization) headers.set("Authorization", authorization);
  let response: Response;
  try {
    const fetchImpl = session.fetchImpl;
    response = await fetchImpl.call(globalThis, session.url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    return reachError(error);
  }
  const sessionId = sessionIdFrom(response);
  if (sessionId) session.sessionId = sessionId;
  if (response.status === 0 || isRedirect(response.status)) {
    return { error: "The MCP server redirected. Use its https URL." };
  }
  if (response.status === 401 || response.status === 403) {
    if (response.status === 401 && !session.token && resourceMetadataUrl(response.headers.get("www-authenticate"))) {
      return { error: MCP_CONNECT };
    }
    return { error: session.token ? MCP_TOKEN_REFUSED : "The MCP server refused the request." };
  }
  if (response.status === 202 || response.status === 204) return { message: null };
  const text = await readResponseText(response, MAX_RESPONSE);
  if (typeof text !== "string") return text;
  const message = text.trim() ? readMessage(text, response.headers.get("content-type")) : null;
  if (!response.ok) {
    const detail = message?.error ? publicError(errorMessage(message.error), session.token) : "";
    if (detail && versionRejected(detail)) return { error: detail };
    return { error: `The MCP server returned ${response.status}.` };
  }
  if (!text.trim()) return { message: null };
  if (!message) return { error: "The MCP server returned an unexpected response." };
  return { message };
}

type RpcMessage = {
  id?: unknown;
  result?: unknown;
  error?: unknown;
};

function readToolPage(result: unknown): { tools: RemoteTool[]; cursor: string } {
  const record = result && typeof result === "object" && !Array.isArray(result) ? (result as Record<string, unknown>) : {};
  const rows = Array.isArray(record.tools) ? record.tools : [];
  const tools: RemoteTool[] = [];
  for (const row of rows) {
    const tool = readRemoteTool(row);
    if (tool) tools.push(tool);
  }
  const cursor = typeof record.nextCursor === "string" ? record.nextCursor.trim() : "";
  if (cursor.length < 1 || cursor.length > 256 || /[\u0000-\u001f\u007f]/.test(cursor)) return { tools, cursor: "" };
  return { tools, cursor };
}

function readRemoteTool(value: unknown): RemoteTool | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const name = typeof record.name === "string" ? remoteToolName(record.name) : null;
  if (!name) return null;
  const title = typeof record.title === "string" ? record.title.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const description = typeof record.description === "string" ? record.description.replace(/\s+/g, " ").trim().slice(0, 1000) : "";
  return {
    name,
    title: title || name,
    description,
    inputSchema: record.inputSchema ?? null,
  };
}

export function packMcpResult(result: unknown, token: string): string {
  const record = result && typeof result === "object" && !Array.isArray(result) ? (result as Record<string, unknown>) : null;
  if (!record || !Array.isArray(record.content)) return JSON.stringify({ error: "The MCP server returned an unexpected response." });
  const content = record.content.slice(0, 20).map((item) => packContent(item, token));
  const packed: { content: PackedContent[]; isError?: true } = { content };
  if (record.isError === true) packed.isError = true;
  return fitPackedResult(packed);
}

type PackedContent = { type: string; text?: string };

function fitPackedResult(packed: { content: PackedContent[]; isError?: true }): string {
  let json = JSON.stringify(packed);
  if (json.length <= MAX_RESULT) return json;
  const items = packed.content;
  for (let index = items.length - 1; index >= 0 && json.length > MAX_RESULT; index -= 1) {
    const text = items[index]?.text;
    if (!text) continue;
    const item = items[index];
    if (!item) continue;
    item.text = text.slice(0, Math.max(0, text.length - (json.length - MAX_RESULT)));
    json = JSON.stringify(packed);
  }
  while (json.length > MAX_RESULT && items.length > 0) {
    items.pop();
    json = JSON.stringify(packed);
  }
  if (json.length > MAX_RESULT) return JSON.stringify({ error: "The result is too long." });
  return json;
}

function packContent(value: unknown, token: string): PackedContent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { type: "text", text: "" };
  const record = value as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type : "";
  if (type === "text") return { type: "text", text: redact(typeof record.text === "string" ? record.text : "", token).slice(0, MAX_RESULT) };
  if (type === "resource") {
    const resource = record.resource && typeof record.resource === "object" ? (record.resource as Record<string, unknown>) : {};
    if (typeof resource.text === "string") return { type: "resource", text: redact(resource.text, token).slice(0, MAX_RESULT) };
    return { type: "resource" };
  }
  if (type) return { type };
  return { type: "text", text: "" };
}

function readMessage(text: string, contentType: string | null): RpcMessage | null {
  const media = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (media === "text/event-stream") return messageFromSse(text);
  if (media === "application/json" || media === "") {
    const parsed = parseMessage(text);
    if (parsed) return parsed;
  }
  return messageFromSse(text) ?? parseMessage(text);
}

function messageFromSse(text: string): RpcMessage | null {
  const events: string[] = [];
  let data: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line === "") {
      if (data.length > 0) events.push(data.join("\n"));
      data = [];
      continue;
    }
    if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  if (data.length > 0) events.push(data.join("\n"));
  let fallback: RpcMessage | null = null;
  for (const raw of events) {
    const message = parseMessage(raw);
    if (!message) continue;
    if (message.id !== undefined) return message;
    fallback = message;
  }
  return fallback;
}

function parseMessage(text: string): RpcMessage | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as RpcMessage;
  } catch {
    return null;
  }
}

function negotiated(result: unknown, sent: string): string {
  if (!result || typeof result !== "object") return sent;
  const version = (result as { protocolVersion?: unknown }).protocolVersion;
  if (typeof version === "string" && /^\d{4}-\d{2}-\d{2}$/.test(version)) return version;
  return sent;
}

function versionRejected(message: string): boolean {
  return /protocol version/i.test(message);
}

function errorMessage(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" ? message : "";
}

function sameId(value: unknown, id: number): boolean {
  return value === id || value === String(id);
}

async function readResponseText(response: Response, max: number): Promise<string | { error: string }> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (text.length > max) return { error: "The MCP server response is too large." };
    return text;
  }
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (text.length <= max) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
      if (text.length > max) {
        await reader.cancel();
        return { error: "The MCP server response is too large." };
      }
    }
  } catch (error) {
    return reachError(error);
  }
  text += decoder.decode();
  if (text.length > max) return { error: "The MCP server response is too large." };
  return text;
}

function reachError(error: unknown): { error: string } {
  if (timedOut(error)) return { error: "The MCP server did not respond in time." };
  return { error: "The MCP server could not be reached." };
}

function timedOut(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  const cause = error.cause;
  return cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError");
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function sessionIdFrom(response: Response): string | null {
  const value = response.headers.get("mcp-session-id")?.trim() ?? "";
  if (!/^[A-Za-z0-9._~-]{1,128}$/.test(value)) return null;
  return value;
}

function publicError(message: string, token: string): string {
  const text = redact(message, token).replace(/\s+/g, " ").trim();
  if (!text) return "The MCP server rejected the request.";
  return text.slice(0, 200);
}

function redact(message: string, token: string): string {
  let text = message.replace(/https?:\/\/[^\s]+/gi, "…");
  if (token.length >= 8) text = text.split(token).join("…");
  return text;
}
