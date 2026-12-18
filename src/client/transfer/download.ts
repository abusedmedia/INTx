import { isExtensionContext } from "../extension-context";

export async function downloadExport(path: string, filename: string): Promise<void> {
  const response = await fetch(path);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Could not export.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function exportFileName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${cleaned || "export"}-bundle.intx.json`;
}

export function openImported(
  kind: "app" | "agent" | "workflow" | "tool" | "provider" | "model-catalog",
  id: string,
): void {
  if (kind === "model-catalog") {
    window.location.assign("/models");
    return;
  }
  if (kind === "provider") {
    const next = `/models?p=${encodeURIComponent(id)}`;
    if (isExtensionContext()) {
      window.location.assign(`${window.location.pathname}${window.location.search}#${next}`);
      return;
    }
    window.location.assign(next);
    return;
  }
  if (kind === "tool") {
    const next = `/tools?t=${encodeURIComponent(id)}`;
    if (isExtensionContext()) {
      window.location.assign(`${window.location.pathname}${window.location.search}#${next}`);
      return;
    }
    window.location.assign(next);
    return;
  }
  const path = kind === "agent" ? "/agents" : kind === "app" ? "/apps" : "/workflows";
  const key = kind === "agent" ? "a" : kind === "app" ? "i" : "w";
  const next = `${path}?${key}=${encodeURIComponent(id)}`;
  if (isExtensionContext()) {
    window.location.assign(`${window.location.pathname}${window.location.search}#${next}`);
    return;
  }
  window.location.assign(next);
}
