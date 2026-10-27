import { readCodeApp, type CodeApp } from "./read.ts";

const modules = import.meta.glob<{ default: unknown }>("./*/app.ts", { eager: true });

export function listCodeApps(): CodeApp[] {
  const apps = Object.values(modules)
    .map((mod) => readCodeApp(mod.default))
    .filter((app): app is CodeApp => app !== null);
  apps.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  return apps.filter((app) => {
    if (seen.has(app.id)) return false;
    seen.add(app.id);
    return true;
  });
}

export function getCodeApp(id: string): CodeApp | null {
  return listCodeApps().find((app) => app.id === id) ?? null;
}
