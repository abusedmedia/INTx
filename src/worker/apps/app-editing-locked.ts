/** Error when Build, Source, History, Tools, Agents, or MCP must not change this app. */
export function appEditingLockedError(app: {
  editingLocked: boolean;
}): { error: string } | null {
  if (!app.editingLocked) return null;
  return { error: "Editing is locked on this app." };
}
