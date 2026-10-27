const AGENT_NAME_MAX = 80;
const FORK_SUFFIX = " fork";

export function forkAgentName(name: string): string {
  const base = name.trim();
  if (!base) return "fork";
  if (base.length + FORK_SUFFIX.length <= AGENT_NAME_MAX) return `${base}${FORK_SUFFIX}`;
  const trimmed = base.slice(0, AGENT_NAME_MAX - FORK_SUFFIX.length).trimEnd();
  if (!trimmed) return "fork";
  return `${trimmed}${FORK_SUFFIX}`;
}

/** Messages from the start of the chat through the chosen one. */
export function messagesThrough<T extends { id: string }>(
  messages: readonly T[],
  messageId: string,
): T[] | null {
  const index = messages.findIndex((message) => message.id === messageId);
  if (index < 0) return null;
  return messages.slice(0, index + 1);
}
