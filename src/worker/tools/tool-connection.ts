import { editingForUser, sectionsForUser } from "../access/groups-db.ts";
import { getAgentAccess } from "../agents/agents-db.ts";
import { openInterface, readAppFocus } from "../apps/apps-db.ts";
import { userIsAdmin } from "../auth/auth.ts";
import {
  accountMode,
  connectionReturnPath,
  grantSubject,
  oauthInstanceKey,
  SHARED_SUBJECT,
  type AccountMode,
} from "../../tools/connection.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import type { ToolSettingValue } from "../../tools/types.ts";
import { readAgentToolSelection } from "./tools-db.ts";
import { readToolPresets } from "./tool-preset.ts";
import { readAgentToolPresets, readAppToolPresets } from "./tool-preset-grants.ts";
import { readToolInstance, type ToolInstanceRecord } from "./tool-instances-db.ts";
import { beginGmailOauth, gmailConnected, gmailMode } from "./gmail-oauth.ts";
import { beginMcpOauth } from "./mcp-client-oauth.ts";
import { deleteStoredGrant, readStoredGrant } from "./tool-oauth-store.ts";

export type ConnectionStatus = {
  mode: AccountMode;
  connected: boolean;
  canConnect: boolean;
  name: string;
  toolKey: string;
};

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
  return opened.status;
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
  if (!instance || (instance.pluginKey !== "gmail" && instance.pluginKey !== MCP_PLUGIN_KEY)) {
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
  const admin = userIsAdmin(env, user.email);
  const editing = await editingForUser(env, user.id, admin);
  const canConnect = mode === "shared" ? editing.includes("tools") : true;
  if (starting && !canConnect) return { error: "An editor connects this shared account.", status: 403 };
  const subject = grantSubject(mode, user.id);
  const connected = await connectedAccount(env, instance, subject, values);
  return {
    instance,
    values,
    mode,
    subject,
    status: { mode, connected, canConnect, name: instance.name, toolKey: instance.key },
  };
}

async function connectedAccount(
  env: Env,
  instance: ToolInstanceRecord,
  subject: string,
  values: Record<string, ToolSettingValue>,
): Promise<boolean> {
  if (instance.pluginKey === "gmail") return gmailConnected(env, instance.key, subject);
  const token = typeof values.token === "string" ? values.token.trim() : "";
  if (token) return true;
  const row = await readStoredGrant(env, instance.key, subject);
  return Boolean(row && row.provider === "mcp" && row.refresh_token);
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
