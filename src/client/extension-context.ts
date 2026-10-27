import { EXTENSION_SESSION } from "../extension/origin.ts";

const extension = { active: false };

export { EXTENSION_SESSION };

export function enableExtensionContext(): void {
  extension.active = true;
}

export function isExtensionContext(): boolean {
  return extension.active;
}

export function appLocationFromHash(hash: string): { pathname: string; search: string } {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw.startsWith("/")) return { pathname: "/agents", search: "" };
  try {
    const url = new URL(raw, "https://intx.local");
    return { pathname: url.pathname, search: url.search };
  } catch {
    return { pathname: "/agents", search: "" };
  }
}

export function readAppLocation(
  loc: { pathname: string; search: string; hash: string } = window.location,
): { pathname: string; search: string } {
  if (!extension.active) return { pathname: loc.pathname, search: loc.search };
  return appLocationFromHash(loc.hash);
}

/** Panel URL for a section click, or null when the section is already showing. */
export function extensionSectionTarget(
  panelPath: string,
  panelSearch: string,
  currentHash: string,
  href: string,
): string | null {
  if (!href.startsWith("/")) return null;
  const current = appLocationFromHash(currentHash);
  const next = new URL(href, "https://intx.local");
  if (next.pathname === current.pathname) return null;
  return `${panelPath}${panelSearch}#${next.pathname}${next.search}`;
}

export function updateAppSearch(expectedPath: string, apply: (url: URL) => void): void {
  const current = readAppLocation();
  if (current.pathname !== expectedPath) return;
  const url = new URL(`${current.pathname}${current.search}`, "https://intx.local");
  apply(url);
  const next = `${url.pathname}${url.search}`;
  if (next === `${current.pathname}${current.search}`) return;
  commitAppPath(next, "replace");
}

function commitAppPath(path: string, mode: "push" | "replace"): void {
  const write =
    mode === "push" ? window.history.pushState.bind(window.history) : window.history.replaceState.bind(window.history);
  if (!extension.active) {
    write({}, "", `${path}${window.location.hash}`);
    return;
  }
  write({}, "", `${window.location.pathname}${window.location.search}#${path}`);
}
