export function outboundUrlError(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "The tool can only call an http or https URL.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "The tool can only call an http or https URL.";
  }
  if (!url.hostname) return "The tool can only call an http or https URL.";
  if (url.username || url.password) return "The tool URL cannot include a credential.";
  return null;
}
