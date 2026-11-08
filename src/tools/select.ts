import { AGENTS_KEY } from "./agents/tool.ts";
import { INTERFACE_STORE_KEY } from "./interface-store/tool.ts";

const TOOL_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const PRIVATE_KEYS = new Set<string>([AGENTS_KEY, INTERFACE_STORE_KEY]);
const MCP_CLOSED = PRIVATE_KEYS;
const AGENT_CLOSED = PRIVATE_KEYS;

/** INTx Store and INTx Agents stay inside a signed-in call. */
export function toolMcpClosed(key: string): boolean {
  return MCP_CLOSED.has(key);
}

/** Private tools are not offered on an agent turn or in its Tools checklist. */
export function toolAgentClosed(key: string): boolean {
  return AGENT_CLOSED.has(key);
}

/** Private tools stay off the Tools page and off agent and app Tools checklists. */
export function toolPickerClosed(key: string): boolean {
  return PRIVATE_KEYS.has(key);
}

export function isToolKey(value: string): boolean {
  return TOOL_KEY.test(value);
}

export function isToolEnabled(enabled: ReadonlyMap<string, boolean>, key: string): boolean {
  return enabled.get(key) ?? true;
}

/** An agent or app that has never saved a tool selection calls none of them. */
export function selectAgentTools<T extends { key: string }>(
  plugins: readonly T[],
  enabled: ReadonlyMap<string, boolean>,
  configured: boolean,
  selectedKeys: readonly string[],
): T[] {
  const offered = plugins.filter(
    (plugin) =>
      isToolKey(plugin.key) &&
      !toolPickerClosed(plugin.key) &&
      isToolEnabled(enabled, plugin.key),
  );
  if (!configured) return [];
  const chosen = new Set(selectedKeys);
  return offered.filter((plugin) => chosen.has(plugin.key));
}
