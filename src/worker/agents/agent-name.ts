export function agentObjectName(ownerId: string, agentId: string, userId = ownerId): string {
  if (!userId || userId === ownerId) return `${ownerId}:${agentId}`;
  return `${ownerId}:${agentId}:${userId}`;
}

export function parseAgentObjectName(
  name: string,
): { ownerId: string; agentId: string; userId: string } | null {
  const parts = name.split(":");
  if (parts.length === 2 && parts[0] && parts[1]) {
    return { ownerId: parts[0], agentId: parts[1], userId: parts[0] };
  }
  if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    return { ownerId: parts[0], agentId: parts[1], userId: parts[2] };
  }
  return null;
}
