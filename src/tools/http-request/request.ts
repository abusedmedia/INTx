import { buildHttpCall } from "./settings.ts";
import type { ToolSettingValue } from "../types.ts";

const MAX_BODY = 100_000;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

export async function performHttpRequest(
  values: Record<string, ToolSettingValue>,
  args: Record<string, unknown>,
  secrets: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const built = buildHttpCall(values, args, secrets);
  if ("error" in built) return JSON.stringify({ error: built.error });
  const { call } = built;
  try {
    const response = await sendHttpCall(call, Object.keys(secrets).length > 0, fetchImpl);
    return await packHttpResponse(response);
  } catch (error) {
    return JSON.stringify({ error: requestFailure(error) });
  }
}

async function sendHttpCall(call: { url: string; method: string; headers: [string, string][]; body?: string }, secret: boolean, fetchImpl: typeof fetch): Promise<Response> {
  const origin = new URL(call.url);
  let url = call.url;
  let method = call.method;
  let body = call.body;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: call.headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      if (!isRedirectError(error) || secret) throw error;
      const followed = await fetchImpl(call.url, {
        method: call.method,
        headers: call.headers,
        body: call.body,
        redirect: "follow",
        signal: AbortSignal.timeout(10_000),
      });
      if (!staysOn(origin, followed.url || call.url)) throw new Error("unexpected redirect");
      return followed;
    }
    if (response.type === "opaqueredirect" || response.status === 0) {
      if (secret) throw new Error("unexpected redirect");
      const followed = await fetchImpl(call.url, {
        method: call.method,
        headers: call.headers,
        body: call.body,
        redirect: "follow",
        signal: AbortSignal.timeout(10_000),
      });
      if (!staysOn(origin, followed.url || call.url)) throw new Error("unexpected redirect");
      return followed;
    }
    if (!REDIRECT_STATUS.has(response.status)) return response;
    const next = redirectTarget(url, response.headers.get("location"));
    if (!next || !staysOn(origin, next)) throw new Error("unexpected redirect");
    if (hop === MAX_REDIRECTS) throw new Error("unexpected redirect");
    const becomeGet = response.status === 303 || ((response.status === 301 || response.status === 302) && method !== "GET" && method !== "HEAD");
    if (becomeGet) {
      method = "GET";
      body = undefined;
    }
    url = next.toString();
  }
  throw new Error("unexpected redirect");
}

function redirectTarget(current: string, location: string | null): URL | null {
  if (!location || location.trim() !== location || /[\r\n]/.test(location)) return null;
  try {
    return new URL(location, current);
  } catch {
    return null;
  }
}

function staysOn(origin: URL, next: string | URL): boolean {
  let url: URL;
  try {
    url = typeof next === "string" ? new URL(next) : next;
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.hostname !== origin.hostname) return false;
  if (url.protocol === origin.protocol) return true;
  return origin.protocol === "http:" && url.protocol === "https:";
}

function isRedirectError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return /redirect/i.test(message);
}

async function packHttpResponse(response: Response): Promise<string> {
  const length = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY) return JSON.stringify({ error: "The response is too large." });
  const type = mediaType(response.headers.get("content-type"));
  if (type && !isJsonType(type) && !isTextType(type)) {
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > MAX_BODY) return JSON.stringify({ error: "The response is too large." });
    return JSON.stringify({ status: response.status, type, bytes: bytes.byteLength });
  }
  const text = await response.text();
  const truncated = text.length > MAX_BODY;
  const slice = truncated ? text.slice(0, MAX_BODY) : text;
  if (isJsonType(type) && !truncated) {
    try {
      return JSON.stringify({ status: response.status, body: JSON.parse(text) as unknown });
    } catch {
      return JSON.stringify({ status: response.status, body: text });
    }
  }
  return JSON.stringify({
    status: response.status,
    body: slice,
    ...(truncated ? { truncated: true } : {}),
  });
}

function mediaType(header: string | null): string {
  if (!header) return "";
  return header.split(";")[0]?.trim().toLowerCase() ?? "";
}

function isJsonType(type: string): boolean {
  return type === "application/json" || type.endsWith("+json");
}

function isTextType(type: string): boolean {
  return type === "" || type.startsWith("text/") || type === "application/xml" || type === "application/javascript" || type.endsWith("+xml");
}

function requestFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/redirect/i.test(message)) return "The request was redirected.";
  if (/timeout|timed out|aborted/i.test(message)) return "The request timed out.";
  return "The request failed.";
}
