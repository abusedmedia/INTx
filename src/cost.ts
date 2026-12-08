import { costUsdFromUsage, type LlmModelRates, type LlmUsage } from "./llm-usage.ts";

/** Shared catalog shape for a model row and a tool. */
export type ResourcePricing = LlmModelRates & {
  /** Synthetic input tokens added on every call. Default 0. */
  tokensPerCall: number;
};

export type PricedUsage = {
  usage: LlmUsage;
  costUsd: number | null;
  measuredPromptTokens: number | null;
  measuredCompletionTokens: number | null;
};

export function emptyPricing(): ResourcePricing {
  return { inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 };
}

export function normalizeTokensPerCall(value: unknown): { ok: true; value: number } | { ok: false; error: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: 0 };
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
  if (!Number.isFinite(number) || number < 0 || !Number.isInteger(number)) {
    return { ok: false, error: "Tokens per call is a whole number, zero or more." };
  }
  if (number > 100_000_000) return { ok: false, error: "Tokens per call is too large." };
  return { ok: true, value: number };
}

/** Ledger usage: per-call tokens join the prompt. Tools pass no measured usage. */
export function ledgerUsage(measured: LlmUsage | undefined, pricing: ResourcePricing): LlmUsage {
  const prompt = (measured?.promptTokens ?? 0) + pricing.tokensPerCall;
  const completion = measured?.completionTokens ?? 0;
  return { promptTokens: prompt, completionTokens: completion, totalTokens: prompt + completion };
}

export function chargeFromPricing(measured: LlmUsage | undefined, pricing: ResourcePricing): PricedUsage {
  const usage = ledgerUsage(measured, pricing);
  return {
    usage,
    costUsd: costUsdFromUsage(usage, pricing),
    measuredPromptTokens: measured ? measured.promptTokens : null,
    measuredCompletionTokens: measured ? measured.completionTokens : null,
  };
}

/** A tool with rates but zero tokens per call prices at $0. That must not pass a cap. */
export function toolChargeIsFreePass(pricing: ResourcePricing): boolean {
  return pricing.tokensPerCall === 0 && pricing.inputPerMillion !== null && pricing.outputPerMillion !== null;
}

export function pricingIsComplete(pricing: ResourcePricing): boolean {
  return pricing.inputPerMillion !== null && pricing.outputPerMillion !== null;
}

/** USD for one tool call from its catalog, or null when the rates are incomplete. */
export function toolCallCost(pricing: ResourcePricing): number | null {
  if (!pricingIsComplete(pricing)) return null;
  return chargeFromPricing(undefined, pricing).costUsd;
}

export function monthPeriodKey(when = new Date()): string {
  const year = when.getUTCFullYear();
  const month = String(when.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

export function monthStartIso(when = new Date()): string {
  return new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), 1)).toISOString();
}

export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount)) return "$0";
  if (amount !== 0 && Math.abs(amount) < 0.01) return `$${amount.toFixed(6)}`;
  return `$${amount.toFixed(2)}`;
}
