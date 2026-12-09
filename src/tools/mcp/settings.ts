import { accountMode } from "../connection.ts";
import { isSecretName, prefixedBinding, readRequestUrl } from "../instance-settings.ts";
import type { ToolSettingValue, ToolSettingsMode } from "../types.ts";
import { readOauthClientId } from "./oauth.ts";
import { MCP_SECRET_PREFIX } from "./key.ts";

export function acceptMcpSettings(
  values: Record<string, ToolSettingValue>,
  mode: ToolSettingsMode,
): { values: Record<string, ToolSettingValue> } | { error: string } {
  const url = typeof values.url === "string" ? values.url.trim() : "";
  const token = typeof values.token === "string" ? values.token.trim() : "";
  const oauthClientId = typeof values.oauth_client_id === "string" ? values.oauth_client_id.trim() : "";
  const oauthClientSecret = typeof values.oauth_client_secret === "string" ? values.oauth_client_secret.trim() : "";
  const account = accountMode(values, "shared");
  if (!url) {
    if (mode === "enable") return { error: "Enter the server URL." };
    return { values: { url: "", token, oauth_client_id: oauthClientId, oauth_client_secret: oauthClientSecret, account } };
  }
  const read = readRequestUrl(url);
  if ("error" in read) return read;
  if (read.names.length > 0) return { error: "The server URL stays fixed." };
  return { values: { url: read.url, token, oauth_client_id: oauthClientId, oauth_client_secret: oauthClientSecret, account } };
}

export function mcpOauthClientId(env: object, stored: string): string {
  return resolveMcpOauthCredential(env, stored);
}

export function mcpOauthClientSecret(env: object, name: string): string {
  return resolveMcpOauthCredential(env, name);
}

function resolveMcpOauthCredential(env: object, stored: string): string {
  const trimmed = stored.trim();
  if (!trimmed) return "";
  if (isSecretName(trimmed, MCP_SECRET_PREFIX)) {
    const value = prefixedBinding(env, trimmed, MCP_SECRET_PREFIX);
    if (typeof value !== "string") return "";
    return readOauthClientId(value);
  }
  return readOauthClientId(trimmed);
}

/** The bearer token stays on the Worker. The URL is the one saved on the server. */
export function mcpAuth(
  env: object,
  values: Record<string, ToolSettingValue>,
): { url: string; token: string } | { error: string } {
  const url = typeof values.url === "string" ? values.url.trim() : "";
  if (!url) return { error: "Enter the server URL." };
  const read = readRequestUrl(url);
  if ("error" in read || read.names.length > 0) return { error: "Enter the server URL." };
  const name = typeof values.token === "string" ? values.token.trim() : "";
  if (!name) return { url: read.url, token: "" };
  const value = prefixedBinding(env, name, MCP_SECRET_PREFIX);
  if (typeof value !== "string") return { error: "The MCP secret is not set on the Worker." };
  const token = bearerValue(value);
  if (!token) return { error: "The MCP secret is not set on the Worker." };
  return { url: read.url, token };
}

export function bearerHeader(token: string): string | null {
  if (!token) return null;
  return `Bearer ${token}`;
}

function bearerValue(value: string): string | null {
  const trimmed = value.trim().replace(/^Bearer\s+/i, "").trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) return null;
  return trimmed;
}
