export const SESSION_HEADER = "x-intx-session";

const SESSION_ID = /^[A-Za-z0-9_-]{20,128}$/;

/** The browser cookie wins. The header is the same session, sent by the extension panel. */
export function readSessionId(cookie: string | undefined, header: string | undefined): string | null {
  if (cookie) return cookie;
  const value = header?.trim() ?? "";
  if (!SESSION_ID.test(value)) return null;
  return value;
}
