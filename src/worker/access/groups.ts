import { isPresetName, parsePresetKey } from "../tools/tool-preset.ts";
import { CONNECT_WIDGET } from "../../widgets/connect/widget.ts";
import { TEXT_WIDGET } from "../../widgets/text/widget.ts";

export const MAX_GROUP_NAME = 80;
export const MAX_ID_LIST = 200;

export function defaultGroupName(existingCount: number): string {
  const count = Number.isInteger(existingCount) && existingCount > 0 ? existingCount : 0;
  return `Group ${count + 1}`;
}

export function normalizeGroupName(value: string): { name: string } | { error: string } {
  const name = value.trim();
  if (name.length < 1) return { error: "Name the group." };
  if (name.length > MAX_GROUP_NAME) {
    return { error: `Name the group in ${MAX_GROUP_NAME} characters or fewer.` };
  }
  return { name };
}

export function parseIdList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_ID_LIST) return null;
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const id = item.trim();
    if (!id || id.length > 80) return null;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function toolGrantError(
  selected: string[],
  knownKeys: string[],
  enabledKeys: string[],
): string | null {
  const known = new Set(knownKeys);
  const enabled = new Set(enabledKeys);
  for (const key of selected) {
    if (!known.has(key)) return "That tool is not on this deployment.";
    if (!enabled.has(key)) return "Enable the tool before a group can record it.";
  }
  return null;
}

export function widgetGrantError(selected: readonly string[], known: readonly string[]): string | null {
  const allowed = new Set(known.filter((type) => type !== TEXT_WIDGET && type !== CONNECT_WIDGET));
  for (const type of selected) {
    if (type === TEXT_WIDGET || type === CONNECT_WIDGET) continue;
    if (!allowed.has(type)) return "Choose widgets from this deployment.";
  }
  return null;
}

/** Text and Connect are mandatory, so they are not stored on the group. */
export function storedWidgetGrants(selected: readonly string[]): string[] {
  return selected.filter((type) => type !== TEXT_WIDGET && type !== CONNECT_WIDGET);
}

export function mergeToolGrants(existing: string[], enabledKeys: string[], selected: string[]): string[] {
  const enabled = new Set(enabledKeys);
  const next = existing.filter((key) => !enabled.has(key));
  for (const key of selected) {
    if (enabled.has(key) && !next.includes(key)) next.push(key);
  }
  return next;
}

/** `null` group keys means every deployment tool is pickable (admin). */
export function toolKeyInPickerGrant(key: string, groupKeys: Set<string> | null): boolean {
  if (groupKeys === null) return true;
  if (groupKeys.has(key)) return true;
  const preset = parsePresetKey(key);
  if (preset) return groupKeys.has(preset.toolKey);
  for (const toolKey of groupKeys) {
    const prefix = `${toolKey}_`;
    if (!key.startsWith(prefix) || key.length <= prefix.length) continue;
    const presetName = key.slice(prefix.length);
    if (isPresetName(presetName)) return true;
  }
  return false;
}

/** `null` means every deployment tool is pickable (admin). */
export function pickableToolKeySet(
  deploymentKeys: Iterable<string>,
  groupKeys: Set<string> | null,
): Set<string> {
  const deployment = new Set(deploymentKeys);
  if (groupKeys === null) return deployment;
  return new Set([...deployment].filter((key) => groupKeys.has(key)));
}

export function filterPickerToolRows<T extends { key: string; selected: boolean }>(
  rows: T[],
  groupKeys: Set<string> | null,
): T[] {
  if (groupKeys === null) return rows;
  return rows.filter((row) => toolKeyInPickerGrant(row.key, groupKeys) || row.selected);
}
