import { readSelectionModel, type SelectionModel } from "./model.ts";

export const SELECTION_WIDGET = "selection";

/** Lines the shared widget prompt adds so a short choice is a selection reply. */
export const selectionWidgetPrompt = [
  'A selection widget is {"type":"selection","content":{"multiple":false,"prompt":"the question","options":[{"value":"one","label":"One"}]}}.',
  "Use it when there are at most 5 options. More than 5 options is a select widget. The chat renders a selection widget in place of text. multiple true renders a checkbox for each option. multiple false renders a radio button for each option.",
  "options has at most 5 entries. Each value is unique and at most 80 characters. Each label is at most 200 characters. prompt is the question, at most 400 characters.",
  "The next message is the label of each chosen option.",
  "When the page itself needs a person to choose among at most 5 options, render intx.Selection. Do not import it. Pass that same content object as model. Pass value when the page holds the selection, a list of option values. onChange receives the selection.",
];

export function selectionWidgetJson(model: SelectionModel): string {
  const content: Record<string, unknown> = {
    multiple: model.multiple,
    options: model.options,
  };
  if (model.prompt) content.prompt = model.prompt;
  return JSON.stringify({ type: SELECTION_WIDGET, content });
}

/** Canonical selection reply, or null when the text is not that widget. */
export function canonicalSelectionReply(text: string): string | null {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.type !== SELECTION_WIDGET) return null;
  const model = readSelectionModel(record.content);
  if (!model) return null;
  return selectionWidgetJson(model);
}

/** The first object `accept` keeps, including one wrapped in a sentence or a fence. */
export function enclosedWidget(text: string, accept: (slice: string) => string | null): string | null {
  const direct = accept(text);
  if (direct) return direct;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== "{") continue;
    const end = matchingEnd(text, i);
    if (end < 0) continue;
    const accepted = accept(text.slice(i, end));
    if (accepted) return accepted;
  }
  return null;
}

/** The text with the first object `accept` keeps removed. */
export function withoutEnclosedWidget(text: string, accept: (slice: string) => string | null): string {
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== "{") continue;
    const end = matchingEnd(text, i);
    if (end < 0) continue;
    if (!accept(text.slice(i, end))) continue;
    return `${text.slice(0, i)} ${text.slice(end)}`.replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
  }
  return text.trim();
}

/** The selection widget in a builder reply, including one wrapped in a sentence or a fence. */
export function selectionWidgetReply(text: string): string | null {
  return enclosedWidget(text, canonicalSelectionReply);
}

export function withoutSelectionWidget(text: string): string {
  return withoutEnclosedWidget(text, canonicalSelectionReply);
}

function matchingEnd(text: string, start: number): number {
  let depth = 0;
  let quote = false;
  let escape = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i] ?? "";
    if (quote) {
      if (escape) escape = false;
      else if (char === "\\") escape = true;
      else if (char === '"') quote = false;
      continue;
    }
    if (char === '"') quote = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}
