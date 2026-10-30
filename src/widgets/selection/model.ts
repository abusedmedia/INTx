/** A checkbox or radio list. More options than this is a select widget. */
export const MAX_SELECTION_OPTIONS = 5;
/** Shared cap for a selection widget and a select widget. */
export const MAX_CHOICE_OPTIONS = 50;
export const MAX_SELECTION_VALUE = 80;
export const MAX_SELECTION_LABEL = 200;
export const MAX_SELECTION_PROMPT = 400;

export type SelectionOption = {
  value: string;
  label: string;
};

/** `multiple` true is a checkbox list. False is one radio button. A select widget uses this same shape. */
export type SelectionModel = {
  multiple: boolean;
  options: SelectionOption[];
  prompt?: string;
};

/** The model the page passes to a selection or select widget, or null when it is not that shape. */
export function readOptionModel(value: unknown, limits: { min: number; max: number }): SelectionModel | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.multiple !== "boolean") return null;
  if (record.prompt !== undefined && typeof record.prompt !== "string") return null;
  if (!Array.isArray(record.options) || record.options.length > limits.max) return null;
  const options: SelectionOption[] = [];
  const seen = new Set<string>();
  for (const item of record.options) {
    const option = readOption(item);
    if (!option || seen.has(option.value)) return null;
    seen.add(option.value);
    options.push(option);
  }
  if (options.length < limits.min) return null;
  const prompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, MAX_SELECTION_PROMPT) : "";
  return prompt ? { multiple: record.multiple, options, prompt } : { multiple: record.multiple, options };
}

/** The model the page passes to the selection widget, or null when it is not that shape. */
export function readSelectionModel(value: unknown): SelectionModel | null {
  return readOptionModel(value, { min: 1, max: MAX_SELECTION_OPTIONS });
}

function readOption(value: unknown): SelectionOption | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.value !== "string" || typeof record.label !== "string") return null;
  const optionValue = record.value.trim();
  const label = record.label.trim();
  if (!optionValue || optionValue.length > MAX_SELECTION_VALUE) return null;
  if (!label || label.length > MAX_SELECTION_LABEL) return null;
  return { value: optionValue, label };
}

/** Option values from `value` that belong to this model. A radio list keeps the first one. */
export function selectionValues(model: SelectionModel, value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set(model.options.map((option) => option.value));
  const next: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !allowed.has(item) || next.includes(item)) continue;
    next.push(item);
    if (!model.multiple) break;
  }
  return next;
}

/** Labels for the chosen values, in option order. This is the message the chat sends back. */
export function selectionLabels(model: SelectionModel, values: readonly string[]): string {
  const chosen = new Set(values);
  return model.options
    .filter((option) => chosen.has(option.value))
    .map((option) => option.label)
    .join("\n");
}

/** Values whose labels are lines of a chat message that answered this widget. */
export function selectionValuesForText(model: SelectionModel, text: string): string[] {
  const lines = new Set(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  );
  return model.options.filter((option) => lines.has(option.label)).map((option) => option.value);
}

export function selectionPlainText(value: unknown): string {
  const model = readOptionModel(value, { min: 1, max: MAX_CHOICE_OPTIONS });
  if (!model) return "";
  const labels = model.options.map((option) => option.label).join("\n");
  return model.prompt ? `${model.prompt}\n${labels}` : labels;
}
