/** An https URL, or http for localhost. Rejects credentials in the authority. */
export function parseRequestUrl(input: string): string | null {
  const trimmed = input.trim();

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.username || url.password) return null;
  if (url.protocol === "https:") return url.toString();
  const local =
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (local) return url.toString();
  return null;
}
