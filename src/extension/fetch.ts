import { SESSION_HEADER } from "../session.ts";

const PATCHED = Symbol.for("intx.extension.fetch");

export function proxyUrl(origin: string, raw: string): string | null {
  if (raw.startsWith("/api/") || raw.startsWith("/auth/") || raw === "/api" || raw === "/auth") {
    return new URL(raw, origin).href;
  }
  try {
    const url = new URL(raw);
    if (url.origin !== origin) return null;
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return url.href;
  } catch {
    return null;
  }
  return null;
}

export function installDeploymentFetch(origin: string, readCookie: () => Promise<string | null>): void {
  const current = window.fetch as typeof window.fetch & { [PATCHED]?: boolean };
  if (current[PATCHED]) return;
  const native = current.bind(window);
  const patched = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const proxied = proxyUrl(origin, raw);
    if (!proxied) return native(input, init);
    const headers = new Headers(init?.headers);
    const session = await readCookie();
    if (session) headers.set(SESSION_HEADER, session);
    return native(proxied, { ...init, headers, credentials: "omit" });
  }) as typeof window.fetch & { [PATCHED]?: boolean };
  patched[PATCHED] = true;
  window.fetch = patched;
}
