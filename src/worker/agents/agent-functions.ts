/** Selected agents are offered from the Agents checklist, not from a tool gate. */
export function selectConfiguredAgents<T>(
  agents: readonly T[],
  configured: boolean,
  selectedIds: readonly string[],
  idOf: (agent: T) => string,
): T[] {
  if (!configured) return [];
  const chosen = new Set(selectedIds);
  return agents.filter((agent) => chosen.has(idOf(agent)));
}
