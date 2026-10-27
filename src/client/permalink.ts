const LEGACY = { a: "agent", i: "interface" } as const;

export type PermalinkKey = keyof typeof LEGACY;

export function permalinkId(search: string, key: PermalinkKey): string | null {
  const params = new URLSearchParams(search);
  return params.get(key) || params.get(LEGACY[key]) || null;
}

export function applyPermalink(url: URL, key: PermalinkKey, id: string | null): void {
  url.searchParams.delete(LEGACY[key]);
  if (id) url.searchParams.set(key, id);
  else url.searchParams.delete(key);
}
