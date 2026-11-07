import { AGENTS_KEY } from "../../tools/agents/tool.ts";

/** Function-exposed agents are offered only when INTx Agents is on this turn. */
export function mayCallAgents(plugins: readonly { key: string }[]): boolean {
  return plugins.some((plugin) => plugin.key === AGENTS_KEY);
}

/** An app calls other agents only when INTx Agents is one of its tools. */
export function offeredAgents<T>(tools: readonly { key: string }[], agents: readonly T[]): T[] {
  return mayCallAgents(tools) ? [...agents] : [];
}
