import { parseRequestUrl } from "../request-url.ts";

const SCOPE = /^[A-Za-z0-9._:~/-]{1,128}$/;
const TOKEN_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+/;
const TOOL_KEY = /^[a-z][a-z0-9_]{0,63}$/;

export const OAUTH_RETURN: Record<string, string> = {
  denied: "The server did not sign in.",
  failed: "The server could not be signed in.",
  state: "Start the connection again.",
  editing: "Editing is not open for Tools.",
};

export type McpOauthState = "off" | "bearer" | "connected" | "required";

export type ProtectedResource = {
  resource: string;
  authorizationServer: string;
  scopes: string[];
};

export type AuthServer = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string | null;
  clientIdMetadata: boolean;
  scopes: string[];
};

/** The MCP resource identity, without a query or fragment. */
export function canonicalUrl(value: string): string | null {
  let raw: URL;
  try {
    raw = new URL(value);
  } catch {
    return null;
  }
  if (raw.hash || raw.username || raw.password) return null;
  const parsed = parseRequestUrl(value);
  if (!parsed) return null;
  const url = new URL(parsed);
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
  url.search = "";
  url.hash = "";
  return url.href;
}

/** Issuer identifier with no query, fragment, or trailing slash. */
export function issuerUrl(value: string): string | null {
  let raw: URL;
  try {
    raw = new URL(value);
  } catch {
    return null;
  }
  if (raw.search || raw.hash || raw.username || raw.password) return null;
  const canonical = canonicalUrl(value);
  if (!canonical) return null;
  const url = new URL(canonical);
  const path = url.pathname === "/" ? "" : url.pathname;
  return `${url.origin}${path}`;
}

export function metadataCandidates(
  serverUrl: string,
  header: string | null,
): { urls: string[] } | { error: string } {
  const server = canonicalUrl(serverUrl);
  if (!server) return { error: "Enter the server URL." };
  const origin = new URL(server).origin;
  const fromHeader = resourceMetadataUrl(header);
  if (fromHeader) {
    if (new URL(fromHeader).origin !== origin) return { error: "The MCP server did not describe its sign-in." };
    return { urls: [fromHeader] };
  }
  const path = new URL(server).pathname;
  const suffix = path === "/" ? "" : path;
  const root = `${origin}/.well-known/oauth-protected-resource`;
  const urls = [`${root}${suffix}`];
  if (suffix) urls.push(root);
  return { urls };
}

export function authorizationServerMetadataUrls(issuer: string): string[] | null {
  const normalized = issuerUrl(issuer);
  if (!normalized) return null;
  const url = new URL(normalized);
  const path = url.pathname === "/" ? "" : url.pathname;
  if (!path) {
    return [
      `${url.origin}/.well-known/oauth-authorization-server`,
      `${url.origin}/.well-known/openid-configuration`,
    ];
  }
  return [
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}${path}/.well-known/openid-configuration`,
  ];
}

export function resourceMetadataUrl(header: string | null): string | null {
  const value = bearerParams(header)?.resource_metadata;
  if (!value || value.includes("#") || value.includes("?")) return null;
  return parseRequestUrl(value);
}

export function challengeScope(header: string | null): string | null {
  const scope = bearerParams(header)?.scope?.trim() ?? "";
  return scope || null;
}

export function readProtectedResource(
  value: unknown,
  serverUrl: string,
): ProtectedResource | { error: string } {
  const record = objectOf(value);
  if (!record) return { error: "The MCP server did not describe its sign-in." };
  const resource = typeof record.resource === "string" ? canonicalUrl(record.resource) : null;
  const expected = canonicalUrl(serverUrl);
  if (!resource || !expected || resource !== expected) return { error: "This server described a different address." };
  const listed = Array.isArray(record.authorization_servers) ? record.authorization_servers.slice(0, 4) : [];
  let authorizationServer = "";
  for (const item of listed) {
    if (typeof item !== "string") continue;
    const issuer = issuerUrl(item);
    if (issuer) {
      authorizationServer = issuer;
      break;
    }
  }
  if (!authorizationServer) return { error: "The MCP server did not describe its sign-in." };
  return { resource, authorizationServer, scopes: scopeList(record.scopes_supported) };
}

export function readAuthorizationServer(value: unknown, issuer: string): AuthServer | { error: string } {
  const record = objectOf(value);
  if (!record) return { error: "The sign-in server did not describe itself." };
  const stated = typeof record.issuer === "string" ? issuerUrl(record.issuer) : null;
  const expected = issuerUrl(issuer);
  if (!stated || !expected || stated !== expected) return { error: "The sign-in server did not describe itself." };
  const methods = record.code_challenge_methods_supported;
  if (!Array.isArray(methods) || !methods.includes("S256")) return { error: "This server does not support PKCE." };
  const authorizationEndpoint = signInEndpoint(record.authorization_endpoint);
  const tokenEndpoint = endpointOn(record.token_endpoint, stated);
  if (!authorizationEndpoint || !tokenEndpoint) return { error: "The sign-in server did not describe itself." };
  const registration =
    typeof record.registration_endpoint === "string" ? endpointOn(record.registration_endpoint, stated) : null;
  return {
    issuer: stated,
    authorizationEndpoint,
    tokenEndpoint,
    registrationEndpoint: registration,
    clientIdMetadata: record.client_id_metadata_document_supported === true,
    scopes: scopeList(record.scopes_supported),
  };
}

/** A public https deployment prefers a client metadata document. Localhost uses dynamic registration. */
export function clientRegistrationPlan(
  origin: string,
  server: Pick<AuthServer, "clientIdMetadata" | "registrationEndpoint">,
): "metadata" | "dynamic" | { error: string } {
  if (origin.startsWith("https://") && server.clientIdMetadata) return "metadata";
  if (server.registrationEndpoint) return "dynamic";
  if (server.clientIdMetadata) return "metadata";
  return {
    error:
      "This server does not register clients automatically. Enter an OAuth client ID in Settings and register this deployment's callback URL on the server.",
  };
}

export function readOauthClientId(value: unknown): string {
  const id = typeof value === "string" ? value.trim() : "";
  if (!id || id.length > 512 || /[\s\u0000-\u001f\u007f]/.test(id)) return "";
  return id;
}

export function oauthScope(
  challenge: string | null,
  resourceScopes: readonly string[],
  serverScopes: readonly string[],
): string {
  const challenged = (challenge ?? "").split(/\s+/).filter((item) => SCOPE.test(item));
  const base = (challenged.length > 0 ? challenged : resourceScopes.filter((item) => SCOPE.test(item))).slice(0, 16);
  const scopes = [...base];
  if (serverScopes.includes("offline_access") && !scopes.includes("offline_access") && scopes.length < 16) {
    scopes.push("offline_access");
  }
  return scopes.join(" ");
}

export function mcpClientDocument(origin: string): {
  url: string;
  redirectUri: string;
  document: Record<string, string | string[]>;
} {
  const url = new URL("/oauth/mcp-client", origin).href;
  const redirectUri = new URL("/oauth/mcp/callback", origin).href;
  return {
    url,
    redirectUri,
    document: {
      client_id: url,
      client_name: "INTx",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
  };
}

export function readRegistration(
  value: unknown,
  redirectUri: string,
): { clientId: string; clientSecret: string } | { error: string } {
  const record = objectOf(value);
  if (!record || record.error) return { error: "The sign-in server did not register this client." };
  const clientId = typeof record.client_id === "string" ? record.client_id.trim() : "";
  if (!clientId || clientId.length > 512 || /[\s\u0000-\u001f\u007f]/.test(clientId)) {
    return { error: "The sign-in server did not register this client." };
  }
  if (Array.isArray(record.redirect_uris) && !record.redirect_uris.includes(redirectUri)) {
    return { error: "The sign-in server did not register this client." };
  }
  const secret = typeof record.client_secret === "string" ? record.client_secret : "";
  if (secret && (secret.length > 512 || /[\s\u0000-\u001f\u007f]/.test(secret))) {
    return { error: "The sign-in server did not register this client." };
  }
  return { clientId, clientSecret: secret };
}

export function readToken(
  value: unknown,
): { accessToken: string; refreshToken: string; expiresIn: number } | { error: string } {
  const record = objectOf(value);
  if (!record || record.error) return { error: "The authorization server refused the sign-in." };
  const type = typeof record.token_type === "string" ? record.token_type : "Bearer";
  if (type.toLowerCase() !== "bearer") return { error: "The authorization server refused the sign-in." };
  const accessToken = cleanToken(record.access_token);
  if (!accessToken) return { error: "The authorization server refused the sign-in." };
  const refreshToken = cleanToken(record.refresh_token);
  return { accessToken, refreshToken: refreshToken ?? "", expiresIn: expiresIn(record.expires_in) };
}

export function oauthTokenErrorMessage(value: unknown, status: number): string {
  const record = objectOf(value);
  if (record) {
    const code = typeof record.error === "string" ? record.error.trim() : "";
    const desc = typeof record.error_description === "string" ? sanitizeOauthDetail(record.error_description) : "";
    if (code && desc) return `The authorization server returned ${code}: ${desc}`;
    if (desc) return desc;
    if (code) return `The authorization server returned ${code}.`;
  }
  if (status === 400 || status === 401 || status === 403) return "The authorization server refused the sign-in.";
  return `The authorization server returned ${status}.`;
}

export function sanitizeOauthDetail(value: string): string {
  const trimmed = value.trim().replace(/[\r\n\t]+/g, " ");
  if (!trimmed || trimmed.length > 240) return trimmed.slice(0, 240);
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return "";
  return trimmed;
}

export function authorizationRequest(input: {
  endpoint: string;
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
  resource: string;
  scope: string;
}): string | null {
  const parsed = parseRequestUrl(input.endpoint);
  if (!parsed) return null;
  const url = new URL(parsed);
  if (url.hash) return null;
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", input.state);
  url.searchParams.set("resource", input.resource);
  if (input.scope) url.searchParams.set("scope", input.scope);
  return url.href;
}

export async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const verifier = base64Url(bytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

export function toolsReturnPath(
  toolKey: string | null,
  result: "ok" | keyof typeof OAUTH_RETURN,
  detail?: string,
): string {
  const params = new URLSearchParams();
  if (toolKey && TOOL_KEY.test(toolKey)) params.set("t", toolKey);
  if (result !== "ok") params.set("oauth", result);
  const note = sanitizeOauthDetail(detail ?? "");
  if (note) params.set("oauth_detail", note);
  const query = params.toString();
  return query ? `/tools?${query}` : "/tools";
}

export function safeBrowserUrl(value: string): string | null {
  const parsed = parseRequestUrl(value);
  if (!parsed) return null;
  const url = new URL(parsed);
  if (url.hash) return null;
  return url.href;
}

function signInEndpoint(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parsed = parseRequestUrl(value);
  if (!parsed) return null;
  const url = new URL(parsed);
  if (url.hash || url.username || url.password) return null;
  if (url.protocol === "https:") return url.href;
  if (url.protocol !== "http:") return null;
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return url.href;
  return null;
}

function endpointOn(value: unknown, issuer: string): string | null {
  if (typeof value !== "string") return null;
  const parsed = parseRequestUrl(value);
  if (!parsed) return null;
  const url = new URL(parsed);
  if (url.hash) return null;
  let base: URL;
  try {
    base = new URL(issuer);
  } catch {
    return null;
  }
  if (url.origin !== base.origin) return null;
  return url.href;
}

function scopeList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const scopes: string[] = [];
  for (const item of value) {
    if (scopes.length >= 16) break;
    if (typeof item !== "string" || !SCOPE.test(item) || scopes.includes(item)) continue;
    scopes.push(item);
  }
  return scopes;
}

function expiresIn(value: unknown): number {
  let seconds = 3600;
  if (typeof value === "number" && Number.isFinite(value)) seconds = value;
  if (typeof value === "string" && /^\d+$/.test(value)) seconds = Number(value);
  if (seconds < 60) return 60;
  if (seconds > 60 * 60 * 24 * 365) return 60 * 60 * 24 * 365;
  return Math.floor(seconds);
}

function cleanToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.trim();
  if (!token || token.length > 8192 || /[\s\u0000-\u001f\u007f]/.test(token)) return null;
  return token;
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function bearerParams(header: string | null): Record<string, string> | null {
  if (!header) return null;
  for (const challenge of splitChallenges(header)) {
    const match = /^([!#$%&'*+\-.^_`|~0-9A-Za-z]+)(?:\s+([\s\S]*))?$/.exec(challenge.trim());
    if (!match || match[1]?.toLowerCase() !== "bearer") continue;
    const params = parseParams(match[2] ?? "");
    if (params.resource_metadata || params.scope) return params;
  }
  return null;
}

function splitChallenges(header: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let quote = false;
  let escape = false;
  for (let index = 0; index < header.length; index += 1) {
    const char = header[index] ?? "";
    if (quote) {
      if (escape) {
        escape = false;
        continue;
      }
      if (char === "\\") {
        escape = true;
        continue;
      }
      if (char === '"') quote = false;
      continue;
    }
    if (char === '"') {
      quote = true;
      continue;
    }
    if (char !== ",") continue;
    const rest = header.slice(index + 1).trimStart();
    const name = TOKEN_NAME.exec(rest);
    if (!name) continue;
    const after = rest.slice(name[0].length).trimStart();
    if (after.startsWith("=")) continue;
    parts.push(header.slice(start, index));
    start = index + 1;
  }
  parts.push(header.slice(start));
  return parts;
}

function parseParams(input: string): Record<string, string> {
  const params: Record<string, string> = {};
  let index = 0;
  while (index < input.length) {
    while (index < input.length && (input[index] === " " || input[index] === ",")) index += 1;
    const name = TOKEN_NAME.exec(input.slice(index));
    if (!name) break;
    index += name[0].length;
    while (index < input.length && input[index] === " ") index += 1;
    if (input[index] !== "=") break;
    index += 1;
    while (index < input.length && input[index] === " ") index += 1;
    let value = "";
    if (input[index] === '"') {
      index += 1;
      let escape = false;
      while (index < input.length) {
        const char = input[index] ?? "";
        index += 1;
        if (escape) {
          value += char;
          escape = false;
          continue;
        }
        if (char === "\\") {
          escape = true;
          continue;
        }
        if (char === '"') break;
        value += char;
      }
    } else {
      const start = index;
      while (index < input.length && input[index] !== " " && input[index] !== ",") index += 1;
      value = input.slice(start, index);
    }
    params[name[0].toLowerCase()] = value;
  }
  return params;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
