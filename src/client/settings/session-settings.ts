import {
  GRANTABLE_SETTINGS_PAGES,
  isGrantableSettingsPageId,
  isSettingsPageId,
  SETTINGS_PAGES,
  type GrantableSettingsPageId,
  type SettingsPageId,
} from "../../worker/access/settings-pages";
import type { SettingsNavId } from "../shell/IntxShell";

export function readSettingsPages(admin: boolean, value: unknown): SettingsPageId[] {
  if (admin) return [...SETTINGS_PAGES];
  if (!Array.isArray(value)) return ["profile"];
  const pages: SettingsPageId[] = ["profile"];
  for (const item of value) {
    if (typeof item === "string" && isSettingsPageId(item) && item !== "profile" && !pages.includes(item)) {
      pages.push(item);
    }
  }
  return pages;
}

export function readSettingsEditing(admin: boolean, value: unknown): GrantableSettingsPageId[] {
  if (admin) return [...GRANTABLE_SETTINGS_PAGES];
  if (!Array.isArray(value)) return [];
  const pages: GrantableSettingsPageId[] = [];
  for (const item of value) {
    if (typeof item === "string" && isGrantableSettingsPageId(item) && !pages.includes(item)) {
      pages.push(item);
    }
  }
  return pages;
}

export function readSettingsNavParam(search: string): SettingsNavId | null {
  const nav = new URLSearchParams(search).get("nav");
  if (!nav || !isSettingsPageId(nav)) return null;
  return nav as SettingsNavId;
}