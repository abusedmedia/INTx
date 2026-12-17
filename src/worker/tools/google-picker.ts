import type { PickerView } from "../../tools/connection.ts";
import { googleAccessMode, pickerKind, scopeHasFullDrive, type PickerRecord } from "../../tools/google-access.ts";
import { refreshGoogleAccess } from "../../tools/google-token.ts";
import { readDocsPickerKey, resolveDocsClient } from "../../tools/docs/tool.ts";
import { readDrivePickerKey, resolveDriveClient } from "../../tools/drive/tool.ts";
import { readSheetsPickerKey, resolveSheetsClient } from "../../tools/sheets/tool.ts";
import type { ToolSettingValue } from "../../tools/types.ts";
import { readGoogleGrant } from "./google-file-run.ts";
import { bumpToolCacheGeneration } from "./tool-cache.ts";
import { deletePickerItem, insertPickerItem, listPickerItems } from "./tool-oauth-store.ts";
import { openedConnection } from "./tool-connection.ts";

const FILE_ID = /^[A-Za-z0-9_-]{1,256}$/;
const DRIVE_ORIGIN = "https://www.googleapis.com";

type Caller = { id: string; email: string };
type ItemInput = { id: string; name: string; mimeType: string };

export async function startPickerSession(
  env: Env,
  user: Caller,
  toolKey: string,
  appId: string,
  agentId: string,
): Promise<
  { appId: string; developerKey: string; accessToken: string; expiresIn: number; view: PickerView } | { error: string; status: number }
> {
  const opened = await openPicker(env, user, toolKey, appId, agentId);
  if ("error" in opened) return opened;
  const project = typeof opened.values.projectNumber === "string" ? opened.values.projectNumber.trim() : "";
  if (!/^\d{1,20}$/.test(project)) return { error: "Enter the Cloud project number.", status: 400 };
  const apiKey = pickerKey(opened.pluginKey, env, opened.values);
  if ("empty" in apiKey) return { error: "Name the Picker API key.", status: 400 };
  if ("error" in apiKey) return { error: apiKey.error, status: 400 };
  const token = await pickerToken(env, opened);
  if ("error" in token) return token;
  return {
    appId: project,
    developerKey: apiKey.token,
    accessToken: token.accessToken,
    expiresIn: token.expiresIn,
    view: opened.pluginKey,
  };
}

export async function savePickerItems(
  env: Env,
  user: Caller,
  toolKey: string,
  appId: string,
  agentId: string,
  raw: unknown,
): Promise<{ items: PickerRecord[] } | { error: string; status: number }> {
  const opened = await openPicker(env, user, toolKey, appId, agentId);
  if ("error" in opened) return opened;
  const parsed = readItems(raw);
  if ("error" in parsed) return { error: parsed.error, status: 400 };
  const token = await pickerToken(env, opened);
  if ("error" in token) return token;
  const current = await listPickerItems(env, opened.toolKey, opened.subject);
  const known = new Set(current.map((item) => item.id));
  const fresh = parsed.items.filter((item) => !known.has(item.id));
  if (current.length + fresh.length > 64) return { error: "Choose at most 64 files.", status: 400 };
  const verified: PickerRecord[] = [];
  for (const item of parsed.items) {
    const file = await readDriveFile(token.accessToken, item.id);
    if (!file) continue;
    verified.push({
      id: file.id,
      name: file.name || item.name,
      mimeType: file.mimeType || item.mimeType,
      kind: pickerKind(file.mimeType || item.mimeType),
    });
  }
  if (verified.length === 0) return { error: "Google did not grant those files.", status: 400 };
  for (const item of verified) {
    const saved = await insertPickerItem(env, opened.toolKey, opened.subject, item, user.id);
    if ("error" in saved) return { error: saved.error, status: 400 };
  }
  await bumpToolCacheGeneration(env, opened.toolKey);
  return { items: await listPickerItems(env, opened.toolKey, opened.subject) };
}

export async function removePickerItem(
  env: Env,
  user: Caller,
  toolKey: string,
  appId: string,
  agentId: string,
  fileId: string,
): Promise<{ items: PickerRecord[] } | { error: string; status: number }> {
  const opened = await openPicker(env, user, toolKey, appId, agentId);
  if ("error" in opened) return opened;
  if (!FILE_ID.test(fileId)) return { error: "That file is not among the chosen files.", status: 400 };
  await deletePickerItem(env, opened.toolKey, opened.subject, fileId);
  await bumpToolCacheGeneration(env, opened.toolKey);
  return { items: await listPickerItems(env, opened.toolKey, opened.subject) };
}

type OpenedPicker = {
  pluginKey: PickerView;
  toolKey: string;
  subject: string;
  values: Record<string, ToolSettingValue>;
};

async function openPicker(
  env: Env,
  user: Caller,
  toolKey: string,
  appId: string,
  agentId: string,
): Promise<OpenedPicker | { error: string; status: number }> {
  const opened = await openedConnection(env, user, toolKey, appId, agentId, true);
  if ("error" in opened) return opened;
  if (opened.instance.pluginKey !== "drive" && opened.instance.pluginKey !== "sheets" && opened.instance.pluginKey !== "docs") {
    return { error: "That tool does not use a file picker.", status: 404 };
  }
  if (googleAccessMode(opened.values) !== "picker") return { error: "Turn on Picker in Settings.", status: 400 };
  return {
    pluginKey: opened.instance.pluginKey,
    toolKey: opened.instance.key,
    subject: opened.subject,
    values: opened.values,
  };
}

async function pickerToken(
  env: Env,
  opened: OpenedPicker,
): Promise<{ accessToken: string; expiresIn: number } | { error: string; status: number }> {
  const grant = await readGoogleGrant(env, opened.toolKey, opened.subject, opened.pluginKey);
  if (!grant) return { error: "Connect this account first.", status: 400 };
  if (scopeHasFullDrive(grant.scope)) {
    return { error: "Google still granted full Drive. Remove this app under Google Account, then Connect again.", status: 400 };
  }
  const client = clientSecrets(opened.pluginKey, env, opened.values);
  if ("error" in client) return { error: client.error, status: 400 };
  const token = await refreshGoogleAccess({ ...client, refreshToken: grant.refreshToken });
  if ("error" in token) return { error: token.error, status: 400 };
  return token;
}

function clientSecrets(
  pluginKey: PickerView,
  env: Env,
  values: Record<string, ToolSettingValue>,
): { clientId: string; clientSecret: string } | { error: string } {
  if (pluginKey === "drive") return resolveDriveClient(env, values);
  if (pluginKey === "sheets") return resolveSheetsClient(env, values);
  return resolveDocsClient(env, values);
}

function pickerKey(pluginKey: PickerView, env: Env, values: Record<string, ToolSettingValue>) {
  if (pluginKey === "drive") return readDrivePickerKey(env, values);
  if (pluginKey === "sheets") return readSheetsPickerKey(env, values);
  return readDocsPickerKey(env, values);
}

function readItems(raw: unknown): { items: ItemInput[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "Choose files." };
  if (raw.length === 0) return { error: "Choose files." };
  if (raw.length > 64) return { error: "Choose at most 64 files." };
  const items: ItemInput[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { error: "Choose files." };
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!FILE_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const name = typeof record.name === "string" ? record.name.trim().slice(0, 255) : "";
    const mimeType = typeof record.mimeType === "string" ? record.mimeType.trim().slice(0, 200) : "";
    items.push({ id, name, mimeType });
  }
  if (items.length === 0) return { error: "Choose files." };
  return { items };
}

async function readDriveFile(
  accessToken: string,
  fileId: string,
): Promise<{ id: string; name: string; mimeType: string } | null> {
  const url = new URL(`/drive/v3/files/${encodeURIComponent(fileId)}`, DRIVE_ORIGIN);
  url.searchParams.set("fields", "id,name,mimeType");
  url.searchParams.set("supportsAllDrives", "true");
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  let json: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(await response.text()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) json = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const id = typeof json.id === "string" ? json.id : "";
  if (!FILE_ID.test(id)) return null;
  return {
    id,
    name: typeof json.name === "string" ? json.name : "",
    mimeType: typeof json.mimeType === "string" ? json.mimeType : "",
  };
}
