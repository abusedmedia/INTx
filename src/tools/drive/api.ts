import { DRIVE_FILE_SCOPE, DRIVE_SCOPE, scopeHas, type GoogleAccessMode, type PickerRecord } from "../google-access.ts";
import { drivePickerError } from "../picker-gate.ts";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DRIVE_ORIGIN = "https://www.googleapis.com";
const FOLDER = "application/vnd.google-apps.folder";
const SHORTCUT = "application/vnd.google-apps.shortcut";
const MAX_RESULT = 12_000;
const MAX_JSON = 256_000;
const MAX_ID = 256;
const MAX_NAME = 255;
const MAX_QUERY = 200;
const MAX_PAGE = 2_048;
const MAX_RESOURCE_KEY = 256;
const MAX_UPLOAD = 100_000;
const MAX_DOWNLOAD = 100_000;
const MAX_TEXT = 10_000;
const LIST_LIMIT = 50;
const SEARCH_LIMIT = 20;
const RESOURCE_KEYS_HEADER = "X-Goog-Drive-Resource-Keys";

const EXPORT_MIME: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
  "application/vnd.google-apps.drawing": "image/png",
  "application/vnd.google-apps.script": "application/vnd.google-apps.script+json",
};

const RATE_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded"]);

export const DRIVE_OPERATIONS = [
  "list",
  "get",
  "search",
  "create_folder",
  "upload",
  "download",
  "update",
  "delete",
] as const;

const OPERATIONS = new Set<string>(DRIVE_OPERATIONS);

export type DriveSecrets = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

type ListCall = {
  kind: "list";
  folderId: string;
  pageToken: string;
  query: string;
  resourceKey: string;
  pickerIds?: string[];
};
type GetCall = { kind: "get"; fileId: string; resourceKey: string };
type DownloadCall = { kind: "download"; fileId: string; resourceKey: string };
type CreateCall = { kind: "create"; metadata: Record<string, unknown>; resourceKey: string };
type UploadCall = {
  kind: "upload";
  fileId: string;
  folderId: string;
  metadata: Record<string, unknown>;
  contents: string;
  resourceKey: string;
};
type PatchCall = { kind: "patch"; fileId: string; folderId: string; name: string; resourceKey: string };
type TrashCall = { kind: "trash"; fileId: string; resourceKey: string };
type DriveCall = ListCall | GetCall | DownloadCall | CreateCall | UploadCall | PatchCall | TrashCall;

type Item = {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  modifiedTime?: string;
  resourceKey?: string;
};

type ResourcePair = { id: string; key: string };

type Outcome = { done: Record<string, unknown> } | { unauthorized: true } | { error: string };
type ParentChange =
  | { unauthorized: true }
  | { error: string }
  | { unchanged: boolean; params: Record<string, string>; item: Item };

type CachedToken = { accessToken: string; expiresAt: number };

const tokenCache = new Map<string, CachedToken>();

export function clearDriveTokens(): void {
  tokenCache.clear();
}

export { DRIVE_SCOPE, DRIVE_FILE_SCOPE };

const WRITE_OPERATIONS = new Set<string>(["create_folder", "upload", "update", "delete"]);

export function operationsForWrite(write: boolean): readonly string[] {
  return write ? DRIVE_OPERATIONS : DRIVE_OPERATIONS.filter((operation) => !WRITE_OPERATIONS.has(operation));
}

export function driveWriteEnabled(values: { write?: unknown } | undefined): boolean {
  return values?.write !== "off";
}

export function driveScopes(mode: GoogleAccessMode = "full"): string {
  return mode === "picker" ? DRIVE_FILE_SCOPE : DRIVE_SCOPE;
}

export function driveGrantCovers(scope: string, mode: GoogleAccessMode = "full"): boolean {
  if (mode === "picker") return scopeHas(scope, DRIVE_FILE_SCOPE) && !scopeHas(scope, DRIVE_SCOPE);
  return scopeHas(scope, DRIVE_SCOPE);
}

export type DriveRunOptions = {
  write?: boolean;
  picker?: {
    items: PickerRecord[];
    remember: (item: PickerRecord) => Promise<void>;
  };
};

export async function runDrive(
  args: Record<string, unknown>,
  secrets: DriveSecrets,
  fetchImpl: typeof fetch = fetch,
  options?: DriveRunOptions,
): Promise<string> {
  const hidden = [secrets.clientId, secrets.clientSecret, secrets.refreshToken].filter((value) => value.length >= 8);
  const built = buildCall(args);
  if ("error" in built) return seal({ error: built.error }, hidden);
  const writes = options?.write !== false;
  if (!writes && driveCallWrites(built.call)) return seal({ error: "Turn on Write in Settings to change a file." }, hidden);
  if (options?.picker) {
    if (built.call.kind === "list") {
      built.call.pickerIds = options.picker.items.map((item) => item.id);
      built.call.folderId = "";
    } else {
      const blocked = drivePickerError(built.call, options.picker.items, writes);
      if (blocked) return seal({ error: blocked }, hidden);
    }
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
      const created = options?.picker ? createdPickerItem(built.call, outcome.done) : null;
      if (created && options?.picker) {
        try {
          await options.picker.remember(created);
        } catch (error) {
          const message = error instanceof Error && error.message ? error.message : "The file was created but was not added to the chosen files.";
          return seal({ error: message, id: created.id }, tokens);
        }
      }
      return seal(outcome.done, tokens);
    }
    return seal({ error: "Google refused the access token." }, tokens);
  } catch (error) {
    return seal({ error: failureMessage(error) }, tokens);
  }
}

function buildCall(args: Record<string, unknown>): { call: DriveCall } | { error: string } {
  const operation = typeof args.operation === "string" ? args.operation.trim() : "";
  if (!OPERATIONS.has(operation)) return { error: "Pass an operation." };
  const resourceKey = optionalResourceKey(args.resourceKey);
  if (typeof resourceKey !== "string" && resourceKey !== undefined) return resourceKey;
  if (operation === "list" || operation === "search") {
    const folderId = optionalId(args.folderId, "a folder id");
    if (typeof folderId !== "string" && folderId !== undefined) return folderId;
    const pageToken = optionalToken(args.pageToken);
    if (typeof pageToken !== "string" && pageToken !== undefined) return pageToken;
    if (operation === "list") {
      return {
        call: {
          kind: "list",
          folderId: folderId ?? "",
          pageToken: pageToken ?? "",
          query: "",
          resourceKey: resourceKey ?? "",
        },
      };
    }
    const query = readQuery(args.query);
    if (typeof query !== "string") return query;
    return {
      call: {
        kind: "list",
        folderId: folderId ?? "",
        pageToken: pageToken ?? "",
        query,
        resourceKey: resourceKey ?? "",
      },
    };
  }
  if (operation === "create_folder" || operation === "upload") {
    const name = readName(args.name);
    if (typeof name !== "string") return name;
    const folderId = optionalId(args.folderId, "a folder id");
    if (typeof folderId !== "string" && folderId !== undefined) return folderId;
    if (operation === "create_folder") {
      return {
        call: {
          kind: "create",
          resourceKey: resourceKey ?? "",
          metadata: {
            name,
            mimeType: FOLDER,
            ...(folderId ? { parents: [folderId] } : {}),
          },
        },
      };
    }
    if (typeof args.contents !== "string") return { error: "Pass the text to upload." };
    if (args.contents.length > MAX_UPLOAD) return { error: "The text is too long." };
    return {
      call: {
        kind: "upload",
        fileId: "",
        folderId: folderId ?? "",
        metadata: { name },
        contents: args.contents,
        resourceKey: resourceKey ?? "",
      },
    };
  }
  const fileId = readId(args.fileId, "a file id");
  if (typeof fileId !== "string") return fileId;
  if (operation === "get") return { call: { kind: "get", fileId, resourceKey: resourceKey ?? "" } };
  if (operation === "download") return { call: { kind: "download", fileId, resourceKey: resourceKey ?? "" } };
  if (operation === "delete") return { call: { kind: "trash", fileId, resourceKey: resourceKey ?? "" } };
  const name = optionalName(args.name);
  if (typeof name !== "string" && name !== undefined) return name;
  const folderId = optionalId(args.folderId, "a folder id");
  if (typeof folderId !== "string" && folderId !== undefined) return folderId;
  const contents = optionalContents(args);
  if (typeof contents !== "string" && contents !== undefined) return contents;
  if (!name && !folderId && contents === undefined) return { error: "Pass a name, a folder, or text." };
  if (contents !== undefined) {
    return {
      call: {
        kind: "upload",
        fileId,
        folderId: folderId ?? "",
        metadata: name ? { name } : {},
        contents,
        resourceKey: resourceKey ?? "",
      },
    };
  }
  return {
    call: { kind: "patch", fileId, folderId: folderId ?? "", name: name ?? "", resourceKey: resourceKey ?? "" },
  };
}

async function perform(call: DriveCall, accessToken: string, fetchImpl: typeof fetch): Promise<Outcome> {
  if (call.kind === "list") return performList(call, accessToken, fetchImpl);
  if (call.kind === "get") return performGet(call, accessToken, fetchImpl);
  if (call.kind === "download") return performDownload(call, accessToken, fetchImpl);
  if (call.kind === "create") return performCreate(call, accessToken, fetchImpl);
  if (call.kind === "upload") return performUpload(call, accessToken, fetchImpl);
  if (call.kind === "patch") return performPatch(call, accessToken, fetchImpl);
  return performTrash(call, accessToken, fetchImpl);
}

async function performList(call: ListCall, accessToken: string, fetchImpl: typeof fetch): Promise<Outcome> {
  const picked = call.pickerIds ?? [];
  const q = picked.length ? pickerIdQuery(picked, call.query) : call.query ? searchQuery(call.query, call.folderId) : parentQuery(call.folderId);
  const sent = await sendJson(
    "GET",
    filesUrl("/files", {
      q,
      pageSize: String(picked.length ? Math.min(64, Math.max(picked.length, 1)) : call.query ? SEARCH_LIMIT : LIST_LIMIT),
      pageToken: call.pageToken || undefined,
      fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,resourceKey)",
      includeItemsFromAllDrives: "true",
    }),
    accessToken,
    fetchImpl,
    undefined,
    10_000,
    folderPairs(call.folderId, call.resourceKey),
  );
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  return { done: listed(call.query, call.folderId, await readJson(sent.response), picked.length > 0) };
}

async function performGet(call: GetCall, accessToken: string, fetchImpl: typeof fetch): Promise<Outcome> {
  const sent = await sendJson(
    "GET",
    filesUrl(`/files/${encodeURIComponent(call.fileId)}`, {
      fields: "id,name,mimeType,size,modifiedTime,parents,resourceKey,shortcutDetails(targetId,targetResourceKey)",
    }),
    accessToken,
    fetchImpl,
    undefined,
    10_000,
    filePairs(call.fileId, call.resourceKey),
  );
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const body = await readJson(sent.response);
  const item = fileFrom(body);
  if (!item) return { error: "Google returned an unexpected result." };
  const parents = parentsOf(body);
  const targetId = targetIdOf(body);
  const targetResourceKey = targetResourceKeyOf(body);
  return {
    done: {
      ...shown(item),
      ...(parents.length ? { parents } : {}),
      ...(targetId ? { targetId } : {}),
      ...(targetResourceKey ? { targetResourceKey } : {}),
    },
  };
}

async function performDownload(call: DownloadCall, accessToken: string, fetchImpl: typeof fetch): Promise<Outcome> {
  const pairs = filePairs(call.fileId, call.resourceKey);
  const sent = await sendJson(
    "GET",
    filesUrl(`/files/${encodeURIComponent(call.fileId)}`, {
      fields: "id,name,mimeType,resourceKey,shortcutDetails(targetId,targetResourceKey)",
    }),
    accessToken,
    fetchImpl,
    undefined,
    10_000,
    pairs,
  );
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const body = await readJson(sent.response);
  const item = fileFrom(body);
  if (!item) return { error: "Google returned an unexpected result." };
  if (item.mimeType === FOLDER) return { error: "This is a folder." };
  if (item.mimeType === SHORTCUT) {
    const targetId = targetIdOf(body);
    const targetResourceKey = targetResourceKeyOf(body);
    return {
      done: {
        error: "This is a shortcut.",
        ...(targetId ? { targetId } : {}),
        ...(targetResourceKey ? { targetResourceKey } : {}),
      },
    };
  }
  const exportMime = EXPORT_MIME[item.mimeType];
  if (item.mimeType.startsWith("application/vnd.google-apps.")) {
    if (!exportMime) return { error: "Google cannot export this file." };
    const media = await fetchMedia(fetchImpl, exportUrl(call.fileId, exportMime), accessToken, pairs);
    if (media.status === 401) {
      await media.body?.cancel();
      return { unauthorized: true };
    }
    if (!media.ok) return { error: await readError(media) };
    return { done: exported(await readDownload(item, media), exportMime) };
  }
  const media = await fetchMedia(
    fetchImpl,
    filesUrl(`/files/${encodeURIComponent(call.fileId)}`, { alt: "media" }),
    accessToken,
    pairs,
  );
  if (media.status === 401) {
    await media.body?.cancel();
    return { unauthorized: true };
  }
  if (!media.ok) return { error: await readError(media) };
  return { done: await readDownload(item, media) };
}

async function performCreate(call: CreateCall, accessToken: string, fetchImpl: typeof fetch): Promise<Outcome> {
  const parents = Array.isArray(call.metadata.parents) ? call.metadata.parents : [];
  const folderId = typeof parents[0] === "string" ? parents[0] : "";
  const sent = await sendJson(
    "POST",
    filesUrl("/files", { fields: "id,name,mimeType,resourceKey" }),
    accessToken,
    fetchImpl,
    call.metadata,
    10_000,
    folderPairs(folderId, call.resourceKey),
  );
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const item = fileFrom(await readJson(sent.response));
  if (!item) return { error: "Google returned an unexpected result." };
  return { done: shown(item) };
}

async function performUpload(call: UploadCall, accessToken: string, fetchImpl: typeof fetch): Promise<Outcome> {
  const metadata = { ...call.metadata };
  const params: Record<string, string | undefined> = { fields: "id,name,mimeType,resourceKey" };
  const pairs = call.fileId
    ? filePairs(call.fileId, call.resourceKey)
    : folderPairs(call.folderId, call.resourceKey);
  if (call.fileId) {
    if (call.folderId) {
      const moved = await parentChange(call.fileId, call.folderId, accessToken, fetchImpl, call.resourceKey);
      if ("unauthorized" in moved || "error" in moved) return moved;
      if (!moved.unchanged) Object.assign(params, moved.params);
    }
  } else {
    metadata.mimeType = "text/plain";
    if (call.folderId) metadata.parents = [call.folderId];
  }
  const packed = multipart(metadata, call.contents);
  const headers = new Headers({
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": packed.contentType,
  });
  applyResourceKeys(headers, pairs);
  const response = await driveFetch(fetchImpl, uploadUrl(call.fileId, params), {
    method: call.fileId ? "PATCH" : "POST",
    headers,
    body: packed.body,
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 401) {
    await response.body?.cancel();
    return { unauthorized: true };
  }
  if (!response.ok) return { error: await readError(response) };
  const item = fileFrom(await readJson(response));
  if (!item) return { error: "Google returned an unexpected result." };
  return { done: shown(item) };
}

async function performPatch(call: PatchCall, accessToken: string, fetchImpl: typeof fetch): Promise<Outcome> {
  const params: Record<string, string | undefined> = { fields: "id,name,mimeType,resourceKey" };
  const pairs = filePairs(call.fileId, call.resourceKey);
  if (call.folderId) {
    const moved = await parentChange(call.fileId, call.folderId, accessToken, fetchImpl, call.resourceKey);
    if ("unauthorized" in moved || "error" in moved) return moved;
    if (moved.unchanged && !call.name) return { done: shown(moved.item) };
    if (!moved.unchanged) Object.assign(params, moved.params);
  }
  const sent = await sendJson(
    "PATCH",
    filesUrl(`/files/${encodeURIComponent(call.fileId)}`, params),
    accessToken,
    fetchImpl,
    call.name ? { name: call.name } : {},
    10_000,
    pairs,
  );
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const item = fileFrom(await readJson(sent.response));
  if (!item) return { error: "Google returned an unexpected result." };
  return { done: shown(item) };
}

async function performTrash(call: TrashCall, accessToken: string, fetchImpl: typeof fetch): Promise<Outcome> {
  const sent = await sendJson(
    "PATCH",
    filesUrl(`/files/${encodeURIComponent(call.fileId)}`, { fields: "id,trashed" }),
    accessToken,
    fetchImpl,
    { trashed: true },
    10_000,
    filePairs(call.fileId, call.resourceKey),
  );
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const body = await readJson(sent.response);
  const id = body && typeof body === "object" && typeof (body as { id?: unknown }).id === "string" ? (body as { id: string }).id : "";
  if (!id) return { error: "Google returned an unexpected result." };
  return { done: { id, trashed: true } };
}

async function parentChange(
  fileId: string,
  folderId: string,
  accessToken: string,
  fetchImpl: typeof fetch,
  resourceKey: string,
): Promise<ParentChange> {
  const sent = await sendJson(
    "GET",
    filesUrl(`/files/${encodeURIComponent(fileId)}`, {
      fields: "id,name,mimeType,size,modifiedTime,parents,resourceKey",
    }),
    accessToken,
    fetchImpl,
    undefined,
    10_000,
    filePairs(fileId, resourceKey),
  );
  if ("unauthorized" in sent) return sent;
  if (!sent.response.ok) return { error: await readError(sent.response) };
  const body = await readJson(sent.response);
  const item = fileFrom(body);
  if (!item) return { error: "Google returned an unexpected result." };
  const parents = parentsOf(body);
  if (parents.includes(folderId)) return { unchanged: true, params: {}, item };
  const remove = parents.filter((parent) => parent !== folderId);
  return {
    unchanged: false,
    item,
    params: {
      addParents: folderId,
      ...(remove.length ? { removeParents: remove.join(",") } : {}),
    },
  };
}

async function accessToken(
  secrets: DriveSecrets,
  fetchImpl: typeof fetch,
  force: boolean,
): Promise<{ accessToken: string } | { error: string }> {
  const cached = force ? undefined : tokenCache.get(secrets.refreshToken);
  if (cached && cached.expiresAt > Date.now()) return { accessToken: cached.accessToken };
  const response = await driveFetch(fetchImpl, TOKEN_URL, {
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
  method: "GET" | "POST" | "PATCH",
  url: string,
  accessToken: string,
  fetchImpl: typeof fetch,
  body: unknown,
  timeout: number,
  pairs: ResourcePair[] = [],
): Promise<{ response: Response } | { unauthorized: true }> {
  const headers = new Headers({ Authorization: `Bearer ${accessToken}` });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  applyResourceKeys(headers, pairs);
  const response = await driveFetch(fetchImpl, url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (response.status === 401) {
    await response.body?.cancel();
    return { unauthorized: true };
  }
  return { response };
}

async function fetchMedia(
  fetchImpl: typeof fetch,
  url: string,
  accessToken: string,
  pairs: ResourcePair[] = [],
): Promise<Response> {
  const headers = new Headers({ Authorization: `Bearer ${accessToken}` });
  applyResourceKeys(headers, pairs);
  const first = await fetchImpl(url, {
    method: "GET",
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  });
  if (!isRedirect(first)) return first;
  const location = signedDownloadUrl(first.headers.get("Location") ?? "", url);
  await first.body?.cancel();
  if (!location) throw new Error("Google redirected the request.");
  const second = await fetchImpl(location, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  });
  if (isRedirect(second)) {
    await second.body?.cancel();
    throw new Error("Google redirected the request.");
  }
  return second;
}

async function driveFetch(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const response = await fetchImpl(url, { ...init, redirect: "manual" });
  if (isRedirect(response)) {
    await response.body?.cancel();
    throw new Error("Google redirected the request.");
  }
  return response;
}

function filesUrl(path: string, query: Record<string, string | undefined>): string {
  const url = new URL(`/drive/v3${path}`, DRIVE_ORIGIN);
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  url.searchParams.set("supportsAllDrives", "true");
  return url.toString();
}

function uploadUrl(fileId: string, query: Record<string, string | undefined>): string {
  const path = fileId ? `/upload/drive/v3/files/${encodeURIComponent(fileId)}` : "/upload/drive/v3/files";
  const url = new URL(path, DRIVE_ORIGIN);
  url.searchParams.set("uploadType", "multipart");
  url.searchParams.set("supportsAllDrives", "true");
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

function exportUrl(fileId: string, mimeType: string): string {
  const url = new URL(`/drive/v3/files/${encodeURIComponent(fileId)}/export`, DRIVE_ORIGIN);
  url.searchParams.set("mimeType", mimeType);
  return url.toString();
}

function pickerIdQuery(ids: string[], text: string): string {
  const listedIds = ids.map((id) => `id = '${escapeQuery(id)}'`).join(" or ");
  const base = `(${listedIds}) and trashed = false`;
  if (!text) return base;
  const escaped = escapeQuery(text);
  return `${base} and (name contains '${escaped}' or fullText contains '${escaped}')`;
}

function parentQuery(folderId: string): string {
  return `'${escapeQuery(folderId || "root")}' in parents and trashed = false`;
}

function searchQuery(text: string, folderId: string): string {
  const escaped = escapeQuery(text);
  const match = `trashed = false and (name contains '${escaped}' or fullText contains '${escaped}')`;
  if (!folderId) return match;
  return `${match} and '${escapeQuery(folderId)}' in parents`;
}

function escapeQuery(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function listed(query: string, folderId: string, body: unknown, picker = false): Record<string, unknown> {
  const page = pageOf(body, picker ? 64 : query ? SEARCH_LIMIT : LIST_LIMIT);
  if (picker || (query && !folderId)) return page;
  return { folderId: folderId || "root", ...page };
}

function driveCallWrites(call: DriveCall): boolean {
  return call.kind === "create" || call.kind === "upload" || call.kind === "patch" || call.kind === "trash";
}

function createdPickerItem(call: DriveCall, done: Record<string, unknown>): PickerRecord | null {
  const created = call.kind === "create" || (call.kind === "upload" && !call.fileId);
  if (!created) return null;
  const id = typeof done.id === "string" ? done.id : "";
  if (!id) return null;
  const mimeType = typeof done.mimeType === "string" ? done.mimeType : "";
  const name = typeof done.name === "string" ? done.name : "";
  return { id, name, mimeType, kind: mimeType === FOLDER ? "folder" : "file" };
}

function pageOf(body: unknown, limit: number): Record<string, unknown> {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const raw = Array.isArray(record.files) ? record.files : [];
  const files = raw
    .map((item) => fileFrom(item))
    .filter((item): item is Item => item !== null)
    .slice(0, limit);
  const pageToken = typeof record.nextPageToken === "string" ? record.nextPageToken : "";
  return {
    files,
    ...(pageToken ? { hasMore: true, pageToken } : {}),
  };
}

function fileFrom(value: unknown): Item | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id : "";
  if (!id) return null;
  const item: Item = {
    id,
    name: typeof record.name === "string" ? record.name : "",
    mimeType: typeof record.mimeType === "string" ? record.mimeType : "",
  };
  const size = typeof record.size === "string" ? Number(record.size) : typeof record.size === "number" ? record.size : NaN;
  if (Number.isSafeInteger(size) && size >= 0) item.size = size;
  if (typeof record.modifiedTime === "string" && record.modifiedTime) item.modifiedTime = record.modifiedTime;
  if (typeof record.resourceKey === "string" && record.resourceKey) item.resourceKey = record.resourceKey;
  return item;
}

function shown(item: Item): Record<string, unknown> {
  return {
    id: item.id,
    name: item.name,
    mimeType: item.mimeType,
    ...(item.size !== undefined ? { size: item.size } : {}),
    ...(item.modifiedTime ? { modifiedTime: item.modifiedTime } : {}),
    ...(item.resourceKey ? { resourceKey: item.resourceKey } : {}),
  };
}

function parentsOf(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const parents = (value as { parents?: unknown }).parents;
  if (!Array.isArray(parents)) return [];
  return parents.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, 20);
}

function targetIdOf(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const details = (value as { shortcutDetails?: unknown }).shortcutDetails;
  if (!details || typeof details !== "object") return "";
  const id = (details as { targetId?: unknown }).targetId;
  return typeof id === "string" ? id : "";
}

function targetResourceKeyOf(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const details = (value as { shortcutDetails?: unknown }).shortcutDetails;
  if (!details || typeof details !== "object") return "";
  const key = (details as { targetResourceKey?: unknown }).targetResourceKey;
  return typeof key === "string" ? key : "";
}

function filePairs(fileId: string, resourceKey: string): ResourcePair[] {
  if (!fileId || !resourceKey) return [];
  return [{ id: fileId, key: resourceKey }];
}

function folderPairs(folderId: string, resourceKey: string): ResourcePair[] {
  if (!folderId || folderId === "root" || !resourceKey) return [];
  return [{ id: folderId, key: resourceKey }];
}

function applyResourceKeys(headers: Headers, pairs: ResourcePair[]): void {
  const value = pairs
    .filter((pair) => pair.id && pair.key)
    .map((pair) => `${pair.id}/${pair.key}`)
    .join(",");
  if (value) headers.set(RESOURCE_KEYS_HEADER, value);
}

function exported(result: Record<string, unknown>, exportMime: string): Record<string, unknown> {
  const { id, name, mimeType, ...rest } = result;
  return { id, name, mimeType, exportMime, ...rest };
}

async function readDownload(item: Item, response: Response): Promise<Record<string, unknown>> {
  const limited = await readLimited(response, MAX_DOWNLOAD);
  const base = { id: item.id, name: item.name, mimeType: item.mimeType };
  const text = limited.truncated ? null : asText(limited.bytes);
  if (text === null) {
    return { ...base, bytes: limited.total, ...(limited.truncated ? { truncated: true } : { binary: true }) };
  }
  if (text.length > MAX_TEXT) return { ...base, text: text.slice(0, MAX_TEXT), truncated: true };
  return { ...base, text };
}

function multipart(metadata: Record<string, unknown>, contents: string): { body: string; contentType: string } {
  let boundary = `intx${crypto.randomUUID().replaceAll("-", "")}`;
  const meta = JSON.stringify(metadata);
  while (contents.includes(boundary) || meta.includes(boundary)) {
    boundary += crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  }
  const body = [
    `--${boundary}\r\n`,
    "Content-Type: application/json; charset=UTF-8\r\n\r\n",
    meta,
    `\r\n--${boundary}\r\n`,
    "Content-Type: text/plain; charset=UTF-8\r\n\r\n",
    contents,
    `\r\n--${boundary}--`,
  ].join("");
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}

function readId(value: unknown, label: string): string | { error: string } {
  if (typeof value !== "string") return { error: `Pass ${label}.` };
  const id = value.trim();
  if (!id || id.length > MAX_ID || !/^[A-Za-z0-9_-]+$/.test(id)) return { error: `Pass ${label}.` };
  return id;
}

function optionalId(value: unknown, label: string): string | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  return readId(value, label);
}

function optionalResourceKey(value: unknown): string | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return { error: "Pass the resource key." };
  const key = value.trim();
  if (!key) return undefined;
  if (key.length > MAX_RESOURCE_KEY || /[\u0000-\u001f/]/.test(key)) return { error: "Pass the resource key." };
  return key;
}

function readName(value: unknown): string | { error: string } {
  if (typeof value !== "string") return { error: "Pass a name." };
  const name = value.trim();
  if (!name || /[\u0000-\u001f]/.test(name)) return { error: "Pass a name." };
  if (name.length > MAX_NAME) return { error: "The name is too long." };
  return name;
}

function optionalName(value: unknown): string | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  return readName(value);
}

function optionalContents(args: Record<string, unknown>): string | undefined | { error: string } {
  if (args.contents === undefined) return undefined;
  if (typeof args.contents !== "string") return { error: "Pass the text to upload." };
  if (args.contents.length > MAX_UPLOAD) return { error: "The text is too long." };
  return args.contents;
}

function readQuery(value: unknown): string | { error: string } {
  if (typeof value !== "string") return { error: "Pass the search text." };
  const text = value.trim();
  if (!text || /[\u0000-\u001f]/.test(text)) return { error: "Pass the search text." };
  if (text.length > MAX_QUERY) return { error: "The search text is too long." };
  return text;
}

function optionalToken(value: unknown): string | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return { error: "Pass the page token." };
  const token = value.trim();
  if (!token) return undefined;
  if (/[\u0000-\u001f]/.test(token)) return { error: "Pass the page token." };
  if (token.length > MAX_PAGE) return { error: "The page token is too long." };
  return token;
}

function isRedirect(response: Response): boolean {
  return response.type === "opaqueredirect" || response.status === 0 || (response.status >= 300 && response.status < 400);
}

function signedDownloadUrl(location: string, from: string): string | null {
  if (!location) return null;
  let url: URL;
  try {
    url = new URL(location, from);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host === "www.googleapis.com" || host === "googleusercontent.com" || host.endsWith(".googleusercontent.com")) {
    return url.toString();
  }
  return null;
}

async function readJson(response: Response): Promise<unknown> {
  const limited = await readLimited(response, MAX_JSON);
  if (limited.truncated || limited.total === 0) return null;
  const text = new TextDecoder().decode(limited.bytes);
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
    return "Google did not find that file. When list returned a resourceKey, pass it on get or download.";
  }
  const limited = await readLimited(response, 2_000);
  const text = new TextDecoder().decode(limited.bytes);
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

async function readLimited(response: Response, max: number): Promise<{ bytes: Uint8Array; total: number; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) {
    const buffered = new Uint8Array(await response.arrayBuffer());
    if (buffered.byteLength > max) return { bytes: buffered.subarray(0, max), total: max, truncated: true };
    return { bytes: buffered, total: buffered.byteLength, truncated: false };
  }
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
  if (message === "Google redirected the request.") return message;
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
  const files = body.files;
  if (Array.isArray(files)) {
    while (json.length > MAX_RESULT && files.length > 0) {
      files.pop();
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
