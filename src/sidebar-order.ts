/** Personal pin list for Apps, Agents, and Tools. Activities, Workflows, and Settings stay automatic. */
export const SIDEBAR_ORDER_SECTIONS = ["apps", "agents", "tools"] as const;

export type SidebarOrderSection = (typeof SIDEBAR_ORDER_SECTIONS)[number];

export type SidebarOrderEntry = { t: "item"; id: string } | { t: "folder"; name: string };

export const MAX_SIDEBAR_ORDER = 200;

const MAX_FOLDER = 40;
const ITEM_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function isSidebarOrderSection(value: string): value is SidebarOrderSection {
  return (SIDEBAR_ORDER_SECTIONS as readonly string[]).includes(value);
}

/** A replacement list. Duplicates are dropped. A bad row rejects the whole list. */
export function parseSidebarOrderEntries(value: unknown): SidebarOrderEntry[] | { error: string } {
  if (!Array.isArray(value)) return { error: "Send the order as a list." };
  if (value.length > MAX_SIDEBAR_ORDER) return { error: "Pin at most 200 rows." };
  const entries: SidebarOrderEntry[] = [];
  const seen = new Set<string>();
  for (const row of value) {
    const entry = parseSidebarOrderEntry(row);
    if ("error" in entry) return entry;
    const key = entry.t === "item" ? `item:${entry.id}` : `folder:${entry.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
  }
  return entries;
}

function parseSidebarOrderEntry(value: unknown): SidebarOrderEntry | { error: string } {
  if (!value || typeof value !== "object") return { error: "Each row is an item or a folder." };
  const row = value as { t?: unknown; id?: unknown; name?: unknown };
  if (row.t === "item") {
    if (typeof row.id !== "string" || !ITEM_ID.test(row.id)) return { error: "Name the item." };
    return { t: "item", id: row.id };
  }
  if (row.t === "folder") {
    if (typeof row.name !== "string") return { error: "Name the folder as text." };
    const name = row.name.trim();
    if (!name || name.length > MAX_FOLDER || /[\u0000-\u001f]/.test(name)) {
      return { error: "Name the folder in 40 characters or fewer." };
    }
    return { t: "folder", name };
  }
  return { error: "Each row is an item or a folder." };
}
