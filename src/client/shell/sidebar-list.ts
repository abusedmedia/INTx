export type SidebarItem = {
  name: string;
  createdAt: string;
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

export function sidebarStatus(loading: boolean, total: number, shown: number, empty: string): string | null {
  if (loading || shown > 0) return null;
  if (total === 0) return empty;
  return "No matches.";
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
