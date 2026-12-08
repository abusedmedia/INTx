import { isToolEnabled, toolAgentClosed, toolPickerClosed } from "../../tools/select.ts";
import type { ToolCatalog } from "../tools/tools.ts";
import { CODE_PLUGIN_KEY, type ToolRef } from "./format.ts";

export type ToolCandidate = {
  key: string;
  pluginKey: string;
  name: string;
};

/** Enabled tools an import may attach. A match must be the only one with that plugin and name. */
export function resolveToolRef(
  ref: ToolRef,
  tools: readonly ToolCandidate[],
): { key: string } | { missing: true } | { ambiguous: true } {
  const pluginKey = ref.pluginKey.trim();
  const name = ref.name.trim();
  const same = tools.filter((tool) => tool.pluginKey === pluginKey && tool.name === name);
  if (same.length > 1) return { ambiguous: true };
  if (same.length === 1) return { key: same[0]!.key };
  if (pluginKey === CODE_PLUGIN_KEY) return { missing: true };
  const code = tools.filter((tool) => tool.pluginKey === CODE_PLUGIN_KEY && tool.name === name);
  if (code.length > 1) return { ambiguous: true };
  if (code.length === 1) return { key: code[0]!.key };
  return { missing: true };
}

export function toolCandidates(catalog: ToolCatalog): ToolCandidate[] {
  const tools: ToolCandidate[] = [];
  for (const plugin of catalog.tools) {
    if (!isToolEnabled(catalog.enabled, plugin.key)) continue;
    if (toolPickerClosed(plugin.key) || toolAgentClosed(plugin.key)) continue;
    const instance = catalog.instances.get(plugin.key);
    if (instance) {
      tools.push({ key: plugin.key, pluginKey: instance.pluginKey, name: plugin.name });
      continue;
    }
    if (catalog.crafted.has(plugin.key)) {
      tools.push({ key: plugin.key, pluginKey: CODE_PLUGIN_KEY, name: plugin.name });
    }
  }
  return tools;
}

export function describeCatalogTool(catalog: ToolCatalog, key: string): ToolRef | null {
  const plugin = catalog.tools.find((item) => item.key === key);
  const instance = catalog.instances.get(key);
  if (instance && plugin) return { pluginKey: instance.pluginKey, name: plugin.name };
  const orphan = catalog.orphans.find((item) => item.key === key);
  if (orphan) return { pluginKey: orphan.pluginKey, name: orphan.name };
  if (plugin && catalog.crafted.has(key)) return { pluginKey: CODE_PLUGIN_KEY, name: plugin.name };
  return null;
}
