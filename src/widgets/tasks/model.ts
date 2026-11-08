/** A checklist in an agent reply. */
export const MAX_TASK_ITEMS = 20;
export const MAX_TASK_ID = 80;
export const MAX_TASK_LABEL = 200;
export const MAX_TASK_PROMPT = 400;

export type TaskItem = {
  id: string;
  label: string;
  checked: boolean;
};

export type TasksModel = {
  items: TaskItem[];
  prompt?: string;
};

/** The model a tasks reply stores, or null when it is not that shape. */
export function readTasksModel(value: unknown): TasksModel | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.prompt !== undefined && typeof record.prompt !== "string") return null;
  if (!Array.isArray(record.items) || record.items.length < 1 || record.items.length > MAX_TASK_ITEMS) {
    return null;
  }
  const items: TaskItem[] = [];
  const seen = new Set<string>();
  for (const entry of record.items) {
    const item = readItem(entry);
    if (!item || seen.has(item.id)) return null;
    seen.add(item.id);
    items.push(item);
  }
  const prompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, MAX_TASK_PROMPT) : "";
  return prompt ? { items, prompt } : { items };
}

function readItem(value: unknown): TaskItem | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.label !== "string") return null;
  if (typeof record.checked !== "boolean") return null;
  const id = record.id.trim();
  const label = record.label.trim();
  if (!id || id.length > MAX_TASK_ID) return null;
  if (!label || label.length > MAX_TASK_LABEL) return null;
  return { id, label, checked: record.checked };
}

/** Checked flags in item order. Unknown ids are ignored. */
export function tasksChecked(model: TasksModel, value: unknown): boolean[] {
  if (!Array.isArray(value) || value.length !== model.items.length) {
    return model.items.map((item) => item.checked);
  }
  return model.items.map((item, index) => {
    const next = value[index];
    return typeof next === "boolean" ? next : item.checked;
  });
}

/** Markdown checklist the chat sends when the person updates the list. */
export function tasksMessage(model: TasksModel, checked: readonly boolean[]): string {
  return model.items
    .map((item, index) => `${checked[index] ? "[x]" : "[ ]"} ${item.label}`)
    .join("\n");
}

/** Checked flags from a checklist message that answered this widget. */
export function tasksCheckedFromText(model: TasksModel, text: string): boolean[] {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return model.items.map((item, index) => {
    const line = lines[index];
    if (!line) return item.checked;
    const match = /^(?:\[([ xX])\]|[-*]\s+\[([ xX])\])\s+(.*)$/.exec(line);
    if (!match) return item.checked;
    const label = (match[3] ?? "").trim();
    if (label !== item.label) return item.checked;
    const mark = match[1] ?? match[2] ?? " ";
    return mark === "x" || mark === "X";
  });
}

export function tasksPlainText(value: unknown): string {
  const model = readTasksModel(value);
  if (!model) return "";
  const lines = tasksMessage(
    model,
    model.items.map((item) => item.checked),
  );
  return model.prompt ? `${model.prompt}\n${lines}` : lines;
}

export function tasksDirty(model: TasksModel, checked: readonly boolean[]): boolean {
  return model.items.some((item, index) => item.checked !== Boolean(checked[index]));
}
