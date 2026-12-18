/** Closed section, then Editing. A super admin is open and editable on every section. */
export function sectionAccessMessage(open: boolean, canEdit: boolean, mode: "read" | "write"): string | null {
  if (!open) return "This section is not open to you.";
  if (mode === "write" && !canEdit) return "Editing is not open for this section.";
  return null;
}
