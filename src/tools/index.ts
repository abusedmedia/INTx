import type { ToolPlugin } from "./types.ts";
import { isToolKey } from "./select.ts";

const modules = import.meta.glob<{ default: ToolPlugin }>("./*/tool.ts", { eager: true });

export function listToolPlugins(): ToolPlugin[] {
  const plugins = Object.values(modules)
    .map((mod) => mod.default)
    .filter((plugin): plugin is ToolPlugin => Boolean(plugin) && isToolKey(plugin.key));
  plugins.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  const seen = new Set<string>();
  return plugins.filter((plugin) => {
    if (seen.has(plugin.key)) return false;
    seen.add(plugin.key);
    return true;
  });
}

export function getToolPlugin(key: string): ToolPlugin | null {
  return listToolPlugins().find((plugin) => plugin.key === key) ?? null;
}
