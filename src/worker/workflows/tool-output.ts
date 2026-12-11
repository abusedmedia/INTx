/** A non-stream Workflows step return can persist 1 MiB. */
const STEP_RETURN_LIMIT = 1_048_576;

/** Instantiable tools return `{ error: "..." }` when the service refuses the call. */
export function toolResultError(output: unknown): string | null {
  if (!output || typeof output !== "object" || Array.isArray(output)) return null;
  const error = (output as { error?: unknown }).error;
  if (typeof error !== "string" || !error.trim()) return null;
  return error.trim().slice(0, 500);
}

/** The tool JSON is kept whole. Cutting the string leaves a fragment that does not parse. */
export function parseToolOutput(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * The step return carries the output when it fits. A larger result stays on the job
 * and the return only says it was stored.
 */
export function packStepOutput(output: unknown): { body: string; stored: boolean } {
  const packed = JSON.stringify({ ok: true, error: "", output: output ?? null });
  if (byteLength(packed) <= STEP_RETURN_LIMIT) return { body: packed, stored: false };
  return { body: JSON.stringify({ ok: true, error: "", stored: true }), stored: true };
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
