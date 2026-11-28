/** Large enough for a Dropbox base64 image upload in Test. */
const MAX_TEST_INPUT = 500_000;

export function readTestArgs(value: unknown): { args: Record<string, unknown> } | { error: string } {
  if (value === undefined) return { args: {} };
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Enter the input as an object." };
  let encoded = "";
  try {
    encoded = JSON.stringify(value);
  } catch {
    return { error: "The input is not JSON." };
  }
  if (encoded.length > MAX_TEST_INPUT) return { error: "The input is too long." };
  return { args: value as Record<string, unknown> };
}
