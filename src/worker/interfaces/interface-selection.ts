const MAX_CHOICES = 200;

export function readChoiceKeys(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_CHOICES) return null;
  const keys: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const key = item.trim();
    if (!key || key.length > 80) return null;
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** An interface that has never saved a choice includes every item it may call. */
export function selectChecked<T>(
  items: readonly T[],
  configured: boolean,
  selected: readonly string[],
  idOf: (item: T) => string,
): T[] {
  if (!configured) return [...items];
  const chosen = new Set(selected);
  return items.filter((item) => chosen.has(idOf(item)));
}
