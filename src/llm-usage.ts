/** Token counts returned by an LLM provider for one completion. */
export type LlmUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

/** USD per 1 million tokens for one allowed model. Null means unset. */
export type LlmModelRates = {
  inputPerMillion: number | null;
  outputPerMillion: number | null;
};

export type LlmAllowedModel = {
  id: string;
  inputPerMillion: number | null;
  outputPerMillion: number | null;
  /** Synthetic input tokens added on every completion. Default 0. */
  tokensPerCall: number;
};

function nonNegInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
    return null;
  }
  return value;
}

/** Reads prompt/completion tokens from OpenAI, Anthropic, or Cloudflare usage objects. */
export function parseLlmUsage(value: unknown): LlmUsage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  // Already-normalized usage (e.g. from a stream accumulator) passes through.
  if (
    nonNegInt(record.promptTokens) !== null &&
    nonNegInt(record.completionTokens) !== null
  ) {
    const promptTokens = nonNegInt(record.promptTokens)!;
    const completionTokens = nonNegInt(record.completionTokens)!;
    const totalTokens = nonNegInt(record.totalTokens) ?? promptTokens + completionTokens;
    return { promptTokens, completionTokens, totalTokens };
  }
  const prompt = nonNegInt(record.prompt_tokens) ?? nonNegInt(record.input_tokens);
  const completion = nonNegInt(record.completion_tokens) ?? nonNegInt(record.output_tokens);
  if (prompt === null || completion === null) return undefined;
  const total = nonNegInt(record.total_tokens) ?? prompt + completion;
  return { promptTokens: prompt, completionTokens: completion, totalTokens: total };
}

/** Normalizes an optional USD-per-million rate from Settings. Empty stays null. */
export function normalizePerMillion(value: unknown): { ok: true; value: number | null } | { ok: false; error: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
  if (!Number.isFinite(number) || number < 0) {
    return { ok: false, error: "Use a non-negative USD amount per 1 million tokens." };
  }
  return { ok: true, value: number };
}

/**
 * Cost in USD from token counts and Settings rates.
 * Null when either rate is missing (do not invent a partial price).
 */
export function costUsdFromUsage(usage: LlmUsage, rates: LlmModelRates): number | null {
  if (rates.inputPerMillion === null || rates.outputPerMillion === null) return null;
  return (usage.promptTokens / 1e6) * rates.inputPerMillion + (usage.completionTokens / 1e6) * rates.outputPerMillion;
}

export function sumUsage(parts: readonly (LlmUsage | undefined)[]): LlmUsage | null {
  let prompt = 0;
  let completion = 0;
  let any = false;
  for (const part of parts) {
    if (!part) continue;
    any = true;
    prompt += part.promptTokens;
    completion += part.completionTokens;
  }
  if (!any) return null;
  return { promptTokens: prompt, completionTokens: completion, totalTokens: prompt + completion };
}

export function sumCostUsd(parts: readonly (number | null | undefined)[]): number | null {
  let total = 0;
  let any = false;
  for (const part of parts) {
    if (part === null || part === undefined || !Number.isFinite(part)) continue;
    any = true;
    total += part;
  }
  return any ? total : null;
}
