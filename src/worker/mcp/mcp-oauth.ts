import { randomToken } from "../auth/crypto.ts";
import { hashToken } from "../triggers/triggers.ts";

export const MCP_SCOPE = "intx";
export const MCP_NEXT_COOKIE = "intx_mcp_next";
export const MCP_GRANT_COOKIE = "intx_mcp_grant";

const ACCESS_SECONDS = 60 * 60;
const REFRESH_SECONDS = 30 * 24 * 60 * 60;
const CODE_SECONDS = 10 * 60;
const CLIENT_CAP = 200;
const DENIED_SCHEMES = new Set(["javascript", "data", "file", "blob", "vbscript", "about"]);

export type McpClient = {
  id: string;
  name: string;
  redirectUris: string[];
};

export type IssuedGrant = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

export function deploymentOrigin(requestUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && isLoopback(url.hostname)) return url.origin;
  return null;
}

export function mcpResourceUrl(origin: string): string {
  return new URL("/mcp", origin).href;
}

export function canonicalResource(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.hash) return null;
  url.hostname = url.hostname.toLowerCase();
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
  url.search = "";
  return url.href;
}

export function resourceMatches(origin: string, resource: string | null): boolean {
  if (!resource) return true;
  return canonicalResource(resource) === canonicalResource(mcpResourceUrl(origin));
}

export function safeAuthorizePath(value: string | undefined): string | null {
  if (!value || value.length > 200) return null;
  if (!value.startsWith("/authorize?rid=")) return null;
  if (/[\r\n\\]/.test(value)) return null;
  const id = value.slice("/authorize?rid=".length);
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(id)) return null;
  return value;
}

export function authorizeResumePath(id: string): string | null {
  const path = `/authorize?rid=${id}`;
  return safeAuthorizePath(path);
}

export function redirectUriError(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Use an https redirect URI.";
  }
  if (url.username || url.password || url.hash) return "Use an https redirect URI.";
  const scheme = url.protocol.slice(0, -1).toLowerCase();
  if (DENIED_SCHEMES.has(scheme)) return "Use an https redirect URI.";
  if (scheme === "https") return url.hostname ? null : "Use an https redirect URI.";
  if (scheme === "http") {
    return isLoopback(url.hostname) ? null : "Use an https redirect URI.";
  }
  if (!/^[a-z][a-z0-9+.-]{0,31}$/.test(scheme)) return "Use an https redirect URI.";
  if (!url.hostname && url.pathname.length <= 1) return "Use an https redirect URI.";
  return null;
}

export function readClientRegistration(
  value: unknown,
): { name: string; redirectUris: string[] } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "Send the client name and redirect URIs." };
  }
  const body = value as Record<string, unknown>;
  if (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== "none") {
    return { error: "This server registers public clients." };
  }
  if (body.response_types !== undefined) {
    if (!Array.isArray(body.response_types) || body.response_types.some((item) => item !== "code")) {
      return { error: "Use the authorization code response." };
    }
  }
  if (body.grant_types !== undefined) {
    if (!Array.isArray(body.grant_types)) return { error: "Send the grant types as a list." };
    const allowed = new Set(["authorization_code", "refresh_token"]);
    if (body.grant_types.some((item) => typeof item !== "string" || !allowed.has(item))) {
      return { error: "Use the authorization code grant." };
    }
  }
  if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length < 1 || body.redirect_uris.length > 8) {
    return { error: "Send between 1 and 8 redirect URIs." };
  }
  const redirectUris: string[] = [];
  for (const item of body.redirect_uris) {
    if (typeof item !== "string") return { error: "Send redirect URIs as strings." };
    const error = redirectUriError(item);
    if (error) return { error };
    if (!redirectUris.includes(item)) redirectUris.push(item);
  }
  return { name: clientName(body.client_name), redirectUris };
}

export function grantedScope(requested: string | null): { scope: typeof MCP_SCOPE } | { error: string } {
  if (!requested || !requested.trim()) return { scope: MCP_SCOPE };
  const parts = requested.split(/\s+/).filter(Boolean);
  if (parts.length < 1) return { scope: MCP_SCOPE };
  if (parts.every((part) => part === MCP_SCOPE)) return { scope: MCP_SCOPE };
  return { error: "Request the intx scope." };
}

export type AuthorizeQuery = {
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
  scope: string | null;
  resource: string | null;
};

export function readAuthorizeQuery(search: string): AuthorizeQuery | { error: string } {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (params.get("response_type") !== "code") return { error: "Use the authorization code response." };
  const clientId = params.get("client_id")?.trim() ?? "";
  const redirectUri = params.get("redirect_uri")?.trim() ?? "";
  const challenge = params.get("code_challenge")?.trim() ?? "";
  const method = params.get("code_challenge_method")?.trim() ?? "";
  const state = params.get("state") ?? "";
  const normalizedChallenge = codeChallenge(challenge);
  if (!clientId) return { error: "Send a client id." };
  if (!redirectUri) return { error: "Send a redirect URI." };
  if (redirectUriError(redirectUri)) return { error: "Use an https redirect URI." };
  if (!state || state.length > 8000) return { error: "Send a state value." };
  if (method !== "S256") return { error: "Use a S256 code challenge." };
  if (!normalizedChallenge) return { error: "Send a S256 code challenge." };
  const scope = grantedScope(params.get("scope"));
  if ("error" in scope) return { error: scope.error };
  return {
    clientId,
    redirectUri,
    challenge: normalizedChallenge,
    state,
    scope: params.get("scope"),
    resource: params.get("resource"),
  };
}

export function redirectLabel(uri: string): string {
  try {
    const url = new URL(uri);
    if (url.protocol === "https:" || url.protocol === "http:") return url.host;
    return `${url.protocol}//${url.host || url.pathname}`;
  } catch {
    return "the client";
  }
}

export function redirectWith(redirectUri: string, params: Record<string, string>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

export function codeChallenge(value: string): string | null {
  const challenge = value.trim().replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) return null;
  return challenge;
}

export async function pkceMatches(verifier: string, challenge: string): Promise<boolean> {
  const expected = codeChallenge(challenge);
  if (!expected || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return timingSafeEqual(base64Url(new Uint8Array(digest)), expected);
}

export function writeGrantCookie(csrf: string, query: string): string {
  return `${csrf}.${base64Url(new TextEncoder().encode(query))}`;
}

export function readGrantCookie(value: string | undefined): { csrf: string; query: string } | null {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot < 10) return null;
  try {
    const query = new TextDecoder().decode(base64UrlDecode(value.slice(dot + 1)));
    if (!query.includes("client_id=") || query.length > 3500) return null;
    if (/[\r\n\\]/.test(query)) return null;
    return { csrf: value.slice(0, dot), query };
  } catch {
    return null;
  }
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: [MCP_SCOPE],
    resource_name: "INTx",
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: new URL("/authorize", origin).href,
    token_endpoint: new URL("/oauth/token", origin).href,
    registration_endpoint: new URL("/oauth/register", origin).href,
    revocation_endpoint: new URL("/oauth/revoke", origin).href,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [MCP_SCOPE],
  };
}

export function wwwAuthenticate(origin: string, invalid: boolean): string {
  const metadata = new URL("/.well-known/oauth-protected-resource/mcp", origin).href;
  const challenge = `Bearer resource_metadata="${metadata}", scope="${MCP_SCOPE}"`;
  return invalid ? `${challenge}, error="invalid_token"` : challenge;
}

const OAUTH_REQUEST_SECONDS = 10 * 60;

export async function saveOauthRequest(env: Env, query: string): Promise<{ id: string; csrf: string }> {
  const now = new Date();
  await env.DB.prepare("DELETE FROM mcp_oauth_requests WHERE expires_at <= ?").bind(now.toISOString()).run();
  const id = randomToken(32);
  const csrf = randomToken(24);
  const expires = new Date(now.getTime() + OAUTH_REQUEST_SECONDS * 1000).toISOString();
  await env.DB.prepare("INSERT INTO mcp_oauth_requests (id, query, csrf, expires_at) VALUES (?, ?, ?, ?)")
    .bind(id, query, csrf, expires)
    .run();
  return { id, csrf };
}

export async function readOauthRequest(
  env: Env,
  id: string,
): Promise<{ query: string; csrf: string } | null> {
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(id)) return null;
  const row = await env.DB.prepare(
    "SELECT query, csrf FROM mcp_oauth_requests WHERE id = ? AND expires_at > ?",
  )
    .bind(id, new Date().toISOString())
    .first<{ query: string; csrf: string }>();
  return row ?? null;
}

export async function deleteOauthRequest(env: Env, id: string): Promise<void> {
  await env.DB.prepare("DELETE FROM mcp_oauth_requests WHERE id = ?").bind(id).run();
}

export async function registerMcpClient(
  env: Env,
  registration: { name: string; redirectUris: string[] },
): Promise<McpClient | { error: string }> {
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM mcp_clients").first<{ n: number }>();
  const size = count?.n ?? 0;
  if (size >= CLIENT_CAP) {
    const unused = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM mcp_clients
       WHERE id NOT IN (SELECT client_id FROM mcp_grants)`,
    ).first<{ n: number }>();
    const free = unused?.n ?? 0;
    if (free < 1) return { error: "This deployment cannot register another client." };
    await env.DB.prepare(
      `DELETE FROM mcp_clients WHERE id IN (
         SELECT id FROM (
           SELECT id FROM mcp_clients
           WHERE id NOT IN (SELECT client_id FROM mcp_grants)
           ORDER BY created_at ASC
           LIMIT ?
         )
       )`,
    )
      .bind(Math.min(free, size - CLIENT_CAP + 1))
      .run();
  }
  const client: McpClient = {
    id: randomToken(32),
    name: registration.name,
    redirectUris: registration.redirectUris,
  };
  await env.DB.prepare("INSERT INTO mcp_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)")
    .bind(client.id, client.name, JSON.stringify(client.redirectUris), new Date().toISOString())
    .run();
  return client;
}

export async function readMcpClient(env: Env, id: string): Promise<McpClient | null> {
  const row = await env.DB.prepare("SELECT id, name, redirect_uris FROM mcp_clients WHERE id = ?")
    .bind(id)
    .first<{ id: string; name: string; redirect_uris: string }>();
  if (!row) return null;
  let redirectUris: unknown;
  try {
    redirectUris = JSON.parse(row.redirect_uris);
  } catch {
    return null;
  }
  if (!Array.isArray(redirectUris) || redirectUris.some((item) => typeof item !== "string")) return null;
  return { id: row.id, name: row.name, redirectUris };
}

export async function saveAuthorizationCode(
  env: Env,
  input: { clientId: string; userId: string; redirectUri: string; challenge: string },
): Promise<string> {
  const now = new Date();
  await env.DB.prepare("DELETE FROM mcp_codes WHERE expires_at <= ?").bind(now.toISOString()).run();
  const code = randomToken(32);
  const expires = new Date(now.getTime() + CODE_SECONDS * 1000).toISOString();
  await env.DB.prepare(
    `INSERT INTO mcp_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(await hashToken(code), input.clientId, input.userId, input.redirectUri, input.challenge, expires)
    .run();
  return code;
}

export async function exchangeAuthorizationCode(
  env: Env,
  input: { code: string; clientId: string; redirectUri: string; verifier: string },
): Promise<IssuedGrant | { error: string }> {
  const row = await env.DB.prepare(
    `DELETE FROM mcp_codes WHERE code_hash = ? AND expires_at > ?
     RETURNING client_id, user_id, redirect_uri, code_challenge`,
  )
    .bind(await hashToken(input.code), new Date().toISOString())
    .first<{ client_id: string; user_id: string; redirect_uri: string; code_challenge: string }>();
  if (!row) return { error: "This authorization code is no longer valid." };
  if (row.client_id !== input.clientId || row.redirect_uri !== input.redirectUri) {
    return { error: "This authorization code is no longer valid." };
  }
  if (!(await pkceMatches(input.verifier, row.code_challenge))) {
    return { error: "The code verifier does not match." };
  }
  const user = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(row.user_id).first<{ id: string }>();
  if (!user) return { error: "This authorization code is no longer valid." };
  return issueGrant(env, row.client_id, row.user_id);
}

export async function refreshMcpGrant(
  env: Env,
  input: { refreshToken: string; clientId: string },
): Promise<IssuedGrant | { error: string }> {
  const row = await env.DB.prepare(
    `DELETE FROM mcp_grants WHERE refresh_hash = ? AND refresh_expires_at > ?
     RETURNING client_id, user_id`,
  )
    .bind(await hashToken(input.refreshToken), new Date().toISOString())
    .first<{ client_id: string; user_id: string }>();
  if (!row || row.client_id !== input.clientId) return { error: "This refresh token is no longer valid." };
  const user = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(row.user_id).first<{ id: string }>();
  if (!user) return { error: "This refresh token is no longer valid." };
  return issueGrant(env, row.client_id, row.user_id);
}

export async function userIdForAccessToken(env: Env, token: string): Promise<string | null> {
  const row = await env.DB.prepare(
    `SELECT g.user_id AS user_id
     FROM mcp_grants g
     JOIN users u ON u.id = g.user_id
     WHERE g.access_hash = ? AND g.access_expires_at > ?`,
  )
    .bind(await hashToken(token), new Date().toISOString())
    .first<{ user_id: string }>();
  return row?.user_id ?? null;
}

export async function revokeMcpToken(env: Env, token: string): Promise<void> {
  const hash = await hashToken(token);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM mcp_grants WHERE access_hash = ?").bind(hash),
    env.DB.prepare("DELETE FROM mcp_grants WHERE refresh_hash = ?").bind(hash),
  ]);
}

async function issueGrant(env: Env, clientId: string, userId: string): Promise<IssuedGrant> {
  const now = new Date();
  await env.DB.prepare("DELETE FROM mcp_grants WHERE refresh_expires_at <= ?").bind(now.toISOString()).run();
  const accessToken = randomToken(32);
  const refreshToken = randomToken(32);
  await env.DB.prepare(
    `INSERT INTO mcp_grants (
       id, client_id, user_id, access_hash, refresh_hash, access_expires_at, refresh_expires_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      clientId,
      userId,
      await hashToken(accessToken),
      await hashToken(refreshToken),
      new Date(now.getTime() + ACCESS_SECONDS * 1000).toISOString(),
      new Date(now.getTime() + REFRESH_SECONDS * 1000).toISOString(),
      now.toISOString(),
    )
    .run();
  return { accessToken, refreshToken, expiresIn: ACCESS_SECONDS };
}

function clientName(value: unknown): string {
  if (typeof value !== "string") return "External agent";
  const name = value.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 80);
  return name || "External agent";
}

function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "::1" || host.startsWith("127.");
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), "="));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}
