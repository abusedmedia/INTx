import { isCustomProviderId, workerSecretValue } from "../../llm-custom-provider.ts";
import {
  chatCompletionsUrl,
  emptyAllowed,
  findOffer,
  isLlmProviderId,
  LLM_PROVIDERS,
  LLM_PROVIDER_IDS,
  llmKeysPresent,
  llmProvider,
  llmProviderSecret,
  modelRefKey,
  normalizeAllowedModels,
  normalizeCustomModels,
  offeredModels,
  parseModelRefKey,
  parseStoredAllowed,
  providerChatCompletionsUrl,
  providerResponsesUrl,
  providerSecretValue,
  resolveAgentModel,
  resolveAppModel,
  type LlmAllowedModel,
  type LlmAllowedModelInput,
  type LlmApiKind,
  type LlmModelRef,
  type LlmProviderId,
  type LlmSecretName,
} from "../../llm-providers.ts";
import { listCustomProviders, readCustomProvider } from "./custom-provider-db.ts";

export type CustomProviderView = {
  id: string;
  name: string;
  baseUrl: string;
  secretName: string;
  secretSet: boolean;
  models: LlmAllowedModel[];
};

export type LlmPublicConfig = {
  allowed: Record<LlmProviderId, LlmAllowedModel[]>;
  apiKeys: Record<LlmProviderId, boolean>;
  cloudflareDefault: string;
  custom: CustomProviderView[];
};

export type LlmRuntimeConfig = {
  provider: string;
  model: string;
  apiKey: string | null;
  apiKind: LlmApiKind;
  label: string;
  secretEnv: string | null;
  chatUrl: string | null;
  responsesUrl: string | null;
};

function allowedKey(provider: string): string {
  return `llm_allowed_${provider}`;
}

function defaultKey(provider: string): string {
  return `llm_default_${provider}`;
}

function modelKey(provider: string): string {
  return `llm_model_${provider}`;
}

const APP_MODEL_KEY = "app_model";

async function readSettingMap(env: Env, keys: string[]): Promise<Map<string, string>> {
  const placeholders = keys.map(() => "?").join(", ");
  const result = await env.DB.prepare(`SELECT key, value FROM settings WHERE key IN (${placeholders})`)
    .bind(...keys)
    .all<{ key: string; value: string }>();
  return new Map(result.results.map((row) => [row.key, row.value]));
}

async function writeSetting(env: Env, key: string, value: string): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(key, value, now)
    .run();
}

async function deleteSetting(env: Env, key: string): Promise<void> {
  await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
}

function storedModels(stored: Map<string, string>, provider: LlmProviderId): LlmAllowedModel[] {
  const legacy =
    provider === "cloudflare"
      ? stored.get(modelKey("cloudflare"))?.trim() || stored.get("ai_model")?.trim() || ""
      : (stored.get(modelKey(provider))?.trim() ?? "");
  const listRaw = stored.get(allowedKey(provider));
  return parseStoredAllowed(listRaw === undefined ? null : listRaw, legacy);
}

function secretBag(env: Env): Partial<Record<LlmSecretName, string | undefined>> {
  const bag: Partial<Record<LlmSecretName, string | undefined>> = {};
  for (const id of LLM_PROVIDER_IDS) {
    const name = llmProviderSecret(id);
    if (!name) continue;
    const raw = env[name];
    bag[name] = typeof raw === "string" ? raw : undefined;
  }
  return bag;
}

export async function readLlmPublic(env: Env): Promise<LlmPublicConfig> {
  const customRows = await listCustomProviders(env);
  const keys = ["ai_model"];
  for (const id of LLM_PROVIDER_IDS) keys.push(allowedKey(id), modelKey(id));
  for (const row of customRows) keys.push(allowedKey(row.id));
  const stored = await readSettingMap(env, keys);
  const allowed = emptyAllowed();
  for (const id of LLM_PROVIDER_IDS) allowed[id] = storedModels(stored, id);
  const custom: CustomProviderView[] = customRows.map((row) => ({
    id: row.id,
    name: row.name,
    baseUrl: row.baseUrl,
    secretName: row.secretName,
    secretSet: Boolean(workerSecretValue(env, row.secretName)),
    models: parseStoredAllowed(stored.has(allowedKey(row.id)) ? stored.get(allowedKey(row.id)) ?? null : null, ""),
  }));
  return {
    allowed,
    apiKeys: llmKeysPresent(secretBag(env)),
    cloudflareDefault: env.AI_MODEL,
    custom,
  };
}

export function offersFromPublic(pub: LlmPublicConfig): LlmModelRef[] {
  return offeredModels({
    allowed: pub.allowed,
    keys: pub.apiKeys,
    cloudflareModel: pub.cloudflareDefault,
    custom: pub.custom.map((item) => ({ id: item.id, ready: item.secretSet, models: item.models })),
  });
}

export async function readLlmOffers(env: Env): Promise<LlmModelRef[]> {
  return offersFromPublic(await readLlmPublic(env));
}

export async function readLlmCatalog(env: Env): Promise<{
  models: LlmModelRef[];
  providers: { id: string; label: string }[];
}> {
  const pub = await readLlmPublic(env);
  const models = offersFromPublic(pub);
  const providers = [
    ...LLM_PROVIDERS.filter((item) => models.some((model) => model.provider === item.id)).map((item) => ({
      id: item.id,
      label: item.label,
    })),
    ...pub.custom
      .filter((item) => models.some((model) => model.provider === item.id))
      .map((item) => ({ id: item.id, label: item.name })),
  ];
  return { models, providers };
}

export async function readLlmRuntime(
  env: Env,
  agent: { provider: string; model: string },
): Promise<LlmRuntimeConfig> {
  const pub = await readLlmPublic(env);
  const offers = offersFromPublic(pub);
  const needsDefault = !agent.provider.trim() && !agent.model.trim();
  const appModel = needsDefault ? await readAppModel(env) : null;
  const resolved = resolveAgentModel(offers, agent, env.AI_MODEL, appModel);
  if (!resolved?.model) {
    throw new Error(
      agent.provider.trim() || agent.model.trim()
        ? "Choose a model for this agent. The saved model is no longer available."
        : "Add a model in Models.",
    );
  }
  if (isLlmProviderId(resolved.provider)) {
    const info = llmProvider(resolved.provider);
    return {
      provider: resolved.provider,
      model: resolved.model,
      apiKey: providerSecretValue(secretBag(env), resolved.provider),
      apiKind: info.apiKind,
      label: info.label,
      secretEnv: info.secretEnv,
      chatUrl: providerChatCompletionsUrl(resolved.provider),
      responsesUrl: providerResponsesUrl(resolved.provider),
    };
  }
  const custom = pub.custom.find((item) => item.id === resolved.provider);
  if (!custom) {
    throw new Error("Choose a model for this agent. The saved model is no longer available.");
  }
  return {
    provider: custom.id,
    model: resolved.model,
    apiKey: workerSecretValue(env, custom.secretName),
    apiKind: "openai_compatible",
    label: custom.name,
    secretEnv: custom.secretName,
    chatUrl: chatCompletionsUrl(custom.baseUrl),
    responsesUrl: null,
  };
}

export async function writeLlmSettings(
  env: Env,
  input: { provider: string; models?: Array<string | LlmAllowedModelInput>; model?: string },
): Promise<string | null> {
  const models = input.models ?? ((input.model ?? "").trim() ? [(input.model ?? "").trim()] : []);
  if (!isLlmProviderId(input.provider)) {
    if (!isCustomProviderId(input.provider)) return "Choose a provider.";
    const row = await readCustomProvider(env, input.provider);
    if (!row) return "Choose a provider.";
    const normalized = normalizeCustomModels(models);
    if (!normalized.ok) return normalized.error;
    await writeSetting(env, allowedKey(input.provider), JSON.stringify(normalized.models));
    await deleteSetting(env, defaultKey(input.provider));
    if (normalized.models.length > 0) {
      await writeSetting(env, modelKey(input.provider), normalized.models[0]?.id ?? "");
    } else {
      await deleteSetting(env, modelKey(input.provider));
    }
    return null;
  }
  const provider = input.provider;
  const normalized = normalizeAllowedModels(provider, models);
  if (!normalized.ok) return normalized.error;

  await writeSetting(env, allowedKey(provider), JSON.stringify(normalized.models));
  await deleteSetting(env, defaultKey(provider));
  if (normalized.models.length > 0) {
    await writeSetting(env, modelKey(provider), normalized.models[0]?.id ?? "");
  } else {
    await deleteSetting(env, modelKey(provider));
  }
  if (provider === "cloudflare") {
    if (normalized.models.length === 0) await deleteSetting(env, "ai_model");
    else await writeSetting(env, "ai_model", normalized.models[0]?.id ?? "");
  }
  return null;
}

export async function readAppModel(env: Env): Promise<LlmModelRef | null> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(APP_MODEL_KEY)
    .first<{ value: string }>();
  return parseModelRefKey(row?.value ?? "");
}

export async function writeAppModel(env: Env, ref: LlmModelRef): Promise<string | null> {
  const offers = await readLlmOffers(env);
  if (!findOffer(offers, ref.provider, ref.model)) {
    return "Choose a model from the ones this deployment offers.";
  }
  await writeSetting(env, APP_MODEL_KEY, modelRefKey(ref));
  return null;
}

export async function resolveStoredAppModel(env: Env): Promise<LlmModelRef> {
  const offers = await readLlmOffers(env);
  return resolveAppModel(offers, await readAppModel(env), env.AI_MODEL);
}
