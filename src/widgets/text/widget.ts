export const TEXT_WIDGET = "text";

export type ChatWidgetSpec = {
  type: string;
  /** Label in the group editor. */
  label: string;
  /** One line injected into the system prompt with the other widgets. */
  instruction: string;
  /** "named" widgets are listed only when the turn names one. */
  when?: "always" | "named";
  /** Canonical content, or null when the value is not this widget. */
  acceptContent: (value: unknown) => unknown | null;
};

export const textWidget: ChatWidgetSpec = {
  type: TEXT_WIDGET,
  label: "Text",
  instruction:
    'type "text". content is GitHub flavored markdown. Ordinary sentences are valid markdown, and so are tables.',
  acceptContent(value: unknown): string | null {
    return typeof value === "string" ? value : null;
  },
};

export function textWidgetReply(content: string, maxLength: number): string {
  let next = content;
  let json = JSON.stringify({ type: TEXT_WIDGET, content: next });
  while (json.length > maxLength && next.length > 0) {
    const overflow = json.length - maxLength;
    next = next.slice(0, Math.max(0, next.length - overflow));
    json = JSON.stringify({ type: TEXT_WIDGET, content: next });
  }
  return json;
}
