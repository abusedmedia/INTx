import type { Context, Hono } from "hono";
import { accountMode, connectionRequired, grantSubject, SHARED_SUBJECT, type AccountMode } from "../../tools/connection.ts";
import { gmailDraftsEnabled, gmailScopes, runGmail } from "../../tools/gmail/api.ts";
import { resolveGmailSecrets } from "../../tools/gmail/tool.ts";
import { createPkce } from "../../tools/mcp/oauth.ts";
import type { ToolCallContext, ToolSettingValue } from "../../tools/types.ts";
import { decryptSecret, encryptSecret, randomToken } from "../auth/crypto.ts";
import { getSessionUser, userIsAdmin, type AppEnv } from "../auth/auth.ts";
import { editingForUser } from "../access/groups-db.ts";
import { deploymentOrigin } from "../mcp/mcp-oauth.ts";
import { deleteStoredGrant, readStoredGrant, replacePending, takePending, writeStoredGrant } from "./tool-oauth-store.ts";
const PENDING_SECONDS = 10 * 60;
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export function mountGmailOauth(app: Hono<AppEnv>): void {
  app.get("/oauth/gmail/callback", (c) => finishGmailOauth(c));
}

export async function beginGmailOauth(
  env: Env,
  userId: string,
  toolKey: string,
  requestUrl: string,
  values: Record<string, ToolSettingValue>,
  returnPath: string,
): Promise<{ url: string } | { error: string }> {
  if (!env.SESSION_SECRET) return { error: "Set SESSION_SECRET on the Worker." };
  const origin = deploymentOrigin(requestUrl);
  if (!origin) return { error: "Use https." };
  const secrets = resolveGmailSecrets(env, values);
  if ("error" in secrets) return secrets;
  const pkce = await createPkce();
  const state = randomToken(32);
  const mode = accountMode(values, "personal");
  const subject = grantSubject(mode, userId);
  const redirectUri = new URL("/oauth/gmail/callback", origin).href;
  await replacePending(env, {
    state,
    tool_key: toolKey,
    user_id: userId,
    subject,
    provider: "gmail",
    verifier: await encryptSecret(env.SESSION_SECRET, pkce.verifier),
    resource: "",
    issuer: "https://accounts.google.com",
    authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    token_endpoint: TOKEN_URL,
    client_id: secrets.clientId,
    client_secret: await encryptSecret(env.SESSION_SECRET, secrets.clientSecret),
    redirect_uri: redirectUri,
    scope: gmailScopes(gmailDraftsEnabled(values)),
    return_path: returnPath,
    expires_at: new Date(Date.now() + PENDING_SECONDS * 1000).toISOString(),
  });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", secrets.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", gmailScopes(gmailDraftsEnabled(values)));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", pkce.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  return { url: url.href };
}

export async function gmailConnected(env: Env, toolKey: string, subject: string): Promise<boolean> {
  const row = await readStoredGrant(env, toolKey, subject);
  return Boolean(row && row.provider === "gmail" && row.refresh_token);
}

export async function runGmailTool(
  env: Env,
  toolKey: string,
  name: string,
  values: Record<string, ToolSettingValue>,
  args: Record<string, unknown>,
  context?: ToolCallContext,
): Promise<string> {
  const mode = accountMode(values, "personal");
  const userId = context?.userId?.trim() ?? "";
  if (mode === "personal" && !userId) return connectionRequired(toolKey, name, mode);
  const subject = grantSubject(mode, userId);
  const secrets = resolveGmailSecrets(env, values);
  if ("error" in secrets) return JSON.stringify(secrets);
  const refresh = await gmailRefreshToken(env, toolKey, subject);
  if (!refresh) return connectionRequired(toolKey, name, mode);
  return runGmail(args, { ...secrets, refreshToken: refresh }, gmailDraftsEnabled(values));
}

async function gmailRefreshToken(env: Env, toolKey: string, subject: string): Promise<string | null> {
  const row = await readStoredGrant(env, toolKey, subject);
  if (!row || row.provider !== "gmail" || !row.refresh_token) return null;
  if (!env.SESSION_SECRET) return null;
  try {
    const refresh = await decryptSecret(env.SESSION_SECRET, row.refresh_token);
    return refresh.trim() ? refresh : null;
  } catch {
    await deleteStoredGrant(env, toolKey, subject);
    return null;
  }
}

async function finishGmailOauth(c: Context<AppEnv>): Promise<Response> {
  const url = new URL(c.req.url);
  const state = url.searchParams.get("state") ?? "";
  const oauthError = url.searchParams.get("error");
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(state)) return leave(c, "/tools?oauth=state");
  const row = await takePending(c.env, state);
  if (!row || row.provider !== "gmail") return leave(c, oauthReturn(row?.return_path ?? "", row?.tool_key ?? "", "state"));
  const back = (result: "ok" | "denied" | "failed" | "state" | "editing", detail?: string) =>
    leave(c, oauthReturn(row.return_path, row.tool_key, result, detail));
  if (oauthError) return back(oauthError === "access_denied" ? "denied" : "failed");
  const code = url.searchParams.get("code")?.trim() ?? "";
  if (!code || code.length > 2048) return back("failed", "Google did not return a code.");
  const user = await getSessionUser(c);
  if (!user || user.id !== row.user_id) return back("state");
  if (row.subject === SHARED_SUBJECT) {
    const admin = userIsAdmin(c.env, user.email);
    const editing = await editingForUser(c.env, user.id, admin);
    if (!editing.includes("tools")) return back("editing");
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
  if (!c.env.SESSION_SECRET) return back("failed", "Set SESSION_SECRET on the Worker.");
  await writeStoredGrant(c.env, row.tool_key, row.subject, {
    provider: "gmail",
    resource: "",
    issuer: row.issuer,
    token_endpoint: row.token_endpoint,
    client_id: row.client_id,
    client_secret: "",
    refresh_token: await encryptSecret(c.env.SESSION_SECRET, token.refreshToken),
    access_token: "",
    access_expires_at: "",
    scope: row.scope,
  });
  return back("ok");
}

async function exchangeCode(
  endpoint: string,
  input: { clientId: string; clientSecret: string; code: string; redirectUri: string; verifier: string },
): Promise<{ refreshToken: string } | { error: string }> {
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
  return { refreshToken: refresh };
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

export function gmailMode(values: Record<string, ToolSettingValue> | undefined): AccountMode {
  return accountMode(values, "personal");
}
