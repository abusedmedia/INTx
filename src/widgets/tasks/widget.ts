import { readTasksModel, type TasksModel } from "./model.ts";
import type { ChatWidgetSpec } from "../text/widget.ts";

export const TASKS_WIDGET = "tasks";

export const tasksWidget: ChatWidgetSpec = {
  type: TASKS_WIDGET,
  label: "Tasks",
  instruction:
    'type "tasks". content is {"prompt":"optional title","items":[{"id":"one","label":"Ship the change","checked":false}]}. Use it when the person should check items off a list. items has 1 to 20 entries. Each id is unique and at most 80 characters. Each label is at most 200 characters. prompt is optional and at most 400 characters. checked is the starting state. The chat renders a checkbox for each item. When the person changes a check, Update appears. The next message is one markdown checklist line per item in that order, for example "[x] Ship the change". Treat that checklist as their update and continue from there.',
  acceptContent(value: unknown): TasksModel | null {
    return readTasksModel(value);
  },
};

export function tasksWidgetJson(model: TasksModel): string {
  const content: Record<string, unknown> = {
    items: model.items,
  };
  if (model.prompt) content.prompt = model.prompt;
  return JSON.stringify({ type: TASKS_WIDGET, content });
}
