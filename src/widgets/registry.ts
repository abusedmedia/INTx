import { matchResponseObject, type ResponseField } from "../response-model.ts";
import { choiceReplyFor } from "./choice.ts";
import { interfaceWidget, LEGACY_INTERFACE_WIDGET } from "./interface/widget.ts";
import { selectionPlainText } from "./selection/model.ts";
import { SELECTION_WIDGET, selectionWidgetJson, selectionWidgetPrompt } from "./selection/widget.ts";
import { SELECT_WIDGET, selectWidgetJson, selectWidgetPrompt } from "./select/widget.ts";
import { tasksPlainText } from "./tasks/model.ts";
import { TASKS_WIDGET, tasksWidget } from "./tasks/widget.ts";
import { CONNECT_WIDGET, connectWidget } from "./connect/widget.ts";
import { TEXT_WIDGET, textWidget, textWidgetReply, type ChatWidgetSpec } from "./text/widget.ts";

export { textWidgetReply, type ChatWidgetSpec };

/** Add a widget here so a reply of that type can be stored. */
export const chatWidgets: ChatWidgetSpec[] = [textWidget, interfaceWidget, tasksWidget, connectWidget];

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

export type WidgetReply = {
  type: string;
  content: unknown;
  input?: Record<string, unknown>;
};

/** Selection and select shapes for a builder that keeps its own reply format. */
export function choiceWidgetPrompt(): string {
  return [...selectionWidgetPrompt, ...selectWidgetPrompt].join("\n");
}

export function widgetPrompt(options?: { named?: boolean; types?: readonly string[]; choices?: boolean }): string {
  const allowed = options?.types ? new Set(options.types) : null;
  const widgets = chatWidgets.filter((widget) => {
    if (widget.type !== TEXT_WIDGET && allowed && !allowed.has(widget.type)) return false;
    return widget.when !== "named" || options?.named;
  });
  const shape = options?.named
    ? 'The object has "type" and "content". When an app lists an input, that reply may also have "input".'
    : 'The object has "type" and "content" and no other fields.';
  const choices = options?.choices !== false;
  return [
    "Your final reply is one JSON object and nothing else. Do not wrap it in markdown.",
    shape,
    "Use one of these types only. Do not invent other types, other top-level keys, or a free-form JSON object in place of a widget.",
    ...widgets.map((widget) => `- ${widget.instruction}`),
    ...(choices ? [choiceWidgetPrompt()] : []),
    'The default is {"type":"text","content":"your reply"}.',
    "Put lists, tables, status boards, and other structured answers inside content as markdown. Ordinary sentences are fine.",
  ].join("\n");
}

export function readWidgetReply(text: string): WidgetReply | null {
  const trimmed = text.trim();
  const fenced = FENCE.exec(trimmed);
  const source = fenced?.[1]?.trim() ?? trimmed;
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.type !== "string") return null;
  const choice = choiceReplyFor(record.type, record.content);
  if (choice) return { type: choice.type, content: choice.model };
  const widget = widgetForType(record.type);
  if (!widget) return null;
  const content = widget.acceptContent(record.content);
  if (content === null) return null;
  const reply: WidgetReply = { type: widget.type, content };
  if (widget.type === interfaceWidget.type) {
    const input = plainObject(record.input);
    if (input) reply.input = input;
  }
  return reply;
}

function plainObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function widgetForType(type: string): ChatWidgetSpec | undefined {
  const canonical = type === LEGACY_INTERFACE_WIDGET ? interfaceWidget.type : type;
  return chatWidgets.find((item) => item.type === canonical);
}

/** Canonical widget JSON, or null when the text is not a known widget. An app id must be one of allowedAppIds. */
export function acceptWidgetReply(
  text: string,
  allowedAppIds?: ReadonlySet<string>,
  inputFields?: ReadonlyMap<string, ResponseField[]>,
  allowedTypes?: ReadonlySet<string>,
): string | null {
  const reply = readWidgetReply(text);
  if (!reply) return null;
  if (reply.type === SELECTION_WIDGET || reply.type === SELECT_WIDGET) {
    const choice = choiceReplyFor(reply.type, reply.content);
    if (!choice) return null;
    return choice.type === SELECT_WIDGET ? selectWidgetJson(choice.model) : selectionWidgetJson(choice.model);
  }
  if (reply.type !== TEXT_WIDGET && allowedTypes && !allowedTypes.has(reply.type)) return null;
  if (reply.type === interfaceWidget.type) {
    if (typeof reply.content !== "string" || !allowedAppIds?.has(reply.content)) return null;
    const fields = inputFields?.get(reply.content) ?? [];
    if (reply.input && fields.length > 0) {
      const matched = matchResponseObject(reply.input, fields);
      if (!matched) return null;
      return JSON.stringify({ type: reply.type, content: reply.content, input: matched });
    }
  }
  return JSON.stringify({ type: reply.type, content: reply.content });
}

export function replyPlainText(stored: string): string {
  const reply = readWidgetReply(stored);
  if ((reply?.type === "text" || reply?.type === interfaceWidget.type) && typeof reply.content === "string") return reply.content;
  if (reply?.type === SELECTION_WIDGET || reply?.type === SELECT_WIDGET) {
    const plain = selectionPlainText(reply.content);
    if (plain) return plain;
  }
  if (reply?.type === TASKS_WIDGET) {
    const plain = tasksPlainText(reply.content);
    if (plain) return plain;
  }
  if (reply?.type === CONNECT_WIDGET && reply.content && typeof reply.content === "object" && "label" in reply.content) {
    const label = (reply.content as { label?: unknown }).label;
    if (typeof label === "string" && label) return label;
  }
  return stored;
}

export function isJsonObjectText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return false;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return Boolean(parsed) && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}
