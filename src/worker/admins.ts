export function parseAdminEmails(value: string | undefined): string[] {
  if (!value) return [];
  const seen = new Set<string>();
  for (const part of value.split(",")) {
    const email = part.trim().toLowerCase();
    if (email.includes("@")) seen.add(email);
  }
  return [...seen];
}

export function isAdminEmail(value: string | undefined, email: string): boolean {
  return parseAdminEmails(value).includes(email.trim().toLowerCase());
}
