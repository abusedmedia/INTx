export const MAX_SIDEBAR_FOLDER = 40;

export type SidebarPlacement = {
  folder: string;
  starred: boolean;
};

/** Empty folder, not starred. */
export const EMPTY_SIDEBAR_PLACEMENT: SidebarPlacement = { folder: "", starred: false };

/**
 * Prefer starring or a folder, not both. A starred item clears the folder.
 * Putting an item in a folder clears the star.
 */
export function applySidebarPlacement(
  current: SidebarPlacement,
  patch: { folder?: unknown; starred?: unknown },
): SidebarPlacement | { error: string } {
  const hasFolder = "folder" in patch;
  const hasStarred = "starred" in patch;
  if (!hasFolder && !hasStarred) return current;

  let folder = current.folder;
  let starred = current.starred;

  if (hasStarred) {
    if (typeof patch.starred !== "boolean") return { error: "Preferred must be on or off." };
    starred = patch.starred;
    if (starred) folder = "";
  }

  if (hasFolder) {
    const next = normalizeSidebarFolder(patch.folder);
    if ("error" in next) return next;
    folder = next.folder;
    if (folder) starred = false;
  }

  return { folder, starred };
}

export function normalizeSidebarFolder(value: unknown): { folder: string } | { error: string } {
  if (value == null) return { folder: "" };
  if (typeof value !== "string") return { error: "Name the folder as text." };
  const folder = value.trim();
  if (folder.length > MAX_SIDEBAR_FOLDER) {
    return { error: `Name the folder in ${MAX_SIDEBAR_FOLDER} characters or fewer.` };
  }
  return { folder };
}

export function placementFromRow(row: { folder?: string | null; starred?: number | null }): SidebarPlacement {
  return {
    folder: typeof row.folder === "string" ? row.folder.trim() : "",
    starred: row.starred === 1,
  };
}
