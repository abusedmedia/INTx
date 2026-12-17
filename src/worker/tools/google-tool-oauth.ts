import type { Context, Hono } from "hono";
import { mayConnectSharedAccount } from "./shared-connection-access.ts";
import { getSessionUser, type AppEnv } from "../auth/auth.ts";
import { decryptSecret, encryptSecret, randomToken } from "../auth/crypto.ts";
import { deploymentOrigin } from "../mcp/mcp-oauth.ts";
import { accountMode, grantSubject, SHARED_SUBJECT, type AccountMode } from "../../tools/connection.ts";
import { googleAccessMode, grantedScopeFor } from "../../tools/google-access.ts";
import { docsScopes, docsWriteEnabled } from "../../tools/docs/api.ts";
import { resolveDocsClient } from "../../tools/docs/tool.ts";
import { driveScopes } from "../../tools/drive/api.ts";
import { resolveDriveClient } from "../../tools/drive/tool.ts";
import { createPkce } from "../../tools/mcp/oauth.ts";
import { sheetsScopes, sheetsWriteEnabled } from "../../tools/sheets/api.ts";
import { resolveSheetsClient } from "../../tools/sheets/tool.ts";
import type { ToolSettingValue } from "../../tools/types.ts";
import { bumpToolCacheGeneration } from "./tool-cache.ts";
import { replacePending, takePending, writeStoredGrant } from "./tool-oauth-store.ts";

const PENDING_SECONDS = 10 * 60;
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";

export const GMAIL_CALLBACK_PATH = "/oauth/gmail/callback";
export const GOOGLE_CALLBACK_PATH = "/oauth/google/callback";

const FILE_PROVIDERS = new Set(["drive", "sheets", "docs"]);

export type GoogleProvider = "gmail" | "drive" | "sheets" | "docs";

type ClientSecrets = { clientId: string; clientSecret: string };

export function mountGoogleToolOauth(app: Hono<AppEnv>): void {
  app.get(GOOGLE_CALLBACK_PATH, (c) => finishGoogleOauth(c, FILE_PROVIDERS));
}

export async function beginGoogleOauth(
  env: Env,
  input: {
    userId: string;
    toolKey: string;
    requestUrl: string;
    returnPath: string;
    clientId: string;
    clientSecret: string;
    scope: string;
    provider: GoogleProvider;
    mode: AccountMode;
    callbackPath: string;
    incremental?: boolean;
  },
): Promise<{ url: string } | { error: string }> {
  if (!env.SESSION_SECRET) return { error: "Set SESSION_SECRET on the Worker." };
  const origin = deploymentOrigin(input.requestUrl);
  if (!origin) return { error: "Use https." };
  const pkce = await createPkce();
  const state = randomToken(32);
  const subject = grantSubject(input.mode, input.userId);
  const redirectUri = new URL(input.callbackPath, origin).href;
  await replacePending(env, {
    state,
    tool_key: input.toolKey,
    user_id: input.userId,
    subject,
    provider: input.provider,
    verifier: await encryptSecret(env.SESSION_SECRET, pkce.verifier),
    resource: "",
    issuer: "https://accounts.google.com",
    authorization_endpoint: AUTH_URL,
    token_endpoint: TOKEN_URL,
    client_id: input.clientId,
    client_secret: await encryptSecret(env.SESSION_SECRET, input.clientSecret),
    redirect_uri: redirectUri,
    scope: input.scope,
    return_path: input.returnPath,
    expires_at: new Date(Date.now() + PENDING_SECONDS * 1000).toISOString(),
  });
  const url = new URL(AUTH_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", input.scope);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", pkce.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  if (input.incremental !== false) url.searchParams.set("include_granted_scopes", "true");
  return { url: url.href };
}

export async function beginFileOauth(
  env: Env,
  userId: string,
  toolKey: string,
  requestUrl: string,
  pluginKey: string,
  values: Record<string, ToolSettingValue>,
  returnPath: string,
): Promise<{ url: string } | { error: string }> {
  if (pluginKey !== "drive" && pluginKey !== "sheets" && pluginKey !== "docs") {
    return { error: "That tool does not use a connection." };
  }
  const client = fileClient(pluginKey, env, values);
  if ("error" in client) return client;
  const write = pluginKey === "sheets" ? sheetsWriteEnabled(values) : pluginKey === "docs" ? docsWriteEnabled(values) : false;
  const access = googleAccessMode(values);
  const scope = pluginKey === "drive" ? driveScopes(access) : pluginKey === "sheets" ? sheetsScopes(write, access) : docsScopes(write, access);
  return beginGoogleOauth(env, {
    userId,
    toolKey,
    requestUrl,
    returnPath,
    clientId: client.clientId,
    clientSecret: client.clientSecret,
    scope,
    provider: pluginKey,
    mode: accountMode(values, "shared"),
    callbackPath: GOOGLE_CALLBACK_PATH,
    incremental: access !== "picker",
  });
}

export async function finishGoogleOauth(c: Context<AppEnv>, allowed: ReadonlySet<string>): Promise<Response> {
  const url = new URL(c.req.url);
  const state = url.searchParams.get("state") ?? "";
  const oauthError = url.searchParams.get("error");
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(state)) return leave(c, "/tools?oauth=state");
  const row = await takePending(c.env, state);
  if (!row || !allowed.has(row.provider)) return leave(c, oauthReturn(row?.return_path ?? "", row?.tool_key ?? "", "state"));
  const back = (result: "ok" | "denied" | "failed" | "state" | "editing", detail?: string) =>
    leave(c, oauthReturn(row.return_path, row.tool_key, result, detail));
  if (oauthError) return back(oauthError === "access_denied" ? "denied" : "failed");
  const code = url.searchParams.get("code")?.trim() ?? "";
  if (!code || code.length > 2048) return back("failed", "Google did not return a code.");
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
  let clientSecret = "";
  try {
    clientSecret = await decryptSecret(c.env.SESSION_SECRET, row.client_secret);
  } catch {
    return back("failed", "The saved sign-in could not be read.");
  }
  let verifier = "";
  try {
    verifier = await decryptSecret(c.env.SESSION_SECRET, row.verifier);
  } catch {
    return back("failed", "The saved sign-in could not be read.");
  }
  const token = await exchangeCode(row.token_endpoint, {
    clientId: row.client_id,
    clientSecret,
    code,
    redirectUri: row.redirect_uri,
    verifier,
  });
  if ("error" in token) return back("failed", token.error);
  const granted = grantedScopeFor(row.scope, token.scope);
  if ("error" in granted) return back("failed", granted.error);
  if (!c.env.SESSION_SECRET) return back("failed", "Set SESSION_SECRET on the Worker.");
  await writeStoredGrant(c.env, row.tool_key, row.subject, {
    provider: row.provider,
    resource: "",
    issuer: row.issuer,
    token_endpoint: row.token_endpoint,
    client_id: row.client_id,
    client_secret: "",
    refresh_token: await encryptSecret(c.env.SESSION_SECRET, token.refreshToken),
    access_token: "",
    access_expires_at: "",
    scope: granted.scope,
    connected_by_user_id: row.user_id,
  });
  await bumpToolCacheGeneration(c.env, row.tool_key);
  return back("ok");
}

function fileClient(
  pluginKey: "drive" | "sheets" | "docs",
  env: Env,
  values: Record<string, ToolSettingValue>,
): ClientSecrets | { error: string } {
  if (pluginKey === "drive") return resolveDriveClient(env, values);
  if (pluginKey === "sheets") return resolveSheetsClient(env, values);
  return resolveDocsClient(env, values);
}

async function exchangeCode(
  endpoint: string,
  input: { clientId: string; clientSecret: string; code: string; redirectUri: string; verifier: string },
): Promise<{ refreshToken: string; scope: string } | { error: string }> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: input.redirectUri,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        code_verifier: input.verifier,
      }).toString(),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { error: "Google could not be reached." };
  }
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) json = parsed as Record<string, unknown>;
  } catch {
    return { error: "Google did not return a token." };
  }
  const refresh = typeof json.refresh_token === "string" ? json.refresh_token : "";
  if (!response.ok || !refresh) return { error: "Google did not return a refresh token. Connect again." };
  return { refreshToken: refresh, scope: typeof json.scope === "string" ? json.scope : "" };
}

function oauthReturn(stored: string, toolKey: string, result: "ok" | "denied" | "failed" | "state" | "editing", detail?: string): string {
  const base = stored.startsWith("/") && !stored.startsWith("//") ? stored : `/tools?t=${encodeURIComponent(toolKey)}`;
  if (result === "ok") return base;
  const url = new URL(base, "https://intx.local");
  url.searchParams.set("oauth", result);
  if (detail) url.searchParams.set("oauth_detail", detail.slice(0, 240));
  return `${url.pathname}${url.search}`;
}

function leave(c: Context<AppEnv>, path: string): Response {
  const response = c.redirect(path);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
