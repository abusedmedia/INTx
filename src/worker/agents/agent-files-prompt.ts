export function filesPrompt(): string {
  return [
    "File repository on this agent. agent_files lists, reads, writes, and searches files by path.",
    "Use the database tools for tables and rows. Use agent_files for unstructured files.",
    "search matches a file name or path. It does not search file contents.",
    "The first file call creates the repository.",
  ].join(" ");
}
