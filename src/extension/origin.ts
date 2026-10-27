export const SESSION_COOKIE = "intx_session";
export const EXTENSION_SESSION = "intx-session";

export function deploymentOrigin(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:") return url.origin;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol === "http:" && local) return url.origin;
  return null;
}

export function cookieMatchesHost(domain: string, origin: string): boolean {
  const host = new URL(origin).hostname.toLowerCase();
  const site = domain.replace(/^\./, "").toLowerCase();
  return host === site || host.endsWith(`.${site}`);
}
