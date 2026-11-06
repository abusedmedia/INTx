export const LLM_PROVIDER_IDS = ["cloudflare", "openai", "anthropic"] as const;

export type LlmProviderId = (typeof LLM_PROVIDER_IDS)[number];

export type LlmProviderInfo = {
  id: LlmProviderId;
  label: string;
  needsApiKey: boolean;
  exampleModel: string;
  modelHint: string;
};

export type LlmModelRef = {
  provider: LlmProviderId;
  model: string;
};

export const MAX_ALLOWED_MODELS = 24;

export const LLM_PROVIDERS: LlmProviderInfo[] = [
  {
    id: "cloudflare",
    label: "Cloudflare",
    needsApiKey: false,
    exampleModel: "",
    modelHint: "Workers AI model id, such as @cf/meta/llama-3.3-70b-instruct-fp8-fast.",
  },
  {
    id: "openai",
    label: "OpenAI",
    needsApiKey: true,
    exampleModel: "gpt-4o-mini",
    modelHint: "OpenAI model id, such as gpt-4o-mini.",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    needsApiKey: true,
    exampleModel: "claude-sonnet-4-5",
    modelHint: "Anthropic model id, such as claude-sonnet-4-5.",
  },
];

const WORKERS_MODEL = /^@[A-Za-z0-9][A-Za-z0-9._/-]{0,158}$/;
const VENDOR_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,120}$/;

export function isLlmProviderId(value: string): value is LlmProviderId {
  return (LLM_PROVIDER_IDS as readonly string[]).includes(value);
}

export function llmProvider(id: LlmProviderId): LlmProviderInfo {
  const found = LLM_PROVIDERS.find((provider) => provider.id === id);
  if (!found) throw new Error("Unknown LLM provider.");
  return found;
}

export function llmProviderSecret(provider: LlmProviderId): "OPENAI_API_KEY" | "ANTHROPIC_API_KEY" | null {
  if (provider === "openai") return "OPENAI_API_KEY";
  if (provider === "anthropic") return "ANTHROPIC_API_KEY";
  return null;
}

/** A keyed provider is on only when its Worker secret is non-empty. */
export function llmKeysPresent(values: { openai?: string; anthropic?: string }): {
  openai: boolean;
  anthropic: boolean;
} {
  return {
    openai: Boolean(values.openai?.trim()),
    anthropic: Boolean(values.anthropic?.trim()),
  };
}

export function isLlmModel(provider: LlmProviderId, model: string): boolean {
  if (provider === "cloudflare") return model.length === 0 || WORKERS_MODEL.test(model);
  return VENDOR_MODEL.test(model);
}

function modelIdError(provider: LlmProviderId): string {
  return provider === "cloudflare"
    ? "Use a Workers AI model id, such as @cf/meta/llama-3.3-70b-instruct-fp8-fast."
    : "Use a model id for this provider.";
}

export function normalizeAllowedModels(
  provider: LlmProviderId,
  models: readonly string[],
): { ok: true; models: string[] } | { ok: false; error: string } {
  if (models.length > MAX_ALLOWED_MODELS) {
    return { ok: false, error: `Add at most ${MAX_ALLOWED_MODELS} models.` };
  }
  const cleaned: string[] = [];
  for (const raw of models) {
    const model = raw.trim();
    if (!model) return { ok: false, error: "Name each model." };
    const valid = provider === "cloudflare" ? WORKERS_MODEL.test(model) : VENDOR_MODEL.test(model);
    if (!valid) return { ok: false, error: modelIdError(provider) };
    if (cleaned.includes(model)) return { ok: false, error: "Each model can appear once." };
    cleaned.push(model);
  }
  return { ok: true, models: cleaned };
}

/** `listJson` null means the allowed-list setting was never saved. */
export function parseStoredAllowed(listJson: string | null, legacyModel: string): string[] {
  if (listJson !== null) {
    let models: string[] = [];
    try {
      const parsed = JSON.parse(listJson) as unknown;
      if (Array.isArray(parsed)) {
        models = parsed
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean);
      }
    } catch {
      models = [];
    }
    const unique: string[] = [];
    for (const model of models) {
      if (!unique.includes(model)) unique.push(model);
    }
    return unique;
  }
  const legacy = legacyModel.trim();
  return legacy ? [legacy] : [];
}

const MODEL_REF_SEP = "\t";

export function modelRefKey(ref: LlmModelRef): string {
  return `${ref.provider}${MODEL_REF_SEP}${ref.model}`;
}

export function parseModelRefKey(value: string): LlmModelRef | null {
  const splitAt = value.indexOf(MODEL_REF_SEP);
  if (splitAt < 1) return null;
  const provider = value.slice(0, splitAt);
  const model = value.slice(splitAt + 1);
  if (!isLlmProviderId(provider) || model.length < 1) return null;
  return { provider, model };
}

export function offeredModels(input: {
  allowed: Record<LlmProviderId, readonly string[]>;
  keys: { openai: boolean; anthropic: boolean };
  cloudflareModel: string;
}): LlmModelRef[] {
  const offers: LlmModelRef[] = [];
  const cloudflare =
    input.allowed.cloudflare.length > 0
      ? input.allowed.cloudflare
      : input.cloudflareModel.trim()
        ? [input.cloudflareModel.trim()]
        : [];
  for (const model of cloudflare) offers.push({ provider: "cloudflare", model });
  if (input.keys.openai) {
    for (const model of input.allowed.openai) offers.push({ provider: "openai", model });
  }
  if (input.keys.anthropic) {
    for (const model of input.allowed.anthropic) offers.push({ provider: "anthropic", model });
  }
  return offers;
}

export function findOffer(
  offers: readonly LlmModelRef[],
  provider: string,
  model: string,
): LlmModelRef | null {
  return offers.find((offer) => offer.provider === provider && offer.model === model) ?? null;
}

/** Fallback when no app/tools model is saved. Cloudflare comes first when it is available. */
export function initialAgentModel(offers: readonly LlmModelRef[], cloudflareModel: string): LlmModelRef {
  const cloudflare = offers.find((offer) => offer.provider === "cloudflare");
  if (cloudflare) return cloudflare;
  if (offers[0]) return offers[0];
  return { provider: "cloudflare", model: cloudflareModel.trim() };
}

/** Model that writes apps and tools. A saved choice is used only while it is still offered. */
export function resolveAppModel(
  offers: readonly LlmModelRef[],
  saved: { provider: string; model: string } | null,
  cloudflareModel: string,
): LlmModelRef {
  if (saved) {
    const found = findOffer(offers, saved.provider, saved.model);
    if (found) return found;
  }
  return initialAgentModel(offers, cloudflareModel);
}

/** Model a new agent starts on. A saved choice is used only while it is still offered, then the app/tools model. */
export function resolveAgentDefaultModel(
  offers: readonly LlmModelRef[],
  saved: { provider: string; model: string } | null,
  appModel: { provider: string; model: string } | null,
  cloudflareModel: string,
): LlmModelRef {
  if (saved) {
    const found = findOffer(offers, saved.provider, saved.model);
    if (found) return found;
  }
  return resolveAppModel(offers, appModel, cloudflareModel);
}

export function resolveAgentModel(
  offers: readonly LlmModelRef[],
  agent: { provider: string; model: string },
  cloudflareModel: string,
  appModel: { provider: string; model: string } | null = null,
): LlmModelRef | null {
  const saved = findOffer(offers, agent.provider, agent.model);
  if (saved) return saved;
  if (!agent.provider.trim() && !agent.model.trim()) {
    return resolveAppModel(offers, appModel, cloudflareModel);
  }
  return null;
}
