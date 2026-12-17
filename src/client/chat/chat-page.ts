import type { ChatMessage } from "./ChatPanel";

/** Matches the worker chat page size. Kept here so the client does not import Worker modules. */
export const CHAT_PAGE_SIZE = 10;
/** Extra messages added to each successive Load older request. */
export const CHAT_OLDER_PAGE_STEP = 5;
/** Matches the worker page cap. */
export const CHAT_PAGE_MAX = 100;

/** How many older messages to fetch on the nth Load older click (0-based). */
export function olderChatPageSize(loadIndex: number): number {
  const n = Math.max(0, Math.floor(loadIndex));
  return Math.min(CHAT_PAGE_MAX, CHAT_PAGE_SIZE + n * CHAT_OLDER_PAGE_STEP);
}

/** Keeps older loaded messages and replaces the overlapping tail with the latest page. */
export function mergeChatTail(existing: ChatMessage[], page: ChatMessage[]): ChatMessage[] {
  if (page.length === 0) return [];
  const anchor = page[0]!;
  const idx = existing.findIndex((message) => message.id === anchor.id);
  if (idx >= 0) return [...existing.slice(0, idx), ...page];

  const solid = existing.filter((message) => !message.id.startsWith("pending-"));
  const solidIdx = solid.findIndex((message) => message.id === anchor.id);
  if (solidIdx >= 0) return [...solid.slice(0, solidIdx), ...page];

  const older = existing.filter(
    (message) =>
      !message.id.startsWith("pending-") &&
      (message.createdAt < anchor.createdAt ||
        (message.createdAt === anchor.createdAt && message.id < anchor.id)),
  );
  return [...older, ...page];
}

/** Whether older messages remain above the loaded window after a tail merge. */
export function mergeChatHasMore(
  existing: ChatMessage[],
  page: ChatMessage[],
  pageHasMore: boolean,
  previousHasMore: boolean,
): boolean {
  if (page.length === 0) return false;
  const anchorId = page[0]!.id;
  const idx = existing.findIndex((message) => message.id === anchorId);
  if (idx > 0) return previousHasMore;
  if (idx === 0) return pageHasMore;

  const solid = existing.filter((message) => !message.id.startsWith("pending-"));
  if (solid.some((message) => message.id === anchorId)) return previousHasMore;

  const older = existing.filter((message) => {
    const anchor = page[0]!;
    return (
      message.createdAt < anchor.createdAt ||
      (message.createdAt === anchor.createdAt && message.id < anchor.id)
    );
  });
  if (older.length > 0) return previousHasMore;
  return pageHasMore;
}

/** Prepends an older page without duplicating ids already loaded. */
export function prependChatPage(existing: ChatMessage[], page: ChatMessage[]): ChatMessage[] {
  if (page.length === 0) return existing;
  const seen = new Set(existing.map((message) => message.id));
  const older = page.filter((message) => !seen.has(message.id));
  return [...older, ...existing];
}

export function chatTailChanged(previous: ChatMessage[], page: ChatMessage[]): boolean {
  if (page.length === 0) return previous.length > 0;
  const lastPrevious = previous[previous.length - 1];
  const lastNext = page[page.length - 1];
  return (
    lastPrevious?.id !== lastNext?.id ||
    lastPrevious?.content !== lastNext?.content ||
    lastPrevious?.thought !== lastNext?.thought ||
    JSON.stringify(lastPrevious?.steps ?? []) !== JSON.stringify(lastNext?.steps ?? [])
  );
}
