import { MAX_CHOICE_OPTIONS, MAX_SELECTION_OPTIONS, readOptionModel, type SelectionModel } from "../selection/model.ts";

/** One more than a checkbox or radio list. */
export const MIN_SELECT_OPTIONS = MAX_SELECTION_OPTIONS + 1;
export const MAX_SELECT_OPTIONS = MAX_CHOICE_OPTIONS;

/** The model the page passes to the select widget, or null when it is not that shape. */
export function readSelectModel(value: unknown): SelectionModel | null {
  return readOptionModel(value, { min: MIN_SELECT_OPTIONS, max: MAX_SELECT_OPTIONS });
}
