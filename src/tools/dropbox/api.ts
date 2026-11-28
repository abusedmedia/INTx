const RPC = "https://api.dropboxapi.com";
const CONTENT = "https://content.dropboxapi.com";
const MAX_RESULT = 12_000;
const MAX_PATH = 1024;
const MAX_QUERY = 500;
const MAX_CURSOR = 8_000;
const MAX_UPLOAD = 100_000;
const MAX_UPLOAD_BYTES = 350_000;
const MAX_DOWNLOAD = 100_000;
const MAX_TEXT = 10_000;
const LIST_LIMIT = 50;
const LIST_PAGE_MAX = 2000;
const SEARCH_LIMIT = 20;

export const DROPBOX_OPERATIONS = [
  "list_folder",
  "list_continue",
  "get_metadata",
  "search",
  "search_continue",
  "create_folder",
  "delete",
  "move",
  "copy",
  "upload",
  "download",
  "temporary_link",
  "create_shared_link",
] as const;

const OPERATIONS = new Set<string>(DROPBOX_OPERATIONS);

export type DropboxSecrets = {
  appKey: string;
  appSecret: string;
  refreshToken: string;
};

type Item = {
  tag: string;
  name: string;
  path: string;
  pathLower?: string;
  id?: string;
  size?: number;
};

type RpcCall = { kind: "rpc"; url: string; body: unknown; pageLimit?: number | null; collectAll?: boolean };
type UploadCall = { kind: "upload"; arg: unknown; body: string | Uint8Array };
type DownloadCall = { kind: "download"; arg: unknown; path: string };
type LinkCall = { kind: "link"; url: string; body: unknown; path: string; shared?: boolean };
type DropboxCall = RpcCall | UploadCall | DownloadCall | LinkCall;

type CachedToken = { accessToken: string; expiresAt: number };

const tokenCache = new Map<string, CachedToken>();
const pathRoots = new Map<string, string | null>();

export function clearDropboxTokens(): void {
  tokenCache.clear();
  pathRoots.clear();
}

export async function runDropbox(
  args: Record<string, unknown>,
  secrets: DropboxSecrets,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const hidden = [secrets.appKey, secrets.appSecret, secrets.refreshToken].filter((value) => value.length >= 8);
  const built = buildCall(args);
  if ("error" in built) return seal({ error: built.error }, hidden);
  try {
    const token = await accessToken(secrets, fetchImpl, false);
    if ("error" in token) return seal({ error: token.error }, hidden);
    let access = token.accessToken;
    let response = await send(built.call, access, fetchImpl);
    let tokens = [...hidden, access];
    if (response.status === 401) {
      await response.body?.cancel();
      tokenCache.delete(secrets.refreshToken);
      pathRoots.delete(access);
      const again = await accessToken(secrets, fetchImpl, true);
      if ("error" in again) return seal({ error: again.error }, tokens);
      access = again.accessToken;
      response = await send(built.call, access, fetchImpl);
      tokens = [...tokens, access];
      if (response.status === 401) {
        tokenCache.delete(secrets.refreshToken);
        pathRoots.delete(access);
      }
    }
    if (built.call.kind === "link" && built.call.shared) {
      const shared = await resolveSharedLink(built.call, response, access, secrets, tokens, fetchImpl);
      return seal(shared.result, shared.tokens);
    }
    let result = await readResult(built.call, response);
    if (built.call.kind === "rpc" && built.call.collectAll && !result.error) {
      const collected = await collectListPages(result, access, secrets, tokens, fetchImpl);
      result = collected.result;
      tokens = collected.tokens;
    }
    return seal(result, tokens);
  } catch (error) {
    return seal({ error: failureMessage(error) }, hidden);
  }
}

function buildCall(args: Record<string, unknown>): { call: DropboxCall } | { error: string } {
  const operation = typeof args.operation === "string" ? args.operation.trim() : "";
  if (!OPERATIONS.has(operation)) return { error: "Pass an operation." };
  if (operation === "list_continue" || operation === "search_continue") {
    const cursor = readCursor(operation === "list_continue" ? listCursor(args) : args.cursor);
    if (typeof cursor !== "string") return cursor;
    if (operation === "search_continue") {
      return { call: { kind: "rpc", url: `${RPC}/2/files/search/continue_v2`, body: { cursor } } };
    }
    const limit = readListLimit(args.limit);
    if (limit !== null && typeof limit === "object") return limit;
    return {
      call: {
        kind: "rpc",
        url: `${RPC}/2/files/list_folder/continue`,
        body: { cursor },
        pageLimit: limit,
        collectAll: limit === null,
      },
    };
  }
  if (operation === "search") {
    const query = readBounded(args.query, "the search text", MAX_QUERY, true);
    if (typeof query !== "string") return query;
    const path = readPath(args.path, true);
    if (typeof path !== "string") return path;
    const options: { max_results: number; path?: string } = { max_results: SEARCH_LIMIT };
    if (path) options.path = path;
    return { call: { kind: "rpc", url: `${RPC}/2/files/search_v2`, body: { query, options } } };
  }
  if (operation === "list_folder") {
    const limit = readListLimit(args.limit);
    if (limit !== null && typeof limit === "object") return limit;
    const pending = listCursor(args);
    if (pending !== undefined) {
      const cursor = readCursor(pending);
      if (typeof cursor !== "string") return cursor;
      return {
        call: {
          kind: "rpc",
          url: `${RPC}/2/files/list_folder/continue`,
          body: { cursor },
          pageLimit: limit,
          collectAll: limit === null,
        },
      };
    }
    const path = readPath(args.path, true);
    if (typeof path !== "string") return path;
    const pageSize = limit === null ? LIST_PAGE_MAX : limit;
    return {
      call: {
        kind: "rpc",
        url: `${RPC}/2/files/list_folder`,
        body: { path, limit: pageSize, recursive: false },
        pageLimit: limit,
        collectAll: limit === null,
      },
    };
  }
  if (operation === "move" || operation === "copy") {
    const fromPath = readPath(args.path, false);
    if (typeof fromPath !== "string") return fromPath;
    const toPath = readPath(args.toPath, false);
    if (typeof toPath !== "string") return { error: "Pass a destination path that starts with /." };
    if (fromPath === toPath) return { error: "Pass a destination path that starts with /." };
    const endpoint = operation === "move" ? "move_v2" : "copy_v2";
    return {
      call: {
        kind: "rpc",
        url: `${RPC}/2/files/${endpoint}`,
        body: { from_path: fromPath, to_path: toPath },
      },
    };
  }
  const path = readPath(args.path, false);
  if (typeof path !== "string") return path;
  if (operation === "upload") {
    if (typeof args.contents !== "string") return { error: "Pass the text or base64 contents to upload." };
    const encoding = readUploadEncoding(args.encoding);
    if (typeof encoding !== "string") return encoding;
    if (encoding === "base64") {
      const decoded = decodeBase64Contents(args.contents);
      if ("error" in decoded) return decoded;
      return {
        call: {
          kind: "upload",
          arg: { path, mode: "add", autorename: false, mute: true },
          body: decoded.bytes,
        },
      };
    }
    if (args.contents.length > MAX_UPLOAD) return { error: "The text is too long." };
    return {
      call: {
        kind: "upload",
        arg: { path, mode: "add", autorename: false, mute: true },
        body: args.contents,
      },
    };
  }
  if (operation === "download") return { call: { kind: "download", arg: { path }, path } };
  if (operation === "temporary_link") {
    return { call: { kind: "link", url: `${RPC}/2/files/get_temporary_link`, body: { path }, path } };
  }
  if (operation === "create_shared_link") {
    return {
      call: {
        kind: "link",
        url: `${RPC}/2/sharing/create_shared_link_with_settings`,
        body: {
          path,
          settings: {
            audience: { ".tag": "public" },
            access: { ".tag": "viewer" },
            allow_download: true,
          },
        },
        path,
        shared: true,
      },
    };
  }
  const endpoint = operation === "create_folder" ? "create_folder_v2" : operation === "delete" ? "delete_v2" : "get_metadata";
  return { call: { kind: "rpc", url: `${RPC}/2/files/${endpoint}`, body: { path } } };
}

async function accessToken(
  secrets: DropboxSecrets,
  fetchImpl: typeof fetch,
  force: boolean,
): Promise<{ accessToken: string } | { error: string }> {
  const cached = force ? undefined : tokenCache.get(secrets.refreshToken);
  if (cached && cached.expiresAt > Date.now()) return { accessToken: cached.accessToken };
  const response = await dropboxFetch(fetchImpl, `${RPC}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: secrets.refreshToken,
      client_id: secrets.appKey,
      client_secret: secrets.appSecret,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await readJson(response);
  if (!response.ok) {
    tokenCache.delete(secrets.refreshToken);
    return { error: tokenFailure(body) };
  }
  const access = textField(body, "access_token");
  if (!access) return { error: "Dropbox did not refresh the token." };
  const expiresIn = numberField(body, "expires_in");
  if (expiresIn > 120) {
    tokenCache.set(secrets.refreshToken, {
      accessToken: access,
      expiresAt: Date.now() + (expiresIn - 60) * 1000,
    });
  }
  return { accessToken: access };
}

async function send(call: DropboxCall, accessToken: string, fetchImpl: typeof fetch): Promise<Response> {
  const headers = new Headers({ Authorization: `Bearer ${accessToken}` });
  const pathRoot = await pathRootFor(accessToken, fetchImpl);
  if (pathRoot) headers.set("Dropbox-API-Path-Root", pathRoot);
  if (call.kind === "upload") {
    headers.set("Dropbox-API-Arg", dropboxArg(call.arg));
    headers.set("Content-Type", "application/octet-stream");
    return dropboxFetch(fetchImpl, `${CONTENT}/2/files/upload`, {
      method: "POST",
      headers,
      // Workers accept Uint8Array; DOM BodyInit typings lag ArrayBufferLike.
      body: call.body as BodyInit,
      signal: AbortSignal.timeout(20_000),
    });
  }
  if (call.kind === "download") {
    headers.set("Dropbox-API-Arg", dropboxArg(call.arg));
    return dropboxFetch(fetchImpl, `${CONTENT}/2/files/download`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(20_000),
    });
  }
  headers.set("Content-Type", "application/json");
  return dropboxFetch(fetchImpl, call.url, {
    method: "POST",
    headers,
    body: JSON.stringify(call.body),
    signal: AbortSignal.timeout(10_000),
  });
}

async function dropboxFetch(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const response = await fetchImpl(url, { ...init, redirect: "manual" });
  if (response.type === "opaqueredirect" || response.status === 0 || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel();
    throw new Error("Dropbox redirected the request.");
  }
  return response;
}

async function pathRootFor(accessToken: string, fetchImpl: typeof fetch): Promise<string | null> {
  const cached = pathRoots.get(accessToken);
  if (cached !== undefined) return cached;
  const response = await dropboxFetch(fetchImpl, `${RPC}/2/users/get_current_account`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: "null",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const header = pathRootHeader(await readJson(response));
  pathRoots.set(accessToken, header);
  return header;
}

function pathRootHeader(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const info = (body as { root_info?: unknown }).root_info;
  if (!info || typeof info !== "object") return null;
  const rootId = textField(info, "root_namespace_id");
  const homeId = textField(info, "home_namespace_id");
  if (!rootId || rootId === homeId) return null;
  return dropboxArg({ ".tag": "root", root: rootId });
}

async function resolveSharedLink(
  call: LinkCall,
  response: Response,
  startAccess: string,
  secrets: DropboxSecrets,
  tokens: string[],
  fetchImpl: typeof fetch,
): Promise<{ result: Record<string, unknown>; tokens: string[] }> {
  if (response.ok) {
    return { result: sharedLinkResult(await readJson(response), call.path), tokens };
  }
  if (response.status === 429) return { result: { error: "Dropbox is rate limiting this call." }, tokens };
  if (response.status === 401) return { result: { error: "Dropbox refused the access token." }, tokens };
  const { json: body, text } = await readBody(response);
  if (sharedLinkAlreadyExists(body)) {
    const existing = sharedLinkResult(sharedLinkErrorMetadata(body), call.path);
    if (typeof existing.link === "string") return { result: existing, tokens };
    return listExistingSharedLink(call.path, startAccess, secrets, tokens, fetchImpl);
  }
  return { result: { error: errorFromBody(body, response.status, text) }, tokens };
}

async function listExistingSharedLink(
  path: string,
  startAccess: string,
  secrets: DropboxSecrets,
  tokens: string[],
  fetchImpl: typeof fetch,
): Promise<{ result: Record<string, unknown>; tokens: string[] }> {
  const call: RpcCall = {
    kind: "rpc",
    url: `${RPC}/2/sharing/list_shared_links`,
    body: { path, direct_only: true },
  };
  let access = startAccess;
  let hidden = tokens;
  let response = await send(call, access, fetchImpl);
  if (response.status === 401) {
    await response.body?.cancel();
    tokenCache.delete(secrets.refreshToken);
    pathRoots.delete(access);
    const again = await accessToken(secrets, fetchImpl, true);
    if ("error" in again) return { result: { error: again.error }, tokens: hidden };
    access = again.accessToken;
    hidden = [...hidden, access];
    response = await send(call, access, fetchImpl);
    if (response.status === 401) {
      tokenCache.delete(secrets.refreshToken);
      pathRoots.delete(access);
    }
  }
  if (!response.ok) return { result: { error: await readError(response) }, tokens: hidden };
  const body = await readJson(response);
  const links = body && typeof body === "object" && Array.isArray((body as { links?: unknown }).links)
    ? (body as { links: unknown[] }).links
    : [];
  for (const entry of links) {
    const result = sharedLinkResult(entry, path);
    if (typeof result.link === "string") return { result, tokens: hidden };
  }
  return { result: { error: "Dropbox already has a shared link for that path, but did not return it." }, tokens: hidden };
}

function sharedLinkAlreadyExists(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const summary = textField(body, "error_summary");
  if (summary.startsWith("shared_link_already_exists")) return true;
  const error = (body as { error?: unknown }).error;
  return !!error && typeof error === "object" && (error as { ".tag"?: unknown })[".tag"] === "shared_link_already_exists";
}

function sharedLinkErrorMetadata(body: unknown): unknown {
  if (!body || typeof body !== "object") return null;
  const error = (body as { error?: unknown }).error;
  if (!error || typeof error !== "object") return null;
  return (error as { metadata?: unknown }).metadata ?? null;
}

function sharedLinkResult(body: unknown, fallbackPath: string): Record<string, unknown> {
  if (!body || typeof body !== "object") return { error: "Dropbox did not return a link." };
  const record = body as Record<string, unknown>;
  const link = downloadableSharedLink(httpsLink(record.url) ?? httpsLink(record.link));
  if (!link) return { error: "Dropbox did not return a link." };
  const name = typeof record.name === "string" ? record.name : "";
  const pathLower = typeof record.path_lower === "string" ? record.path_lower : "";
  const id = typeof record.id === "string" ? record.id : "";
  const result: Record<string, unknown> = {
    name,
    path: pathLower || fallbackPath,
    link,
  };
  if (pathLower) result.pathLower = pathLower;
  if (id) result.id = id;
  return result;
}

function downloadableSharedLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    url.searchParams.set("dl", "1");
    url.searchParams.delete("raw");
    return url.toString();
  } catch {
    return null;
  }
}

function errorFromBody(body: unknown, status: number, text = ""): string {
  if (status === 429) return "Dropbox is rate limiting this call.";
  if (status === 401) return "Dropbox refused the access token.";
  const summary = textField(body, "error_summary");
  if (summary) return summary.replace(/\s+/g, " ").trim().slice(0, 200);
  const plain = dropboxPlainError(text);
  if (plain) return plain;
  return `Dropbox returned ${status}.`;
}

function dropboxPlainError(text: string): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed) return "";
  const scope = trimmed.match(/required scope '([^']+)'/i);
  if (scope) {
    return `Dropbox app is missing the ${scope[1]} scope. Enable it in the App Console, then authorize again for a new refresh token.`;
  }
  if (/Error in call to API function/i.test(trimmed)) return trimmed.slice(0, 240);
  return "";
}

async function readResult(call: DropboxCall, response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) return { error: await readError(response) };
  if (call.kind === "download") return readDownload(call.path, response);
  const body = await readJson(response);
  if (call.kind === "link") {
    const link = httpsLink(body && typeof body === "object" ? (body as { link?: unknown }).link : undefined);
    const item = metadataOf(body);
    if (!link) return { error: "Dropbox did not return a link." };
    return { name: item?.name ?? "", path: item?.path || call.path, link };
  }
  if (call.kind === "rpc" && call.url.endsWith("/list_folder")) {
    return { path: listedPath(call.body), ...pageOf(body, "entries", call.pageLimit) };
  }
  if (call.kind === "rpc" && call.url.endsWith("/list_folder/continue")) {
    return pageOf(body, "entries", call.pageLimit);
  }
  if (call.kind === "rpc" && (call.url.endsWith("/search_v2") || call.url.endsWith("/continue_v2"))) {
    return pageOf(body, "matches", SEARCH_LIMIT);
  }
  const item = metadataOf(body);
  if (!item) return { error: "Dropbox returned an unexpected result." };
  return item;
}

async function readDownload(path: string, response: Response): Promise<Record<string, unknown>> {
  const header = response.headers.get("dropbox-api-result");
  let meta: Item | null = null;
  if (header) {
    try {
      meta = itemFrom(JSON.parse(header));
    } catch {
      meta = null;
    }
  }
  const limited = await readLimited(response, MAX_DOWNLOAD);
  const name = meta?.name ?? "";
  const found = meta?.path || path;
  const text = limited.truncated ? null : asText(limited.bytes);
  if (text === null) {
    return { name, path: found, bytes: limited.total, ...(limited.truncated ? { truncated: true } : { binary: true }) };
  }
  if (text.length > MAX_TEXT) return { name, path: found, text: text.slice(0, MAX_TEXT), truncated: true };
  return { name, path: found, text };
}

function listedPath(body: unknown): string {
  if (!body || typeof body !== "object") return "/";
  const path = (body as { path?: unknown }).path;
  return typeof path === "string" && path ? path : "/";
}

function listCursor(args: Record<string, unknown>): unknown {
  if (typeof args.cursor === "string" && args.cursor.trim()) return args.cursor;
  if (typeof args.list_continue === "string" && args.list_continue.trim()) return args.list_continue;
  return undefined;
}

function pageOf(body: unknown, key: "entries" | "matches", limit: number | null | undefined): Record<string, unknown> {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const raw = Array.isArray(record[key]) ? record[key] : [];
  const mapped = raw
    .map((item) => (key === "matches" ? matchItem(item) : itemFrom(item)))
    .filter((item): item is Item => item !== null);
  // Dropbox's list limit is approximate; keep the page it returned. Search still caps matches.
  const entries =
    key === "matches" ? mapped.slice(0, typeof limit === "number" ? limit : SEARCH_LIMIT) : mapped;
  const hasMore = record.has_more === true;
  const cursor = typeof record.cursor === "string" ? record.cursor : "";
  return {
    entries,
    ...(hasMore ? { hasMore: true } : {}),
    ...(hasMore && cursor ? { cursor } : {}),
  };
}

async function collectListPages(
  first: Record<string, unknown>,
  startAccess: string,
  secrets: DropboxSecrets,
  tokens: string[],
  fetchImpl: typeof fetch,
): Promise<{ result: Record<string, unknown>; tokens: string[] }> {
  const entries = Array.isArray(first.entries) ? [...(first.entries as Item[])] : [];
  let cursor = typeof first.cursor === "string" ? first.cursor : "";
  let hasMore = first.hasMore === true;
  let access = startAccess;
  let hidden = tokens;

  while (hasMore && cursor) {
    const preview = JSON.stringify({ ...first, entries, hasMore: true, cursor });
    if (preview.length > MAX_RESULT) break;

    const call: RpcCall = {
      kind: "rpc",
      url: `${RPC}/2/files/list_folder/continue`,
      body: { cursor },
      pageLimit: null,
    };
    let response = await send(call, access, fetchImpl);
    if (response.status === 401) {
      await response.body?.cancel();
      tokenCache.delete(secrets.refreshToken);
      pathRoots.delete(access);
      const again = await accessToken(secrets, fetchImpl, true);
      if ("error" in again) {
        return {
          result: listPageResult(first, entries, true, cursor, again.error),
          tokens: hidden,
        };
      }
      access = again.accessToken;
      hidden = [...hidden, access];
      response = await send(call, access, fetchImpl);
      if (response.status === 401) {
        tokenCache.delete(secrets.refreshToken);
        pathRoots.delete(access);
      }
    }
    const page = await readResult(call, response);
    if (typeof page.error === "string") {
      return { result: listPageResult(first, entries, true, cursor, page.error), tokens: hidden };
    }
    if (Array.isArray(page.entries)) entries.push(...(page.entries as Item[]));
    hasMore = page.hasMore === true;
    cursor = typeof page.cursor === "string" ? page.cursor : "";
  }

  return { result: listPageResult(first, entries, hasMore, cursor), tokens: hidden };
}

function listPageResult(
  first: Record<string, unknown>,
  entries: Item[],
  hasMore: boolean,
  cursor: string,
  error?: string,
): Record<string, unknown> {
  const result: Record<string, unknown> = { entries };
  if (typeof first.path === "string") result.path = first.path;
  if (hasMore) {
    result.hasMore = true;
    if (cursor) result.cursor = cursor;
  }
  if (error) result.error = error;
  return result;
}

function readListLimit(value: unknown): number | null | { error: string } {
  if (value === undefined || value === null || value === "") return LIST_LIMIT;
  let raw = value;
  if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) raw = Number(raw.trim());
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    return { error: "Pass a whole number for limit, or -1 for no limit." };
  }
  if (raw === -1) return null;
  if (raw < 1) return { error: "Pass a positive limit, or -1 for no limit." };
  return Math.min(raw, LIST_PAGE_MAX);
}

function readUploadEncoding(value: unknown): "text" | "base64" | { error: string } {
  if (value === undefined || value === null || value === "") return "text";
  if (typeof value !== "string") return { error: 'Pass encoding "text" or "base64".' };
  const encoding = value.trim().toLowerCase();
  if (encoding === "text" || encoding === "base64") return encoding;
  return { error: 'Pass encoding "text" or "base64".' };
}

function decodeBase64Contents(value: string): { bytes: Uint8Array } | { error: string } {
  let raw = value.trim();
  const dataUrl = /^data:[^;,\s]+;base64,(.+)$/s.exec(raw);
  if (dataUrl) raw = dataUrl[1] ?? "";
  raw = raw.replace(/\s+/g, "");
  if (!raw) return { error: "Pass base64 contents." };
  if (raw.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 8) return { error: "The file is too large." };
  try {
    const binary = atob(raw);
    if (binary.length > MAX_UPLOAD_BYTES) return { error: "The file is too large." };
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { bytes };
  } catch {
    return { error: "Pass valid base64 contents." };
  }
}

function metadataOf(body: unknown): Item | null {
  if (!body || typeof body !== "object") return null;
  const metadata = (body as { metadata?: unknown }).metadata;
  return itemFrom(metadata ?? body);
}

function matchItem(value: unknown): Item | null {
  if (!value || typeof value !== "object") return null;
  const metadata = (value as { metadata?: unknown }).metadata;
  if (metadata && typeof metadata === "object" && "metadata" in metadata) {
    return itemFrom((metadata as { metadata?: unknown }).metadata);
  }
  return itemFrom(metadata ?? value);
}

function itemFrom(value: unknown): Item | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const tag = typeof record[".tag"] === "string" ? record[".tag"] : "";
  const name = typeof record.name === "string" ? record.name : "";
  const pathLower = typeof record.path_lower === "string" ? record.path_lower : "";
  const path = typeof record.path_display === "string" ? record.path_display : pathLower;
  const id = typeof record.id === "string" ? record.id : "";
  if (!tag && !name && !path && !id) return null;
  const item: Item = { tag, name, path };
  if (pathLower) item.pathLower = pathLower;
  if (id) item.id = id;
  if (typeof record.size === "number" && Number.isFinite(record.size)) item.size = record.size;
  return item;
}

function readPath(value: unknown, allowEmpty: boolean): string | { error: string } {
  if (value === undefined || value === null) return allowEmpty ? "" : { error: "Pass a path that starts with /." };
  if (typeof value !== "string") return { error: "Pass a path that starts with /." };
  const path = value.trim();
  if (!path) return allowEmpty ? "" : { error: "Pass a path that starts with /." };
  if (path.startsWith("id:") && path.length > 3 && path.length <= MAX_PATH && !/[\u0000-\u001f]/.test(path)) return path;
  if (path.length > MAX_PATH || !path.startsWith("/") || path.endsWith("/") || /[\u0000-\u001f\\]/.test(path)) {
    return { error: "Pass a path that starts with /." };
  }
  if (path.split("/").includes("..")) return { error: "Pass a path that starts with /." };
  return path;
}

function readCursor(value: unknown): string | { error: string } {
  return readBounded(value, "the cursor", MAX_CURSOR, true);
}

function readBounded(value: unknown, label: string, max: number, trim: boolean): string | { error: string } {
  if (typeof value !== "string") return { error: `Pass ${label}.` };
  const text = trim ? value.trim() : value;
  if (!text) return { error: `Pass ${label}.` };
  if (text.length > max) return { error: `${label} is too long.` };
  return text;
}

export function dropboxArg(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

async function readBody(response: Response): Promise<{ json: unknown; text: string }> {
  const text = await response.text();
  if (!text) return { json: null, text: "" };
  try {
    return { json: JSON.parse(text) as unknown, text };
  } catch {
    return { json: null, text };
  }
}

async function readJson(response: Response): Promise<unknown> {
  return (await readBody(response)).json;
}

async function readError(response: Response): Promise<string> {
  if (response.status === 429) return "Dropbox is rate limiting this call.";
  if (response.status === 401) return "Dropbox refused the access token.";
  const { json, text } = await readBody(response);
  return errorFromBody(json, response.status, text);
}

function tokenFailure(body: unknown): string {
  const error = textField(body, "error");
  if (error === "invalid_grant") return "Dropbox did not accept the refresh token.";
  if (error === "invalid_client") return "Dropbox did not accept the app key or secret.";
  return "Dropbox did not refresh the token.";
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

function httpsLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

async function readLimited(response: Response, max: number): Promise<{ bytes: Uint8Array; total: number; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), total: 0, truncated: false };
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (total + value.byteLength > max) {
      chunks.push(value.subarray(0, max - total));
      total = max;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, total, truncated };
}

function asText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function failureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "Dropbox redirected the request.") return message;
  if (/timeout|timed out|aborted/i.test(message)) return "The request timed out.";
  return "The request failed.";
}

function seal(body: Record<string, unknown>, hidden: readonly string[]): string {
  let json = JSON.stringify(fit(body));
  for (const secret of hidden) {
    if (secret.length >= 8) json = json.split(secret).join("…");
  }
  return json;
}

function fit(body: Record<string, unknown>): Record<string, unknown> {
  let json = JSON.stringify(body);
  const entries = body.entries;
  if (Array.isArray(entries)) {
    while (json.length > MAX_RESULT && entries.length > 0) {
      entries.pop();
      body.truncated = true;
      json = JSON.stringify(body);
    }
  }
  if (json.length > MAX_RESULT && typeof body.text === "string") {
    body.text = body.text.slice(0, MAX_TEXT);
    body.truncated = true;
    json = JSON.stringify(body);
  }
  if (json.length > MAX_RESULT) return { error: "The result is too large.", truncated: true };
  return body;
}
