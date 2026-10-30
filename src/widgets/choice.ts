import { MAX_CHOICE_OPTIONS, MAX_SELECTION_OPTIONS, readOptionModel, type SelectionModel } from "./selection/model.ts";
import { enclosedWidget, SELECTION_WIDGET, selectionWidgetJson, withoutEnclosedWidget } from "./selection/widget.ts";
import { SELECT_WIDGET, selectWidgetJson } from "./select/widget.ts";

/** Selection for at most 5 options, and select when there are more. */
export function choiceReplyFor(type: unknown, content: unknown): { type: string; model: SelectionModel } | null {
  if (type !== SELECTION_WIDGET && type !== SELECT_WIDGET) return null;
  const model = readOptionModel(content, { min: 1, max: MAX_CHOICE_OPTIONS });
  if (!model) return null;
  return {
    type: model.options.length > MAX_SELECTION_OPTIONS ? SELECT_WIDGET : SELECTION_WIDGET,
    model,
  };
}

function canonicalChoiceReply(text: string): string | null {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const choice = choiceReplyFor(record.type, record.content);
  if (!choice) return null;
  return choice.type === SELECT_WIDGET ? selectWidgetJson(choice.model) : selectionWidgetJson(choice.model);
}

/** A selection or select widget in a builder reply, stored as the widget that matches the option count. */
export function choiceWidgetReply(text: string): string | null {
  return enclosedWidget(text, canonicalChoiceReply);
}

export function withoutChoiceWidget(text: string): string {
  return withoutEnclosedWidget(text, canonicalChoiceReply);
}
