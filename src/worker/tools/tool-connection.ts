import { sectionsForUser } from "../access/groups-db.ts";
import { readUser } from "../access/users-db.ts";
import { getAgentAccess } from "../agents/agents-db.ts";
import { openInterface, readAppFocus } from "../apps/apps-db.ts";
import { userIsAdmin } from "../auth/auth.ts";
import {
  accountMode,
  connectionReturnPath,
  grantSubject,
  oauthInstanceKey,
  SHARED_SUBJECT,
  toolUsesConnection,
  type AccountMode,
  type PickerView,
} from "../../tools/connection.ts";
import { googleAccessMode, type PickerRecord } from "../../tools/google-access.ts";
import { readDocsRefreshSecret } from "../../tools/docs/tool.ts";
import { readDriveRefreshSecret } from "../../tools/drive/tool.ts";
import { readSheetsRefreshSecret } from "../../tools/sheets/tool.ts";
import type { ToolSettingValue } from "../../tools/types.ts";
import { readAgentToolSelection } from "./tools-db.ts";
import { readToolPresets } from "./tool-preset.ts";
import { readAgentToolPresets, readAppToolPresets } from "./tool-preset-grants.ts";
import { readToolInstance, type ToolInstanceRecord } from "./tool-instances-db.ts";
import { beginGmailOauth, gmailConnected, gmailMode } from "./gmail-oauth.ts";
import { beginFileOauth } from "./google-tool-oauth.ts";
import { beginMcpOauth } from "./mcp-client-oauth.ts";
import { bumpToolCacheGeneration } from "./tool-cache.ts";
import { deleteStoredGrant, listPickerItems, readStoredGrant } from "./tool-oauth-store.ts";
import { mayConnectSharedAccount } from "./shared-connection-access.ts";

export type ConnectionConnectedBy = {
  name: string;
  email: string;
};

export type ConnectionStatus = {
  mode: AccountMode;
  connected: boolean;
  usingSecret: boolean;
  canConnect: boolean;
  connectedBy: ConnectionConnectedBy | null;
  name: string;
  toolKey: string;
  accessMode?: "full" | "picker";
  pickerView?: PickerView;
  pickerReady?: boolean;
  pickerItems?: PickerRecord[];
};

const FILE_PLUGINS = new Set(["drive", "sheets", "docs"]);

type Caller = { id: string; email: string };

export async function readConnection(
  env: Env,
  user: Caller,
  toolKey: string,
  appId: string,
  agentId: string,
): Promise<ConnectionStatus | { error: string; status: number }> {
  const opened = await openConnection(env, user, toolKey, appId, agentId, false);
  if ("error" in opened) return opened;
  if (!FILE_PLUGINS.has(opened.instance.pluginKey)) return opened.status;
  const accessMode = googleAccessMode(opened.values);
  const view = opened.instance.pluginKey as PickerView;
  const pickerItems = accessMode === "picker" ? await listPickerItems(env, opened.instance.key, opened.subject) : [];
  const pickerReady = accessMode === "picker" ? opened.status.connected && pickerItems.length > 0 : opened.status.connected || opened.status.usingSecret;
  return { ...opened.status, accessMode, pickerView: view, pickerReady, pickerItems };
}

export async function startConnection(
  env: Env,
  user: Caller,
  toolKey: string,
  requestUrl: string,
  input: { appId: string; agentId: string; returnPath: string },
): Promise<{ url: string } | { error: string; status: number }> {
  const opened = await openConnection(env, user, toolKey, input.appId, input.agentId, true);
  if ("error" in opened) return opened;
  const back = connectionReturnPath(input.returnPath, {
    appId: input.appId,
    agentId: input.agentId,
    toolKey: opened.instance.key,
  });
  if (!back) return { error: "Return to the app, the agent, or the tool.", status: 400 };
  if (opened.instance.pluginKey === "gmail") {
    const started = await beginGmailOauth(env, user.id, opened.instance.key, requestUrl, opened.values, back);
    if ("error" in started) return { error: started.error, status: 400 };
    return started;
  }
  if (FILE_PLUGINS.has(opened.instance.pluginKey)) {
    const started = await beginFileOauth(env, user.id, opened.instance.key, requestUrl, opened.instance.pluginKey, opened.values, back);
    if ("error" in started) return { error: started.error, status: 400 };
    return started;
  }
  const started = await beginMcpOauth(env, user.id, opened.instance.key, requestUrl, back);
  if ("error" in started) return { error: started.error, status: 400 };
  return started;
}

export async function stopConnection(
  env: Env,
  user: Caller,
  toolKey: string,
  appId: string,
  agentId: string,
): Promise<{ connected: false } | { error: string; status: number }> {
  const opened = await openConnection(env, user, toolKey, appId, agentId, true);
  if ("error" in opened) return opened;
  await deleteStoredGrant(env, opened.instance.key, opened.subject);
  await bumpToolCacheGeneration(env, opened.instance.key);
  return { connected: false };
}

async function openConnection(
  env: Env,
  user: Caller,
  rawKey: string,
  appId: string,
  agentId: string,
  starting: boolean,
): Promise<
  | { instance: ToolInstanceRecord; values: Record<string, ToolSettingValue>; mode: AccountMode; subject: string; status: ConnectionStatus }
  | { error: string; status: number }
> {
  const key = oauthInstanceKey(rawKey);
  const instance = await readToolInstance(env, key);
  if (!instance || !toolUsesConnection(instance.pluginKey)) {
    return { error: "That tool does not use a connection.", status: 404 };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(instance.settings);
  } catch {
    parsed = {};
  }
  const values =
    parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, ToolSettingValue>) : {};
  const mode = instance.pluginKey === "gmail" ? gmailMode(values) : accountMode(values, "shared");
  const allowed = await mayUse(env, user, instance.key, appId, agentId);
  if (!allowed) return { error: "That tool is not available.", status: 404 };
  const canConnect =
    mode === "personal" ? true : await mayConnectSharedAccount(env, user, { appId, agentId, returnPath: "" });
  if (starting && !canConnect) {
    return { error: "You need access to Tools to connect this shared account.", status: 403 };
  }
  const subject = grantSubject(mode, user.id);
  const account = await connectedAccount(env, instance, subject, values, mode);
  const connectedBy = account.connected
    ? await readConnectedBy(env, instance.key, subject, mode, user.id)
    : null;
  return {
    instance,
    values,
    mode,
    subject,
    status: {
      mode,
      connected: account.connected,
      usingSecret: account.usingSecret,
      canConnect,
      connectedBy,
      name: instance.name,
      toolKey: instance.key,
    },
  };
}

async function readConnectedBy(
  env: Env,
  toolKey: string,
  subject: string,
  mode: AccountMode,
  viewerId: string,
): Promise<ConnectionConnectedBy | null> {
  const row = await readStoredGrant(env, toolKey, subject);
  const byId = row?.connected_by_user_id?.trim() || (mode === "personal" ? viewerId : "");
  if (!byId) return null;
  const person = await readUser(env, byId);
  if (!person) return null;
  return { name: person.name, email: person.email };
}

async function connectedAccount(
  env: Env,
  instance: ToolInstanceRecord,
  subject: string,
  values: Record<string, ToolSettingValue>,
  mode: AccountMode,
): Promise<{ connected: boolean; usingSecret: boolean }> {
  if (instance.pluginKey === "gmail") {
    return { connected: await gmailConnected(env, instance.key, subject), usingSecret: false };
  }
  if (FILE_PLUGINS.has(instance.pluginKey)) {
    const row = await readStoredGrant(env, instance.key, subject);
    const connected = Boolean(row && row.provider === instance.pluginKey && row.refresh_token);
    if (googleAccessMode(values) === "picker") return { connected, usingSecret: false };
    if (connected || mode !== "shared") return { connected, usingSecret: false };
    const secret =
      instance.pluginKey === "drive"
        ? readDriveRefreshSecret(env, values)
        : instance.pluginKey === "sheets"
          ? readSheetsRefreshSecret(env, values)
          : readDocsRefreshSecret(env, values);
    return { connected: false, usingSecret: "token" in secret };
  }
  const token = typeof values.token === "string" ? values.token.trim() : "";
  if (token) return { connected: true, usingSecret: false };
  const row = await readStoredGrant(env, instance.key, subject);
  return { connected: Boolean(row && row.provider === "mcp" && row.refresh_token), usingSecret: false };
}

async function mayUse(env: Env, user: Caller, toolKey: string, appId: string, agentId: string): Promise<boolean> {
  if (agentId) {
    const access = await getAgentAccess(env, user.id, agentId);
    if (!access) return false;
  }
  if (appId) {
    const opened = await openInterface(env, user.id, appId);
    if (!opened || !("record" in opened)) return false;
    const focus = await readAppFocus(env, appId);
    if (!focus?.toolsConfigured) return false;
    if (focus.toolKeys.includes(toolKey)) return true;
    const granted = (await readAppToolPresets(env, appId)).get(toolKey) ?? [];
    if (granted.length === 0) return false;
    const enabled = new Set((await readToolPresets(env, toolKey)).filter((p) => p.enabled).map((p) => p.name));
    return granted.some((name) => enabled.has(name));
  }
  if (agentId) {
    const selection = await readAgentToolSelection(env, agentId);
    if (!selection.configured) return false;
    if (selection.keys.includes(toolKey)) return true;
    const granted = (await readAgentToolPresets(env, agentId)).get(toolKey) ?? [];
    if (granted.length === 0) return false;
    const enabled = new Set((await readToolPresets(env, toolKey)).filter((p) => p.enabled).map((p) => p.name));
    return granted.some((name) => enabled.has(name));
  }
  const admin = userIsAdmin(env, user.email);
  const sections = await sectionsForUser(env, user.id, admin);
  return sections.includes("tools");
}

export function sharedSubject(): string {
  return SHARED_SUBJECT;
}

export async function openedConnection(
  env: Env,
  user: Caller,
  toolKey: string,
  appId: string,
  agentId: string,
  starting: boolean,
) {
  return openConnection(env, user, toolKey, appId, agentId, starting);
}
