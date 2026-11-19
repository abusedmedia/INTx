export type SidebarItem = {
  name: string;
  createdAt: string;
  folder?: string;
  starred?: boolean;
};

export type SidebarGroupDef<T extends SidebarItem> = {
  id: string;
  label: string;
  match: (item: T) => boolean;
};

export type SidebarGroup<T extends SidebarItem> = {
  id: string;
  label: string;
  items: T[];
};

export type SidebarSections<T extends SidebarItem> = {
  starred: T[];
  folders: SidebarGroup<T>[];
  groups: SidebarGroup<T>[];
};

/** Oldest first. An item with no creation time follows the dated items, then by name. */
export function sidebarItems<T extends SidebarItem>(items: readonly T[], query: string): T[] {
  const ordered = [...items].sort(compareCreated);
  const needle = query.trim().toLowerCase();
  if (!needle) return ordered;
  return ordered.filter((item) => item.name.toLowerCase().includes(needle));
}

/**
 * Parent rows with children, in the given group order. Empty parents stay out.
 * Items that match no parent are omitted; pass a catch-all group when those should show.
 */
export function sidebarGroups<T extends SidebarItem>(
  items: readonly T[],
  query: string,
  groups: readonly SidebarGroupDef<T>[],
): SidebarGroup<T>[] {
  const filtered = sidebarItems(items, query);
  return groups
    .map((group) => ({
      id: group.id,
      label: group.label,
      items: filtered.filter(group.match),
    }))
    .filter((group) => group.items.length > 0);
}

/** One unlabeled group so Agents and Apps stay flat until parents land. */
export function sidebarFlat<T extends SidebarItem>(items: readonly T[], query: string): SidebarGroup<T>[] {
  const filtered = sidebarItems(items, query);
  return filtered.length > 0 ? [{ id: "", label: "", items: filtered }] : [];
}

/**
 * Starred items first, then named folders, then the remaining items under the
 * given fallback groups (type parents for Tools, or one flat group).
 * A starred item is never inside a folder. A foldered item skips the fallback groups.
 */
export function sidebarSections<T extends SidebarItem>(
  items: readonly T[],
  query: string,
  fallback: readonly SidebarGroupDef<T>[],
): SidebarSections<T> {
  const filtered = sidebarItems(items, query);
  const starred = filtered.filter((item) => item.starred);
  const foldered = filtered.filter((item) => !item.starred && folderName(item));
  const rest = filtered.filter((item) => !item.starred && !folderName(item));
  const folderNames = [...new Set(foldered.map((item) => folderName(item)))].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
  const folders = folderNames.map((name) => ({
    id: `folder:${name}`,
    label: name,
    items: foldered.filter((item) => folderName(item) === name),
  }));
  const groups = sidebarGroups(rest, "", fallback);
  return { starred, folders, groups };
}

/** Distinct folder names among the given items, for the Settings picker. */
export function sidebarFolderNames(items: readonly SidebarItem[]): string[] {
  const names = new Set<string>();
  for (const item of items) {
    const name = folderName(item);
    if (name) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export function sidebarStatus(loading: boolean, total: number, shown: number, empty: string): string | null {
  if (loading || shown > 0) return null;
  if (total === 0) return empty;
  return "No matches.";
}

export function countSidebarSections<T extends SidebarItem>(sections: SidebarSections<T>): number {
  return (
    sections.starred.length +
    sections.folders.reduce((total, group) => total + group.items.length, 0) +
    sections.groups.reduce((total, group) => total + group.items.length, 0)
  );
}

function folderName(item: SidebarItem): string {
  return typeof item.folder === "string" ? item.folder.trim() : "";
}

function compareCreated(a: SidebarItem, b: SidebarItem): number {
  const aTime = typeof a.createdAt === "string" ? a.createdAt.trim() : "";
  const bTime = typeof b.createdAt === "string" ? b.createdAt.trim() : "";
  if (!aTime && !bTime) return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  if (!aTime) return 1;
  if (!bTime) return -1;
  if (aTime !== bTime) return aTime < bTime ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}
