/** Settings sidebar pages. Profile is always open; grantable pages are stored per group. Promote is admin-only. */
export const SETTINGS_PAGES = ["profile", "users", "groups", "agents", "model", "cost", "promote"] as const;

export type SettingsPageId = (typeof SETTINGS_PAGES)[number];

export const GRANTABLE_SETTINGS_PAGES = ["users", "groups", "agents", "model", "cost"] as const;

export type GrantableSettingsPageId = (typeof GRANTABLE_SETTINGS_PAGES)[number];

export function isSettingsPageId(value: string): value is SettingsPageId {
  return (SETTINGS_PAGES as readonly string[]).includes(value);
}

export function isGrantableSettingsPageId(value: string): value is GrantableSettingsPageId {
  return (GRANTABLE_SETTINGS_PAGES as readonly string[]).includes(value);
}

export function parseSettingsPageList(value: unknown): GrantableSettingsPageId[] | null {
  if (!Array.isArray(value) || value.length > GRANTABLE_SETTINGS_PAGES.length) return null;
  const pages: GrantableSettingsPageId[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !isGrantableSettingsPageId(item)) return null;
    if (!pages.includes(item)) pages.push(item);
  }
  return pages;
}

export function normalizeGroupSettingsEditing(
  pages: readonly GrantableSettingsPageId[],
  editing: readonly GrantableSettingsPageId[],
): GrantableSettingsPageId[] {
  const open = new Set(pages);
  const next: GrantableSettingsPageId[] = [];
  for (const page of editing) {
    if (!open.has(page) || next.includes(page)) continue;
    next.push(page);
  }
  return next;
}

export function visibleSettingsPages(
  admin: boolean,
  memberPages: readonly (string | null)[],
): SettingsPageId[] {
  if (admin) return [...SETTINGS_PAGES];
  const granted = new Set(
    memberPages.filter((page): page is GrantableSettingsPageId => page !== null && isGrantableSettingsPageId(page)),
  );
  const pages: SettingsPageId[] = ["profile"];
  for (const page of GRANTABLE_SETTINGS_PAGES) {
    if (granted.has(page)) pages.push(page);
  }
  return pages;
}

export type MembershipSettingsEditing = { page: string | null; editing: boolean };

export function editableSettingsPages(
  admin: boolean,
  rows: readonly MembershipSettingsEditing[],
): GrantableSettingsPageId[] {
  if (admin) return [...GRANTABLE_SETTINGS_PAGES];
  const granted = new Set(
    rows
      .filter((row) => row.editing && row.page !== null && isGrantableSettingsPageId(row.page))
      .map((row) => row.page as GrantableSettingsPageId),
  );
  return GRANTABLE_SETTINGS_PAGES.filter((page) => granted.has(page));
}

/** Which grantable page gates a settings admin request. Tools admin routes are not settings pages. */
export function openSettingsPageForPath(method: string, path: string): GrantableSettingsPageId | "promote" | null {
  if (path === "/api/admin/tools" || path.startsWith("/api/admin/tools/")) return null;
  if (path === "/api/admin" || !path.startsWith("/api/admin/")) return null;
  if (path.startsWith("/api/admin/users")) return "users";
  if (path.startsWith("/api/admin/groups")) return "groups";
  if (path.startsWith("/api/admin/cost")) return "cost";
  if (path.startsWith("/api/admin/promote")) return "promote";
  if (path === "/api/admin/settings" || path.startsWith("/api/admin/settings")) return "model";
  return null;
}

/** Some routes gate more than one settings page (open if any match). */
export function openSettingsPagesForPath(method: string, path: string): (GrantableSettingsPageId | "promote")[] {
  if (path === "/api/admin/settings" || path.startsWith("/api/admin/settings")) {
    return ["model", "agents"];
  }
  const one = openSettingsPageForPath(method, path);
  return one ? [one] : [];
}

export function editSettingsPageForPath(method: string, path: string): GrantableSettingsPageId | "promote" | null {
  if (method === "GET" || method === "HEAD") return null;
  if (path === "/api/admin/settings" || path.startsWith("/api/admin/settings/")) return null;
  return openSettingsPageForPath(method, path);
}

/** PUT /api/admin/settings may touch model defaults or agent defaults. */
export function editSettingsPagesForSettingsPut(body: {
  llm?: unknown;
  appModel?: unknown;
  agentPrompt?: unknown;
  agentModel?: unknown;
}): GrantableSettingsPageId[] {
  const pages: GrantableSettingsPageId[] = [];
  if (body.llm !== undefined || body.appModel !== undefined) pages.push("model");
  if (body.agentPrompt !== undefined || body.agentModel !== undefined) pages.push("agents");
  return pages.length > 0 ? pages : ["model", "agents"];
}