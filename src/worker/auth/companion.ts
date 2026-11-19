/** Native companion sign-in hands the Google session to a loopback or intx:// redirect once. */

export const COMPANION_REDIRECT_COOKIE = "intx_companion_redirect";
export const COMPANION_STATE_COOKIE = "intx_companion_state";

const MAX_REDIRECT = 200;
const MAX_STATE = 128;
const STATE_RE = /^[A-Za-z0-9_-]{8,128}$/;
const DENIED_SCHEMES = new Set(["javascript", "data", "file", "blob", "vbscript", "about"]);

export type CompanionLogin = {
  redirectUri: string;
  state: string;
};

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
}

/** Refuses anything except loopback http(s) or the intx custom scheme. */
export function companionRedirectError(value: string): string | null {
  if (!value || value.length > MAX_REDIRECT) return "Choose a companion redirect.";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Choose a companion redirect.";
  }
  if (url.username || url.password || url.hash) return "Choose a companion redirect.";
  const scheme = url.protocol.slice(0, -1).toLowerCase();
  if (DENIED_SCHEMES.has(scheme)) return "Choose a companion redirect.";
  if (scheme === "intx") {
    const host = url.hostname.toLowerCase();
    if (host !== "auth" && host !== "callback") return "Choose a companion redirect.";
    return null;
  }
  if (scheme === "http" || scheme === "https") {
    if (!isLoopbackHost(url.hostname)) return "Choose a companion redirect.";
    return null;
  }
  return "Choose a companion redirect.";
}

export function companionStateError(value: string): string | null {
  if (!STATE_RE.test(value)) return "Send a companion state.";
  if (value.length > MAX_STATE) return "Send a companion state.";
  return null;
}

export function readCompanionLogin(url: URL): CompanionLogin | { error: string } | null {
  const redirectUri = url.searchParams.get("redirect_uri")?.trim() ?? "";
  const state = url.searchParams.get("state")?.trim() ?? "";
  if (!redirectUri && !state) return null;
  if (!redirectUri || !state) return { error: "Send redirect_uri and state." };
  const redirectError = companionRedirectError(redirectUri);
  if (redirectError) return { error: redirectError };
  const stateError = companionStateError(state);
  if (stateError) return { error: stateError };
  return { redirectUri, state };
}

export function companionSuccessUrl(redirectUri: string, sessionId: string, state: string): string {
  const url = new URL(redirectUri);
  url.searchParams.set("session", sessionId);
  url.searchParams.set("state", state);
  return url.toString();
}

export function companionErrorUrl(redirectUri: string, state: string, error: string): string {
  const url = new URL(redirectUri);
  url.searchParams.set("error", error);
  url.searchParams.set("state", state);
  return url.toString();
}

export function safeCompanionRedirect(value: string | undefined): string | null {
  if (!value) return null;
  return companionRedirectError(value) ? null : value;
}

export function safeCompanionState(value: string | undefined): string | null {
  if (!value) return null;
  return companionStateError(value) ? null : value;
}
