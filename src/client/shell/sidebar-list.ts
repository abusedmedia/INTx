export type SidebarItem = {
  name: string;
  createdAt: string;
};

/** Oldest first. An item with no creation time follows the dated items, then by name. */
export function sidebarItems<T extends SidebarItem>(items: readonly T[], query: string): T[] {
  const ordered = [...items].sort(compareCreated);
  const needle = query.trim().toLowerCase();
  if (!needle) return ordered;
  return ordered.filter((item) => item.name.toLowerCase().includes(needle));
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
