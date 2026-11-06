const PUBLIC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function normalizePublicId(value: string): string | null {
  const id = value.trim().toLowerCase();
  return PUBLIC_ID.test(id) ? id : null;
}

export function isPublicAppPath(path: string): boolean {
  return path === "/pub" || path.startsWith("/pub/");
}

export function publicIdFromPath(path: string): string | null {
  const match = /^\/pub\/([^/]+)$/.exec(path);
  if (!match) return null;
  try {
    return normalizePublicId(decodeURIComponent(match[1]));
  } catch {
    return null;
  }
}

/** Off clears the id. On keeps the current id, or creates one when there is none. */
export function nextPublicId(current: string | null, enabled: boolean, create: () => string): string | null {
  if (!enabled) return null;
  const kept = current ? normalizePublicId(current) : null;
  if (kept) return kept;
  return normalizePublicId(create());
}
