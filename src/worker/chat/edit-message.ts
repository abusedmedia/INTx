const MAX_MESSAGE_ID = 200;

/** A message id from an edit, or null when this send is a new message. */
export function editMessageId(value: unknown): string | null | { error: string } {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return { error: "Choose a message to edit." };
  const id = value.trim();
  if (id.length < 1 || id.length > MAX_MESSAGE_ID) return { error: "Choose a message to edit." };
  return id;
}

/** Messages before a user message, and that message through the end. */
export function cutAtUserMessage<T extends { id: string; role: string }>(
  messages: readonly T[],
  messageId: string,
): { before: T[]; from: T[] } | { error: string } {
  const index = messages.findIndex((message) => message.id === messageId);
  if (index < 0 || messages[index]?.role !== "user") return { error: "Choose a message to edit." };
  return { before: messages.slice(0, index), from: messages.slice(index) };
}

/** History the model sees for a send, and the rows an edit removes. */
export function editedHistory<T extends { id: string; role: string }>(
  messages: readonly T[],
  messageId: string | undefined,
): { history: T[]; dropIds: string[] } | { error: string } {
  if (!messageId) return { history: [...messages], dropIds: [] };
  const cut = cutAtUserMessage(messages, messageId);
  if ("error" in cut) return cut;
  return { history: cut.before, dropIds: cut.from.map((message) => message.id) };
}
