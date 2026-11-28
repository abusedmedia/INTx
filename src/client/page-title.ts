/** Browser title: company, then section, then the open item. */
export function pageTitle(...parts: Array<string | null | undefined>): string {
  return parts.map((part) => part?.trim() ?? "").filter((part) => part.length > 0).join(" - ");
}
