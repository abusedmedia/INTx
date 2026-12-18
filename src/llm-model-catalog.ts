import { isLlmProviderId, type LlmProviderId } from "./llm-providers.ts";

export const MODEL_CATALOG_FORMAT = "intx.model-catalog";
export const MODEL_CATALOG_VERSION = 1;

/** A suggested model. Saving it onto a provider is a separate step in Models. */
export type CatalogModel = {
  provider: LlmProviderId;
  id: string;
  label: string;
  description: string;
  contextTokens?: number;
  inputPerMillion?: number;
  outputPerMillion?: number;
};

/** Workers AI model id from the Worker var. Always offered as a suggestion when set. */
export function builtInCloudflareCatalogModel(modelId: string): CatalogModel | null {
  const id = modelId.trim();
  if (!id) return null;
  return {
    provider: "cloudflare",
    id,
    label: "Workers AI default",
    description: "Default Workers AI model for this deployment (AI_MODEL).",
  };
}

export function mergeModelCatalog(stored: readonly CatalogModel[], cloudflareDefault: string): CatalogModel[] {
  const list = [...stored];
  const id = cloudflareDefault.trim();
  if (!id) return list;
  if (list.some((model) => model.provider === "cloudflare" && model.id === id)) return list;
  const builtIn = builtInCloudflareCatalogModel(id);
  return builtIn ? [builtIn, ...list] : list;
}

export function catalogForProvider(catalog: readonly CatalogModel[], provider: string): CatalogModel[] {
  return catalog.filter((model) => model.provider === provider);
}

export function findCatalogModel(
  catalog: readonly CatalogModel[],
  provider: string,
  id: string,
): CatalogModel | null {
  return catalog.find((model) => model.provider === provider && model.id === id) ?? null;
}

export function normalizeCatalogModels(value: unknown): CatalogModel[] | { error: string } {
  if (!Array.isArray(value)) return { error: "Send the catalog as a list of models." };
  if (value.length > 500) return { error: "Use at most 500 catalog models." };
  const models: CatalogModel[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { error: "Each catalog model must be an object." };
    }
    const row = item as Record<string, unknown>;
    const provider = typeof row.provider === "string" ? row.provider.trim() : "";
    if (!isLlmProviderId(provider)) return { error: "Each catalog model needs a built-in provider." };
    const id = typeof row.id === "string" ? row.id.trim() : "";
    const label = typeof row.label === "string" ? row.label.trim() : "";
    const description = typeof row.description === "string" ? row.description.trim() : "";
    if (!id) return { error: "Each catalog model needs an id." };
    if (!label) return { error: "Each catalog model needs a label." };
    if (!description) return { error: "Each catalog model needs a description." };
    const key = `${provider}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const model: CatalogModel = { provider, id, label, description };
    const contextTokens = readOptionalCount(row.contextTokens, "contextTokens");
    if (isCatalogFieldError(contextTokens)) return contextTokens;
    if (contextTokens !== undefined) model.contextTokens = contextTokens;
    const inputPerMillion = readOptionalRate(row.inputPerMillion, "inputPerMillion");
    if (isCatalogFieldError(inputPerMillion)) return inputPerMillion;
    if (inputPerMillion !== undefined) model.inputPerMillion = inputPerMillion;
    const outputPerMillion = readOptionalRate(row.outputPerMillion, "outputPerMillion");
    if (isCatalogFieldError(outputPerMillion)) return outputPerMillion;
    if (outputPerMillion !== undefined) model.outputPerMillion = outputPerMillion;
    models.push(model);
  }
  return models;
}

export function parseModelCatalogDocument(value: unknown): { models: CatalogModel[] } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "Send a model catalog file." };
  }
  const body = value as Record<string, unknown>;
  if (body.format !== MODEL_CATALOG_FORMAT) return { error: "This file is not a model catalog." };
  if (body.version !== MODEL_CATALOG_VERSION) return { error: "This catalog version is not supported." };
  const normalized = normalizeCatalogModels(body.models);
  if ("error" in normalized) return normalized;
  return { models: normalized };
}

function isCatalogFieldError<T>(value: T | { error: string }): value is { error: string } {
  return typeof value === "object" && value !== null && "error" in value;
}

function readOptionalCount(value: unknown, field: string): number | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return { error: `${field} must be a non-negative number.` };
  }
  return Math.floor(value);
}

function readOptionalRate(value: unknown, field: string): number | undefined | { error: string } {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return { error: `${field} must be a non-negative number.` };
  }
  return value;
}