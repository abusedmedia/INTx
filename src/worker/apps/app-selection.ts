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
