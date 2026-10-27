export function agentObjectName(ownerId: string, agentId: string): string {
  return `${ownerId}:${agentId}`;
}

export function parseAgentObjectName(name: string): { ownerId: string; agentId: string } | null {
  const splitAt = name.indexOf(":");
  if (splitAt < 1 || splitAt === name.length - 1) return null;
  return { ownerId: name.slice(0, splitAt), agentId: name.slice(splitAt + 1) };
}
