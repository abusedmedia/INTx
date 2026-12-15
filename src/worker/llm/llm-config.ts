import {
  emptyAllowed,
  findOffer,
  isLlmProviderId,
  LLM_PROVIDER_IDS,
  llmKeysPresent,
  llmProviderSecret,
  modelRefKey,
  normalizeAllowedModels,
  offeredModels,
  parseModelRefKey,
  parseStoredAllowed,
  providerSecretValue,
  resolveAgentModel,
  resolveAppModel,
  type LlmAllowedModel,
  type LlmAllowedModelInput,
  type LlmModelRef,
  type LlmProviderId,
  type LlmSecretName,
} from "../../llm-providers.ts";

export type LlmPublicConfig = {
  allowed: Record<LlmProviderId, LlmAllowedModel[]>;
  apiKeys: Record<LlmProviderId, boolean>;
  cloudflareDefault: string;
};

export type LlmRuntimeConfig = {
  provider: LlmProviderId;
  model: string;
  apiKey: string | null;
};

function allowedKey(provider: LlmProviderId): string {
  return `llm_allowed_${provider}`;
}

function defaultKey(provider: LlmProviderId): string {
  return `llm_default_${provider}`;
}

function modelKey(provider: LlmProviderId): string {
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
  const keys = ["ai_model"];
  for (const id of LLM_PROVIDER_IDS) {
    keys.push(allowedKey(id), modelKey(id));
  }
  const stored = await readSettingMap(env, keys);
  const allowed = emptyAllowed();
  for (const id of LLM_PROVIDER_IDS) allowed[id] = storedModels(stored, id);
  return {
    allowed,
    apiKeys: llmKeysPresent(secretBag(env)),
    cloudflareDefault: env.AI_MODEL,
  };
}

export async function readLlmOffers(env: Env): Promise<LlmModelRef[]> {
  const pub = await readLlmPublic(env);
  return offeredModels({
    allowed: pub.allowed,
    keys: pub.apiKeys,
    cloudflareModel: pub.cloudflareDefault,
  });
}

export async function readLlmRuntime(
  env: Env,
  agent: { provider: string; model: string },
): Promise<LlmRuntimeConfig> {
  const offers = await readLlmOffers(env);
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
  return {
    provider: resolved.provider,
    model: resolved.model,
    apiKey: providerSecretValue(secretBag(env), resolved.provider),
  };
}

export async function writeLlmSettings(
  env: Env,
  input: { provider: string; models?: Array<string | LlmAllowedModelInput>; model?: string },
): Promise<string | null> {
  if (!isLlmProviderId(input.provider)) {
    return "Choose a provider.";
  }
  const provider = input.provider;
  const models = input.models ?? ((input.model ?? "").trim() ? [(input.model ?? "").trim()] : []);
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
