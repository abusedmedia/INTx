import { normalizeTokensPerCall } from "./cost.ts";
import {
  normalizePerMillion,
  type LlmAllowedModel,
  type LlmModelRates,
} from "./llm-usage.ts";

export type { LlmAllowedModel, LlmModelRates } from "./llm-usage.ts";

export const LLM_PROVIDER_IDS = [
  "cloudflare",
  "openai",
  "anthropic",
  "google",
  "openrouter",
  "deepseek",
  "moonshot",
  "xai",
] as const;

export type LlmProviderId = (typeof LLM_PROVIDER_IDS)[number];

export type LlmApiKind = "cloudflare" | "anthropic" | "openai" | "openai_compatible" | "google";

export type LlmSecretName =
  | "OPENAI_API_KEY"
  | "ANTHROPIC_API_KEY"
  | "GOOGLE_API_KEY"
  | "OPENROUTER_API_KEY"
  | "DEEPSEEK_API_KEY"
  | "MOONSHOT_API_KEY"
  | "XAI_API_KEY";

export type LlmProviderInfo = {
  id: LlmProviderId;
  label: string;
  apiKind: LlmApiKind;
  secretEnv: LlmSecretName | null;
  baseUrl: string | null;
  modelIdPattern: RegExp;
  needsApiKey: boolean;
  exampleModel: string;
  modelHint: string;
  docsUrl: string;
};

export type LlmModelRef = {
  provider: string;
  model: string;
};

export type LlmAllowedModelInput = {
  id?: string;
  model?: string;
  inputPerMillion?: unknown;
  outputPerMillion?: unknown;
  tokensPerCall?: unknown;
};

export const MAX_ALLOWED_MODELS = 64;

const WORKERS_MODEL = /^@[A-Za-z0-9][A-Za-z0-9._/-]{0,158}$/;
const PLAIN_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,120}$/;
const SLASH_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,160}$/;

export const LLM_PROVIDERS: LlmProviderInfo[] = [
  {
    id: "cloudflare",
    label: "Cloudflare",
    apiKind: "cloudflare",
    secretEnv: null,
    baseUrl: null,
    modelIdPattern: WORKERS_MODEL,
    needsApiKey: false,
    exampleModel: "",
    modelHint: "Workers AI model id, such as @cf/meta/llama-3.3-70b-instruct-fp8-fast.",
    docsUrl: "https://developers.cloudflare.com/workers-ai/models/",
  },
  {
    id: "openai",
    label: "OpenAI",
    apiKind: "openai",
    secretEnv: "OPENAI_API_KEY",
    baseUrl: "https://api.openai.com/v1",
    modelIdPattern: PLAIN_MODEL,
    needsApiKey: true,
    exampleModel: "gpt-4o-mini",
    modelHint: "OpenAI model id, such as gpt-4o-mini.",
    docsUrl: "https://platform.openai.com/docs/models",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    apiKind: "anthropic",
    secretEnv: "ANTHROPIC_API_KEY",
    baseUrl: "https://api.anthropic.com/v1",
    modelIdPattern: PLAIN_MODEL,
    needsApiKey: true,
    exampleModel: "claude-sonnet-4-5",
    modelHint: "Anthropic model id, such as claude-sonnet-4-5.",
    docsUrl: "https://docs.anthropic.com/en/docs/about-claude/models",
  },
  {
    id: "google",
    label: "Google",
    apiKind: "google",
    secretEnv: "GOOGLE_API_KEY",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    modelIdPattern: PLAIN_MODEL,
    needsApiKey: true,
    exampleModel: "gemini-2.5-flash",
    modelHint: "Gemini model id, such as gemini-2.5-flash.",
    docsUrl: "https://ai.google.dev/gemini-api/docs/models",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    apiKind: "openai_compatible",
    secretEnv: "OPENROUTER_API_KEY",
    baseUrl: "https://openrouter.ai/api/v1",
    modelIdPattern: SLASH_MODEL,
    needsApiKey: true,
    exampleModel: "openai/gpt-4o-mini",
    modelHint: "OpenRouter model id, such as openai/gpt-4o-mini.",
    docsUrl: "https://openrouter.ai/docs/guides/overview/models",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    apiKind: "openai_compatible",
    secretEnv: "DEEPSEEK_API_KEY",
    baseUrl: "https://api.deepseek.com/v1",
    modelIdPattern: PLAIN_MODEL,
    needsApiKey: true,
    exampleModel: "deepseek-chat",
    modelHint: "DeepSeek model id, such as deepseek-chat.",
    docsUrl: "https://api-docs.deepseek.com/",
  },
  {
    id: "moonshot",
    label: "Moonshot",
    apiKind: "openai_compatible",
    secretEnv: "MOONSHOT_API_KEY",
    baseUrl: "https://api.moonshot.ai/v1",
    modelIdPattern: PLAIN_MODEL,
    needsApiKey: true,
    exampleModel: "moonshot-v1-8k",
    modelHint: "Moonshot model id, such as moonshot-v1-8k.",
    docsUrl: "https://platform.moonshot.ai/docs/api/chat",
  },
  {
    id: "xai",
    label: "xAI",
    apiKind: "openai_compatible",
    secretEnv: "XAI_API_KEY",
    baseUrl: "https://api.x.ai/v1",
    modelIdPattern: PLAIN_MODEL,
    needsApiKey: true,
    exampleModel: "grok-3",
    modelHint: "xAI model id, such as grok-3.",
    docsUrl: "https://docs.x.ai/docs/models",
  },
];

const PROVIDER_ID = /^[a-z][a-z0-9_]{0,39}$/;

export function isLlmProviderId(value: string): value is LlmProviderId {
  return (LLM_PROVIDER_IDS as readonly string[]).includes(value);
}

/** Built-in ids and ids created in Models. */
export function isProviderId(value: string): boolean {
  return PROVIDER_ID.test(value);
}

export function llmProvider(id: LlmProviderId): LlmProviderInfo {
  const found = LLM_PROVIDERS.find((provider) => provider.id === id);
  if (!found) throw new Error("Unknown LLM provider.");
  return found;
}

export function llmProviderSecret(provider: LlmProviderId): LlmSecretName | null {
  return llmProvider(provider).secretEnv;
}

export function emptyAllowed(): Record<LlmProviderId, LlmAllowedModel[]> {
  const allowed = {} as Record<LlmProviderId, LlmAllowedModel[]>;
  for (const id of LLM_PROVIDER_IDS) allowed[id] = [];
  return allowed;
}

/** A keyed provider is on only when its Worker secret is non-empty. Cloudflare is always on. */
export function llmKeysPresent(
  values: Partial<Record<LlmSecretName, string | undefined>>,
): Record<LlmProviderId, boolean> {
  const keys = {} as Record<LlmProviderId, boolean>;
  for (const provider of LLM_PROVIDERS) {
    keys[provider.id] = provider.secretEnv ? Boolean(values[provider.secretEnv]?.trim()) : true;
  }
  return keys;
}

export function providerSecretValue(
  env: Partial<Record<LlmSecretName, string | undefined>>,
  provider: LlmProviderId,
): string | null {
  const name = llmProviderSecret(provider);
  if (!name) return null;
  const raw = env[name];
  const value = typeof raw === "string" ? raw.trim() : "";
  return value || null;
}

export function chatCompletionsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
}

export function providerChatCompletionsUrl(id: LlmProviderId): string | null {
  const provider = llmProvider(id);
  if ((provider.apiKind !== "openai" && provider.apiKind !== "openai_compatible") || !provider.baseUrl) {
    return null;
  }
  return chatCompletionsUrl(provider.baseUrl);
}

/** Responses API is OpenAI's own host. Compatible providers use chat completions. */
export function providerResponsesUrl(id: LlmProviderId): string | null {
  const provider = llmProvider(id);
  if (provider.apiKind !== "openai" || !provider.baseUrl) return null;
  return `${provider.baseUrl}/responses`;
}

export function googleGenerateUrl(model: string): string {
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
}

export function isLlmModel(provider: LlmProviderId, model: string): boolean {
  if (provider === "cloudflare") return model.length === 0 || WORKERS_MODEL.test(model);
  return llmProvider(provider).modelIdPattern.test(model);
}

export const CUSTOM_MODEL_HINT = "Model id from that host, such as llama-3.3-70b or org/model.";

function hintError(hint: string): string {
  return hint.replace(/\.$/, "") + ".";
}

function parseAllowedEntry(item: unknown): LlmAllowedModel | null {
  if (typeof item === "string") {
    const id = item.trim();
    return id ? { id, inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 } : null;
  }
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  const id =
    (typeof record.id === "string" ? record.id : typeof record.model === "string" ? record.model : "").trim();
  if (!id) return null;
  const input = normalizePerMillion(record.inputPerMillion);
  const output = normalizePerMillion(record.outputPerMillion);
  const tokens = normalizeTokensPerCall(record.tokensPerCall);
  return {
    id,
    inputPerMillion: input.ok ? input.value : null,
    outputPerMillion: output.ok ? output.value : null,
    tokensPerCall: tokens.ok ? tokens.value : 0,
  };
}

function normalizeModelList(
  pattern: RegExp,
  hint: string,
  models: readonly (string | LlmAllowedModelInput)[],
): { ok: true; models: LlmAllowedModel[] } | { ok: false; error: string } {
  if (models.length > MAX_ALLOWED_MODELS) {
    return { ok: false, error: `Add at most ${MAX_ALLOWED_MODELS} models.` };
  }
  const cleaned: LlmAllowedModel[] = [];
  for (const raw of models) {
    const id =
      typeof raw === "string"
        ? raw.trim()
        : (typeof raw.id === "string" ? raw.id : typeof raw.model === "string" ? raw.model : "").trim();
    if (!id) return { ok: false, error: "Name each model." };
    if (!pattern.test(id)) return { ok: false, error: hintError(hint) };
    if (cleaned.some((item) => item.id === id)) return { ok: false, error: "Each model can appear once." };
    const input = normalizePerMillion(typeof raw === "string" ? null : raw.inputPerMillion);
    if (!input.ok) return input;
    const output = normalizePerMillion(typeof raw === "string" ? null : raw.outputPerMillion);
    if (!output.ok) return output;
    const tokens = normalizeTokensPerCall(typeof raw === "string" ? null : raw.tokensPerCall);
    if (!tokens.ok) return tokens;
    cleaned.push({ id, inputPerMillion: input.value, outputPerMillion: output.value, tokensPerCall: tokens.value });
  }
  return { ok: true, models: cleaned };
}

export function normalizeAllowedModels(
  provider: LlmProviderId,
  models: readonly (string | LlmAllowedModelInput)[],
): { ok: true; models: LlmAllowedModel[] } | { ok: false; error: string } {
  const info = llmProvider(provider);
  return normalizeModelList(info.modelIdPattern, info.modelHint, models);
}

export function normalizeCustomModels(
  models: readonly (string | LlmAllowedModelInput)[],
): { ok: true; models: LlmAllowedModel[] } | { ok: false; error: string } {
  return normalizeModelList(SLASH_MODEL, CUSTOM_MODEL_HINT, models);
}

/** `listJson` null means the allowed-list setting was never saved. Accepts legacy string[] rows. */
export function parseStoredAllowed(listJson: string | null, legacyModel: string): LlmAllowedModel[] {
  if (listJson !== null) {
    let models: LlmAllowedModel[] = [];
    try {
      const parsed = JSON.parse(listJson) as unknown;
      if (Array.isArray(parsed)) {
        models = parsed.flatMap((item) => {
          const entry = parseAllowedEntry(item);
          return entry ? [entry] : [];
        });
      }
    } catch {
      models = [];
    }
    const unique: LlmAllowedModel[] = [];
    for (const model of models) {
      if (!unique.some((item) => item.id === model.id)) unique.push(model);
    }
    return unique;
  }
  const legacy = legacyModel.trim();
  return legacy ? [{ id: legacy, inputPerMillion: null, outputPerMillion: null, tokensPerCall: 0 }] : [];
}

export function allowedModelIds(models: readonly LlmAllowedModel[]): string[] {
  return models.map((model) => model.id);
}

export function findAllowedModel(
  allowed: Record<LlmProviderId, readonly LlmAllowedModel[]>,
  provider: string,
  model: string,
  custom: readonly { id: string; models: readonly LlmAllowedModel[] }[] = [],
): LlmAllowedModel | null {
  if (isLlmProviderId(provider)) return allowed[provider].find((item) => item.id === model) ?? null;
  return custom.find((item) => item.id === provider)?.models.find((item) => item.id === model) ?? null;
}

export function ratesForModel(model: LlmAllowedModel | null): LlmModelRates {
  return {
    inputPerMillion: model?.inputPerMillion ?? null,
    outputPerMillion: model?.outputPerMillion ?? null,
  };
}

export function listedModelOptions(
  allowed: Record<LlmProviderId, readonly LlmAllowedModel[]>,
): { id: string; label: string }[] {
  return LLM_PROVIDER_IDS.flatMap((provider) =>
    allowed[provider].map((model) => ({
      id: `${provider}:${model.id}`,
      label: `${provider} ${model.id}`,
    })),
  );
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
  if (!isProviderId(provider) || model.length < 1) return null;
  return { provider, model };
}

export function groupedModelOptions(
  offers: readonly LlmModelRef[],
  names: Readonly<Record<string, string>> = {},
): { group: string; items: { value: string; label: string }[] }[] {
  const order: string[] = [];
  for (const id of LLM_PROVIDER_IDS) {
    if (offers.some((item) => item.provider === id)) order.push(id);
  }
  for (const offer of offers) {
    if (!order.includes(offer.provider)) order.push(offer.provider);
  }
  return order.map((id) => ({
    group: isLlmProviderId(id) ? llmProvider(id).label : names[id] || id,
    items: offers
      .filter((item) => item.provider === id)
      .map((item) => ({ value: modelRefKey(item), label: item.model })),
  }));
}

export function offeredModels(input: {
  allowed: Record<LlmProviderId, readonly LlmAllowedModel[]>;
  keys: Record<LlmProviderId, boolean>;
  cloudflareModel: string;
  custom?: readonly { id: string; ready: boolean; models: readonly LlmAllowedModel[] }[];
}): LlmModelRef[] {
  const offers: LlmModelRef[] = [];
  for (const provider of LLM_PROVIDERS) {
    if (provider.id === "cloudflare") {
      const models =
        input.allowed.cloudflare.length > 0
          ? allowedModelIds(input.allowed.cloudflare)
          : input.cloudflareModel.trim()
            ? [input.cloudflareModel.trim()]
            : [];
      for (const model of models) offers.push({ provider: "cloudflare", model });
      continue;
    }
    if (!input.keys[provider.id]) continue;
    for (const model of allowedModelIds(input.allowed[provider.id])) {
      offers.push({ provider: provider.id, model });
    }
  }
  for (const provider of input.custom ?? []) {
    if (!provider.ready) continue;
    for (const model of allowedModelIds(provider.models)) offers.push({ provider: provider.id, model });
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
