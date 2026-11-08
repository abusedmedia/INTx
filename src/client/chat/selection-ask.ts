export const SELECTION_ASK_POPUP = { width: 240, height: 78 };

export function askAboutSelection(prompt: string, selected: string): string {
  const question = prompt.trim();
  const quote = selected.trim();
  if (!question || !quote) return "";
  return `${question}\n\n"${quote}"`;
}

export function selectionAskAnchor(
  rect: { left: number; top: number; bottom: number },
  frame: { width: number; height: number },
  popup: { width: number; height: number } = SELECTION_ASK_POPUP,
): { left: number; top: number } {
  const margin = 8;
  const gap = 6;
  const maxLeft = Math.max(margin, frame.width - popup.width - margin);
  const left = Math.min(Math.max(rect.left, margin), maxLeft);
  const below = rect.bottom + gap;
  const top =
    below + popup.height <= frame.height - margin ? below : Math.max(margin, rect.top - popup.height - gap);
  return { left, top };
}

export function readSelectionAsk(
  root: HTMLElement,
  selection: Selection | null,
): { text: string; rect: { left: number; top: number; bottom: number } } | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const range = selection.getRangeAt(0);
  if (inField(range.startContainer) || inField(range.endContainer)) return null;
  const start = askHost(range.startContainer);
  const end = askHost(range.endContainer);
  if (!start || start !== end || !root.contains(start)) return null;
  const rect = range.getBoundingClientRect();
  return { text, rect: { left: rect.left, top: rect.top, bottom: rect.bottom } };
}

function askHost(node: Node): HTMLElement | null {
  const el = node instanceof Element ? node : node.parentElement;
  const host = el?.closest("[data-selection-ask]");
  return host instanceof HTMLElement ? host : null;
}

function inField(node: Node): boolean {
  const el = node instanceof Element ? node : node.parentElement;
  return Boolean(el?.closest("input, textarea, [contenteditable='true']"));
}
