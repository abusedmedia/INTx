import type { Context, Hono } from "hono";
import { decryptSecret, encryptSecret, randomToken } from "../auth/crypto.ts";
import { getSessionUser, type AppEnv } from "../auth/auth.ts";
import { mayConnectSharedAccount } from "./shared-connection-access.ts";
import { deploymentOrigin } from "../mcp/mcp-oauth.ts";
import { mcpListTools, type McpAuth } from "../../tools/mcp/client.ts";
import { MCP_CONNECT, MCP_PLUGIN_KEY, MCP_RECONNECT, MCP_TOKEN_REFUSED } from "../../tools/mcp/key.ts";
import type { RemoteTool } from "../../tools/mcp/offer.ts";
import {
  authorizationRequest,
  authorizationServerMetadataUrls,
  canonicalUrl,
  challengeScope,
  clientRegistrationPlan,
  createPkce,
  mcpClientDocument,
  metadataCandidates,
  oauthScope,
  readAuthorizationServer,
  readProtectedResource,
  readRegistration,
  oauthTokenErrorMessage,
  readToken,
  toolsReturnPath,
  type AuthServer,
  type McpOauthState,
  type ProtectedResource,
} from "../../tools/mcp/oauth.ts";
import { accountMode, connectionRequired, grantSubject, SHARED_SUBJECT } from "../../tools/connection.ts";
import { mcpAuth, mcpOauthClientId, mcpOauthClientSecret } from "../../tools/mcp/settings.ts";
import type { ToolSettingValue } from "../../tools/types.ts";
import { readToolInstance } from "./tool-instances-db.ts";
import { deleteStoredGrant, deleteToolOauth, readStoredGrant, replacePending, takePending, writeStoredGrant } from "./tool-oauth-store.ts";

const PENDING_SECONDS = 10 * 60;
const MAX_BODY = 65_000;

type GrantRow = {
  subject: string;
  resource: string;
  issuer: string;
  token_endpoint: string;
  client_id: string;
  client_secret: string;
  refresh_token: string;
  access_token: string;
  access_expires_at: string;
  scope: string;
  connected_by_user_id: string;
};

export function mountMcpClientOauth(app: Hono<AppEnv>): void {
  app.get("/oauth/mcp-client", (c) => {
    const origin = deploymentOrigin(c.req.url);
    if (!origin) return c.json({ error: "Use https." }, 404);
    const document = mcpClientDocument(origin);
    return c.json(document.document, 200, {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });
  app.get("/oauth/mcp/callback", (c) => finishMcpOauth(c));
}

export async function beginMcpOauth(
  env: Env,
  userId: string,
  toolKey: string,
  requestUrl: string,
  returnPath = "",
): Promise<{ url: string } | { error: string }> {
  if (!env.SESSION_SECRET) return { error: "Set SESSION_SECRET on the Worker." };
  const loaded = await loadMcpInstance(env, toolKey);
  if ("error" in loaded) return loaded;
  if (!loaded.url) return { error: "Enter the server URL." };
  if (loaded.token) return { error: "Clear the token to sign in with the server." };
  const origin = deploymentOrigin(requestUrl);
  if (!origin) return { error: "Use https." };
  const resource = canonicalUrl(loaded.url);
  if (!resource) return { error: "Enter the server URL." };
  const discovered = await discoverSignIn(loaded.url);
  if ("error" in discovered) return discovered;
  const client = mcpClientDocument(origin);
  const manualClientId = mcpOauthClientId(env, loaded.oauthClientId);
  if (loaded.oauthClientId.trim() && !manualClientId) {
    return { error: "The OAuth client ID secret is not set on the Worker." };
  }
  const registered = manualClientId
    ? { clientId: manualClientId, clientSecret: mcpOauthClientSecret(env, loaded.oauthClientSecret) }
  :
      await (async () => {
        const plan = clientRegistrationPlan(origin, discovered.server);
        if (typeof plan !== "string") return plan;
        if (plan === "dynamic") return registerDynamicClient(discovered.server, client.redirectUri);
        return { clientId: client.url, clientSecret: "" };
      })();
  if ("error" in registered) return registered;
  const pkce = await createPkce();
  const state = randomToken(32);
  const now = Date.now();
  const mode = accountMode(loaded, "shared");
  const subject = grantSubject(mode, userId);
  await replacePending(env, {
    state,
    tool_key: toolKey,
    user_id: userId,
    subject,
    provider: "mcp",
    verifier: await seal(env, pkce.verifier),
    resource: discovered.resource.resource,
    issuer: discovered.server.issuer,
    authorization_endpoint: discovered.server.authorizationEndpoint,
    token_endpoint: discovered.server.tokenEndpoint,
    client_id: registered.clientId,
    client_secret: await seal(env, registered.clientSecret),
    redirect_uri: client.redirectUri,
    scope: discovered.scope,
    return_path: returnPath,
    expires_at: new Date(now + PENDING_SECONDS * 1000).toISOString(),
  });
  const url = authorizationRequest({
    endpoint: discovered.server.authorizationEndpoint,
    clientId: registered.clientId,
    redirectUri: client.redirectUri,
    challenge: pkce.challenge,
    state,
    resource: discovered.resource.resource,
    scope: discovered.scope,
  });
  if (!url) return { error: "The sign-in server did not describe itself." };
  return { url };
}

export async function disconnectMcpOauth(
  env: Env,
  toolKey: string,
  userId: string,
): Promise<{ oauth: "off" } | { error: string }> {
  const instance = await readToolInstance(env, toolKey);
  if (!instance) return { error: "That tool is not on this deployment." };
  if (instance.pluginKey !== MCP_PLUGIN_KEY) return { error: "That tool is not an MCP server." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(instance.settings);
  } catch {
    parsed = {};
  }
  const mode = accountMode(parsed && typeof parsed === "object" ? (parsed as { account?: unknown }) : undefined, "shared");
  await deleteStoredGrant(env, toolKey, grantSubject(mode, userId));
  return { oauth: "off" };
}

export async function clearMcpClientAuth(env: Env, toolKey: string): Promise<void> {
  await deleteToolOauth(env, toolKey);
}

export async function listMcpServer(
  env: Env,
  toolKey: string,
  settings: Record<string, ToolSettingValue>,
  userId = "",
): Promise<{ tools: RemoteTool[]; truncated: boolean; oauth: McpOauthState } | { error: string; oauth: McpOauthState }> {
  const mode = accountMode(settings, "shared");
  if (mode === "personal" && !userId.trim()) return { error: MCP_CONNECT, oauth: "required" };
  const opened = await openMcpAuth(env, toolKey, settings, grantSubject(mode, userId.trim()));
  if ("error" in opened) {
    return { error: opened.error, oauth: opened.error === MCP_RECONNECT ? "required" : "off" };
  }
  let auth = opened.auth;
  let listed = await mcpListTools(auth);
  if ("error" in listed && listed.error === MCP_TOKEN_REFUSED && opened.oauth === "connected") {
    const next = await refreshMcpAccess(env, toolKey, auth.url, grantSubject(mode, userId.trim()));
    if (!("error" in next)) {
      auth = next;
      listed = await mcpListTools(auth);
    }
  }
  if ("error" in listed) {
    const oauth = listed.error === MCP_CONNECT || listed.error === MCP_RECONNECT ? "required" : opened.oauth;
    return { error: listed.error, oauth };
  }
  return { tools: listed.tools, truncated: listed.truncated, oauth: opened.oauth };
}

export async function runMcpCall(
  env: Env,
  toolKey: string,
  settings: Record<string, ToolSettingValue>,
  run: (auth: McpAuth) => Promise<string>,
  userId = "",
): Promise<string | { error: string }> {
  const mode = accountMode(settings, "shared");
  if (mode === "personal" && !userId.trim()) return connectionRequired(toolKey, "MCP server", mode);
  const subject = grantSubject(mode, userId.trim());
  const opened = await openMcpAuth(env, toolKey, settings, subject);
  if ("error" in opened) {
    if (opened.error === MCP_CONNECT || opened.error === MCP_RECONNECT) return connectionRequired(toolKey, "MCP server", mode);
    return opened;
  }
  let output = await run(opened.auth);
  if (opened.oauth === "connected" && output.includes(MCP_TOKEN_REFUSED)) {
    const next = await refreshMcpAccess(env, toolKey, opened.auth.url, subject);
    if (!("error" in next)) output = await run(next);
  }
  return output;
}

export async function openMcpAuth(
  env: Env,
  toolKey: string,
  settings: Record<string, ToolSettingValue>,
  subject = "shared",
): Promise<{ auth: McpAuth; oauth: Exclude<McpOauthState, "required"> } | { error: string }> {
  const base = mcpAuth(env, settings);
  if ("error" in base) return base;
  if (base.token) return { auth: base, oauth: "bearer" };
  const grant = await readGrant(env, toolKey, subject);
  const resource = canonicalUrl(base.url);
  if (!grant || !resource || grant.resource !== resource) return { auth: base, oauth: "off" };
  const token = await usableAccess(env, toolKey, grant, false);
  if ("error" in token) return token;
  return { auth: { url: base.url, token: token.token }, oauth: "connected" };
}

async function finishMcpOauth(c: Context<AppEnv>): Promise<Response> {
  const url = new URL(c.req.url);
  const state = url.searchParams.get("state") ?? "";
  const oauthError = url.searchParams.get("error");
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(state)) return leave(c, toolsReturnPath(null, "state"));
  const row = await takePending(c.env, state);
  if (!row || row.provider !== "mcp") return leave(c, toolsReturnPath(row?.tool_key ?? null, "state"));
  const back = (result: "ok" | "denied" | "failed" | "state" | "editing", detail?: string) =>
    leave(c, oauthReturn(row.return_path, row.tool_key, result, detail));
  if (oauthError) return back(oauthError === "access_denied" ? "denied" : "failed");
  const code = url.searchParams.get("code")?.trim() ?? "";
  if (!code || code.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(code)) {
    return back("failed", "The authorization server did not return a code.");
  }
  const user = await getSessionUser(c);
  if (!user || user.id !== row.user_id) return back("state");
  if (row.subject === SHARED_SUBJECT) {
    const allowed = await mayConnectSharedAccount(c.env, user, {
      appId: "",
      agentId: "",
      returnPath: row.return_path,
    });
    if (!allowed) return back("editing");
  }
  const loaded = await loadMcpInstance(c.env, row.tool_key);
  if ("error" in loaded || loaded.token || canonicalUrl(loaded.url) !== row.resource) {
    return back("failed", "The MCP tool changed during sign-in.");
  }
  const verifier = await openSeal(c.env, row.verifier);
  const secret = await openSeal(c.env, row.client_secret);
  if (verifier === null || !verifier) return back("failed", "The saved sign-in could not be read.");
  if (row.client_secret && secret === null) return back("failed", "The OAuth client secret could not be read.");
  const clientSecret = secret ?? "";
  const token = await requestToken(
    row.token_endpoint,
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: row.redirect_uri,
      client_id: row.client_id,
      code_verifier: verifier,
    },
    clientSecret,
  );
  if ("error" in token) return back("failed", token.error);
  const saved = await writeGrant(c.env, { ...row, subject: row.subject }, clientSecret, token);
  if ("error" in saved) return back("failed", saved.error);
  return back("ok");
}

async function refreshMcpAccess(
  env: Env,
  toolKey: string,
  serverUrl: string,
  subject: string,
): Promise<McpAuth | { error: string }> {
  const grant = await readGrant(env, toolKey, subject);
  const resource = canonicalUrl(serverUrl);
  if (!grant || !resource || grant.resource !== resource) return { error: MCP_RECONNECT };
  const token = await usableAccess(env, toolKey, grant, true);
  if ("error" in token) return token;
  return { url: serverUrl, token: token.token };
}

async function usableAccess(
  env: Env,
  toolKey: string,
  grant: GrantRow & { access: string; refresh: string; secret: string },
  force: boolean,
): Promise<{ token: string } | { error: string }> {
  if (!force && grant.access && fresh(grant.access_expires_at)) return { token: grant.access };
  if (!grant.refresh) return { error: MCP_RECONNECT };
  const token = await requestToken(
    grant.token_endpoint,
    {
      grant_type: "refresh_token",
      refresh_token: grant.refresh,
      client_id: grant.client_id,
    },
    grant.secret,
  );
  if ("error" in token) return { error: MCP_RECONNECT };
  const saved = await writeGrant(
    env,
    {
      tool_key: toolKey,
      user_id: grant.connected_by_user_id,
      subject: grant.subject,
      resource: grant.resource,
      issuer: grant.issuer,
      token_endpoint: grant.token_endpoint,
      client_id: grant.client_id,
      scope: grant.scope,
    },
    grant.secret,
    { ...token, refreshToken: token.refreshToken || grant.refresh },
  );
  if ("error" in saved) return { error: MCP_RECONNECT };
  return { token: token.accessToken };
}

async function discoverSignIn(
  serverUrl: string,
): Promise<{ resource: ProtectedResource; server: AuthServer; scope: string } | { error: string }> {
  const probe = await probeServer(serverUrl);
  if ("error" in probe) return probe;
  const candidates = metadataCandidates(serverUrl, probe.authenticate);
  if ("error" in candidates) return candidates;
  let resource: ProtectedResource | null = null;
  for (const url of candidates.urls) {
    const body = await fetchJson(url);
    if ("error" in body) return body;
    if ("miss" in body) continue;
    const read = readProtectedResource(body.json, serverUrl);
    if ("error" in read) {
      if (candidates.urls.length === 1) return read;
      continue;
    }
    resource = read;
    break;
  }
  if (!resource) return { error: "The MCP server did not describe its sign-in." };
  const urls = authorizationServerMetadataUrls(resource.authorizationServer);
  if (!urls) return { error: "The MCP server did not describe its sign-in." };
  let server: AuthServer | null = null;
  for (const url of urls) {
    const body = await fetchJson(url);
    if ("error" in body) return body;
    if ("miss" in body) continue;
    const read = readAuthorizationServer(body.json, resource.authorizationServer);
    if ("error" in read) continue;
    server = read;
    break;
  }
  if (!server) return { error: "The sign-in server did not describe itself." };
  return { resource, server, scope: oauthScope(challengeScope(probe.authenticate), resource.scopes, server.scopes) };
}

async function registerDynamicClient(
  server: AuthServer,
  redirectUri: string,
): Promise<{ clientId: string; clientSecret: string } | { error: string }> {
  if (!server.registrationEndpoint) return { error: "This server does not offer a client registration." };
  let response: Response;
  try {
    response = await fetch(server.registrationEndpoint, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "INTx",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { error: "The sign-in server could not be reached." };
  }
  if (isRedirect(response.status)) {
    await response.body?.cancel();
    return { error: "The server redirected." };
  }
  const text = await limitedText(response);
  if (text === null || (response.status !== 200 && response.status !== 201)) {
    return { error: "The sign-in server did not register this client." };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: "The sign-in server did not register this client." };
  }
  return readRegistration(json, redirectUri);
}

async function requestToken(
  endpoint: string,
  fields: Record<string, string>,
  clientSecret = "",
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number } | { error: string }> {
  const body = new URLSearchParams();
  const clientId = fields.client_id ?? "";
  for (const [key, value] of Object.entries(fields)) {
    if (clientSecret && key === "client_secret") continue;
    body.set(key, value);
  }
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (clientSecret && clientId) {
    headers.Authorization = basicAuthHeader(clientId, clientSecret);
  }
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { error: "The sign-in server could not be reached." };
  }
  if (isRedirect(response.status)) {
    await response.body?.cancel();
    return { error: "The server redirected." };
  }
  const text = await limitedText(response);
  if (text === null) return { error: "The authorization server refused the sign-in." };
  let json: unknown = null;
  if (text.trim()) {
    try {
      json = JSON.parse(text);
    } catch {
      if (!response.ok) return { error: "The authorization server refused the sign-in." };
    }
  }
  if (!response.ok) return { error: oauthTokenErrorMessage(json, response.status) };
  if (!json) return { error: "The authorization server refused the sign-in." };
  return readToken(json);
}

function basicAuthHeader(clientId: string, clientSecret: string): string {
  const bytes = new TextEncoder().encode(`${clientId}:${clientSecret}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

async function probeServer(serverUrl: string): Promise<{ authenticate: string | null } | { error: string }> {
  let response: Response;
  try {
    response = await fetch(serverUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-06-18",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "INTx", version: "0.0.0" } },
      }),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { error: "The MCP server could not be reached." };
  }
  const authenticate = response.headers.get("www-authenticate");
  await response.body?.cancel();
  if (response.status === 0 || isRedirect(response.status)) return { error: "The MCP server redirected. Use its https URL." };
  return { authenticate };
}

async function fetchJson(url: string): Promise<{ json: unknown } | { miss: true } | { error: string }> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { miss: true };
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    return { miss: true };
  }
  const text = await limitedText(response);
  if (text === null || !text.trim().startsWith("{")) return { miss: true };
  try {
    const json = JSON.parse(text) as unknown;
    if (!json || typeof json !== "object" || Array.isArray(json)) return { miss: true };
    return { json };
  } catch {
    return { miss: true };
  }
}

function oauthReturn(
  stored: string,
  toolKey: string,
  result: "ok" | "denied" | "failed" | "state" | "editing",
  detail?: string,
): string {
  if (!stored.startsWith("/") || stored.startsWith("//")) return toolsReturnPath(toolKey, result, detail);
  if (result === "ok") return stored;
  const url = new URL(stored, "https://intx.local");
  url.searchParams.set("oauth", result);
  if (detail) url.searchParams.set("oauth_detail", detail.slice(0, 240));
  return `${url.pathname}${url.search}`;
}

async function writeGrant(
  env: Env,
  row: {
    tool_key: string;
    user_id: string;
    subject: string;
    resource: string;
    issuer: string;
    token_endpoint: string;
    client_id: string;
    scope: string;
  },
  secret: string,
  token: { accessToken: string; refreshToken: string; expiresIn: number },
): Promise<{ ok: true } | { error: string }> {
  if (!env.SESSION_SECRET) return { error: "Set SESSION_SECRET on the Worker." };
  const expires = new Date(Date.now() + token.expiresIn * 1000).toISOString();
  await writeStoredGrant(env, row.tool_key, row.subject, {
    provider: "mcp",
    resource: row.resource,
    issuer: row.issuer,
    token_endpoint: row.token_endpoint,
    client_id: row.client_id,
    client_secret: await seal(env, secret),
    refresh_token: await seal(env, token.refreshToken),
    access_token: await seal(env, token.accessToken),
    access_expires_at: expires,
    scope: row.scope,
    connected_by_user_id: row.user_id,
  });
  return { ok: true };
}

async function readGrant(
  env: Env,
  toolKey: string,
  subject: string,
): Promise<(GrantRow & { access: string; refresh: string; secret: string }) | null> {
  const row = await readStoredGrant(env, toolKey, subject);
  if (!row || row.provider !== "mcp") return null;
  const access = await openSeal(env, row.access_token);
  const refresh = await openSeal(env, row.refresh_token);
  const secret = await openSeal(env, row.client_secret);
  if (access === null || refresh === null || secret === null) {
    await deleteStoredGrant(env, toolKey, subject);
    return null;
  }
  return { ...row, subject, access, refresh, secret };
}

async function loadMcpInstance(
  env: Env,
  toolKey: string,
): Promise<
  | { url: string; token: string; oauthClientId: string; oauthClientSecret: string; account?: unknown }
  | { error: string }
> {
  const instance = await readToolInstance(env, toolKey);
  if (!instance) return { error: "That tool is not on this deployment." };
  if (instance.pluginKey !== MCP_PLUGIN_KEY) return { error: "That tool is not an MCP server." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(instance.settings);
  } catch {
    return { error: "Enter the server URL." };
  }
  const record =
    parsed && typeof parsed === "object"
      ? (parsed as { url?: unknown; token?: unknown; oauth_client_id?: unknown; oauth_client_secret?: unknown; account?: unknown })
      : {};
  return {
    url: typeof record.url === "string" ? record.url.trim() : "",
    token: typeof record.token === "string" ? record.token.trim() : "",
    oauthClientId: typeof record.oauth_client_id === "string" ? record.oauth_client_id : "",
    oauthClientSecret: typeof record.oauth_client_secret === "string" ? record.oauth_client_secret.trim() : "",
    account: record.account,
  };
}

async function seal(env: Env, value: string): Promise<string> {
  if (!value) return "";
  return encryptSecret(env.SESSION_SECRET, value);
}

async function openSeal(env: Env, value: string): Promise<string | null> {
  if (!value) return "";
  if (!env.SESSION_SECRET) return null;
  try {
    return await decryptSecret(env.SESSION_SECRET, value);
  } catch {
    return null;
  }
}

function fresh(expiresAt: string): boolean {
  const time = Date.parse(expiresAt);
  return Number.isFinite(time) && time - Date.now() > 60_000;
}

async function limitedText(response: Response): Promise<string | null> {
  const text = await response.text();
  if (text.length > MAX_BODY) return null;
  return text;
}

function leave(c: Context<AppEnv>, path: string): Response {
  const response = c.redirect(path);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}
