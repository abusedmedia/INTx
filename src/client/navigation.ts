import type { MouseEvent } from "react";
import { extensionSectionTarget, isExtensionContext } from "./extension-context.ts";

export function clickLeavesDocument(event: {
  button: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): boolean {
  return event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

/** History entry for a same-document section change, or null when the path stays. */
export function nextDocumentUrl(currentHref: string, href: string): string | null {
  const current = new URL(currentHref);
  const next = new URL(href, current);
  if (next.origin !== current.origin) return null;
  if (next.pathname === current.pathname) return null;
  return `${next.pathname}${next.search}${next.hash}`;
}

export function followSectionLink(event: MouseEvent<HTMLAnchorElement>): void {
  if (isExtensionContext()) {
    event.preventDefault();
    if (clickLeavesDocument(event)) return;
    const targetAttr = event.currentTarget.target;
    if (targetAttr && targetAttr !== "_self") return;
    const href = event.currentTarget.getAttribute("href") ?? "";
    const target = extensionSectionTarget(
      window.location.pathname,
      window.location.search,
      window.location.hash,
      href,
    );
    if (!target) return;
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
    return;
  }
  if (clickLeavesDocument(event)) return;
  const targetAttr = event.currentTarget.target;
  if (targetAttr && targetAttr !== "_self") return;
  const target = nextDocumentUrl(window.location.href, event.currentTarget.href);
  if (!target) {
    const next = new URL(event.currentTarget.href, window.location.href);
    if (next.origin === window.location.origin && next.pathname === window.location.pathname) {
      event.preventDefault();
    }
    return;
  }
  event.preventDefault();
  window.history.pushState({}, "", target);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
