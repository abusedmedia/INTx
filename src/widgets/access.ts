import { CONNECT_WIDGET } from "./connect/widget.ts";
import { chatWidgets } from "./registry.ts";
import { TEXT_WIDGET } from "./text/widget.ts";

/**
 * `null` means every widget, which is a person in no group.
 * A list is what that person's groups granted. Text is always included.
 * An empty list is Text only, which is a turn no person started.
 */
export function allowedWidgetTypes(granted: readonly string[] | null): string[] {
  if (granted === null) return chatWidgets.map((widget) => widget.type);
  const extra = new Set(granted);
  return chatWidgets
    .map((widget) => widget.type)
    .filter((type) => type === TEXT_WIDGET || type === CONNECT_WIDGET || extra.has(type));
}
