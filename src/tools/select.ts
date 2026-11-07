import { AGENTS_KEY } from "./agents/tool.ts";
import { INTERFACE_STORE_KEY } from "./interface-store/tool.ts";

const TOOL_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const MCP_CLOSED = new Set<string>([AGENTS_KEY, INTERFACE_STORE_KEY]);
const AGENT_CLOSED = new Set<string>([INTERFACE_STORE_KEY]);

/** INTx Store and INTx Agents stay inside a signed-in call. */
export function toolMcpClosed(key: string): boolean {
  return MCP_CLOSED.has(key);
}

/** INTx Store is for apps. Agents use their private database instead. */
export function toolAgentClosed(key: string): boolean {
  return AGENT_CLOSED.has(key);
}

export function isToolKey(value: string): boolean {
  return TOOL_KEY.test(value);
}

export function isToolEnabled(enabled: ReadonlyMap<string, boolean>, key: string): boolean {
  return enabled.get(key) ?? true;
}

/** A function trigger adds an enabled tool that this agent has not checked. */
export function includeFunctionTools<T extends { key: string }>(
  selected: readonly T[],
  plugins: readonly T[],
  enabled: ReadonlyMap<string, boolean>,
  functionKeys: ReadonlySet<string>,
): T[] {
  if (functionKeys.size === 0) return [...selected];
  const seen = new Set(selected.map((plugin) => plugin.key));
  const extra = plugins.filter(
    (plugin) =>
      functionKeys.has(plugin.key) &&
      !seen.has(plugin.key) &&
      isToolKey(plugin.key) &&
      isToolEnabled(enabled, plugin.key),
  );
  return [...selected, ...extra];
}

/** An agent or app that has never saved a tool selection calls none of them. */
export function selectAgentTools<T extends { key: string }>(
  plugins: readonly T[],
  enabled: ReadonlyMap<string, boolean>,
  configured: boolean,
  selectedKeys: readonly string[],
): T[] {
  const offered = plugins.filter((plugin) => isToolKey(plugin.key) && isToolEnabled(enabled, plugin.key));
  if (!configured) return [];
  const chosen = new Set(selectedKeys);
  return offered.filter((plugin) => chosen.has(plugin.key));
}
