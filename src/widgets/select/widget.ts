import type { SelectionModel } from "../selection/model.ts";

export const SELECT_WIDGET = "select";

/** Lines the shared widget prompt adds so a long choice is a select reply. */
export const selectWidgetPrompt = [
  'A select widget is {"type":"select","content":{"multiple":false,"prompt":"the question","options":[{"value":"one","label":"One"}]}}.',
  "Use it when there are more than 5 options. At most 5 options is a selection widget, which renders a checkbox or a radio button. The chat renders a select widget in place of text. multiple true renders a dropdown that keeps every chosen option. multiple false renders a dropdown that keeps one option.",
  "options has more than 5 entries and at most 50. Each value is unique and at most 80 characters. Each label is at most 200 characters. prompt is the question, at most 400 characters.",
  "The next message is the label of each chosen option.",
  "When the page itself needs a person to choose among more than 5 options, render intx.Select. Do not import it. Pass that same content object as model. Pass value when the page holds the selection, a list of option values. onChange receives the selection.",
];

export function selectWidgetJson(model: SelectionModel): string {
  const content: Record<string, unknown> = {
    multiple: model.multiple,
    options: model.options,
  };
  if (model.prompt) content.prompt = model.prompt;
  return JSON.stringify({ type: SELECT_WIDGET, content });
}
