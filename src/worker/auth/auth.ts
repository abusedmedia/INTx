import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context, Next } from "hono";
import { readSessionId, SESSION_HEADER } from "../../session.ts";
import { isAdminEmail } from "./admins";
import { randomToken } from "./crypto";
import { acceptInvitation } from "../access/invitations-db";
import { isInviteToken, safeInvitePath } from "../access/invitations";
import { MCP_NEXT_COOKIE, safeAuthorizePath } from "../mcp/mcp-oauth";
import { isToolRunRequest } from "../tools/tool-triggers";
import { isAgentRunRequest } from "../triggers/triggers";

const SESSION_COOKIE = "intx_session";
const OAUTH_STATE_COOKIE = "intx_oauth_state";
const INVITE_COOKIE = "intx_invite";
const SESSION_DAYS = 14;

export type AuthedUser = {
  id: string;
  email: string;
  name: string;
};

type AppVars = { user: AuthedUser };

export type AppEnv = {
  Bindings: Env;
  Variables: AppVars;
};

function sessionExpiryIso(): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + SESSION_DAYS);
  return date.toISOString();
}

function isSecure(c: Context<AppEnv>): boolean {
  return new URL(c.req.url).protocol === "https:";
}

export async function getSessionUser(c: Context<AppEnv>): Promise<AuthedUser | null> {
  const sessionId = readSessionId(getCookie(c, SESSION_COOKIE), c.req.header(SESSION_HEADER));
  if (!sessionId) return null;

  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > ?`,
  )
    .bind(sessionId, new Date().toISOString())
    .first<{ id: string; email: string; name: string }>();

  return row ?? null;
}

export async function requireAuth(c: Context<AppEnv>, next: Next) {
  if (isAgentRunRequest(c.req.method, c.req.path) || isToolRunRequest(c.req.method, c.req.path)) {
    await next();
    return;
  }
  const user = await getSessionUser(c);
  if (!user) return c.json({ error: "Sign in with Google." }, 401);
  c.set("user", user);
  await next();
}

export function userIsAdmin(env: Env, email: string): boolean {
  return isAdminEmail(env.ADMIN_EMAILS, email);
}

export async function requireAdmin(c: Context<AppEnv>, next: Next) {
  const user = c.get("user");
  if (!user || !userIsAdmin(c.env, user.email)) {
    return c.json(
      { error: "This Google account is not an admin for this deployment." },
      403,
    );
  }
  await next();
}

export function startGoogleLogin(c: Context<AppEnv>) {
  const clientId = c.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return c.json({ error: "GOOGLE_CLIENT_ID is not configured." }, 500);
  }

  const state = randomToken(24);
  setCookie(c, OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: isSecure(c),
    sameSite: "Lax",
    path: "/",
    maxAge: 600,
  });

  const invite = new URL(c.req.url).searchParams.get("invite");
  if (invite && isInviteToken(invite)) {
    setCookie(c, INVITE_COOKIE, invite, {
      httpOnly: true,
      secure: isSecure(c),
      sameSite: "Lax",
      path: "/",
      maxAge: 60 * 60,
    });
  } else {
    deleteCookie(c, INVITE_COOKIE, { path: "/" });
  }

  const redirectUri = new URL("/auth/callback", c.req.url).toString();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "online",
    prompt: "select_account",
  });

  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

export async function handleGoogleCallback(c: Context<AppEnv>) {
  const url = new URL(c.req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");
  const expectedState = getCookie(c, OAUTH_STATE_COOKIE);
  deleteCookie(c, OAUTH_STATE_COOKIE, { path: "/" });

  if (oauthError) return c.redirect(`/?error=${encodeURIComponent(oauthError)}`);
  if (!code || !state || !expectedState || state !== expectedState) {
    return c.redirect("/?error=invalid_oauth_state");
  }

  const clientId = c.env.GOOGLE_CLIENT_ID;
  const clientSecret = c.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return c.redirect("/?error=oauth_not_configured");

  const redirectUri = new URL("/auth/callback", c.req.url).toString();
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) return c.redirect("/?error=token_exchange_failed");

  const tokens = (await tokenRes.json()) as { access_token?: string };
  if (!tokens.access_token) return c.redirect("/?error=token_exchange_failed");

  const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!profileRes.ok) return c.redirect("/?error=profile_fetch_failed");

  const profile = (await profileRes.json()) as {
    sub?: string;
    email?: string;
    name?: string;
  };
  if (!profile.sub || !profile.email) return c.redirect("/?error=profile_incomplete");

  const email = profile.email.toLowerCase();
  const name = profile.name ?? "";
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET email = excluded.email, name = excluded.name`,
  )
    .bind(profile.sub, email, name, now)
    .run();

  const sessionId = randomToken(32);
  await c.env.DB.prepare(
    "INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
  )
    .bind(sessionId, profile.sub, sessionExpiryIso())
    .run();

  setCookie(c, SESSION_COOKIE, sessionId, {
    httpOnly: true,
    secure: isSecure(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });

  const inviteToken = getCookie(c, INVITE_COOKIE);
  deleteCookie(c, INVITE_COOKIE, { path: "/" });
  const mcpNext = safeAuthorizePath(getCookie(c, MCP_NEXT_COOKIE));
  deleteCookie(c, MCP_NEXT_COOKIE, { path: "/" });
  if (inviteToken && isInviteToken(inviteToken)) {
    const accepted = await acceptInvitation(c.env, profile.sub, email, inviteToken);
    if ("error" in accepted) {
      const back = new URL("/invite", c.req.url);
      back.searchParams.set("token", inviteToken);
      back.searchParams.set("error", accepted.error);
      return c.redirect(`${back.pathname}${back.search}`);
    }
  }

  if (mcpNext) return c.redirect(mcpNext);
  return c.redirect("/");
}

export async function logout(c: Context<AppEnv>) {
  const sessionId = readSessionId(getCookie(c, SESSION_COOKIE), c.req.header(SESSION_HEADER));
  if (sessionId) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sessionId).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  const body = await c.req.parseBody().catch(() => ({}));
  const next =
    typeof body === "object" && body !== null && "next" in body && typeof body.next === "string"
      ? safeInvitePath(body.next)
      : null;
  return c.redirect(next ?? "/");
}
