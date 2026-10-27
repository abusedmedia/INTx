const FIELD = /^[0-9*,/-]+$/;

export function isCron(value: string): boolean {
  const parts = value.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every((part) => part.length > 0 && part.length <= 32 && FIELD.test(part));
}
