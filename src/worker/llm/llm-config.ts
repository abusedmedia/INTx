import {
  findOffer,
  isLlmProviderId,
  llmKeysPresent,
  modelRefKey,
  normalizeAllowedModels,
  offeredModels,
  parseModelRefKey,
  parseStoredAllowed,
  resolveAgentModel,
  resolveInterfaceModel,
  type LlmModelRef,
  type LlmProviderId,
} from "../../llm-providers";

export type LlmPublicConfig = {
  allowed: Record<LlmProviderId, string[]>;
  apiKeys: { openai: boolean; anthropic: boolean };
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

const INTERFACE_MODEL_KEY = "interface_model";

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

function storedModels(stored: Map<string, string>, provider: LlmProviderId): string[] {
  const legacy =
    provider === "cloudflare"
      ? stored.get(modelKey("cloudflare"))?.trim() || stored.get("ai_model")?.trim() || ""
      : (stored.get(modelKey(provider))?.trim() ?? "");
  const listRaw = stored.get(allowedKey(provider));
  return parseStoredAllowed(listRaw === undefined ? null : listRaw, legacy);
}

export async function readLlmPublic(env: Env): Promise<LlmPublicConfig> {
  const stored = await readSettingMap(env, [
    allowedKey("cloudflare"),
    allowedKey("openai"),
    allowedKey("anthropic"),
    modelKey("cloudflare"),
    modelKey("openai"),
    modelKey("anthropic"),
    "ai_model",
  ]);
  return {
    allowed: {
      cloudflare: storedModels(stored, "cloudflare"),
      openai: storedModels(stored, "openai"),
      anthropic: storedModels(stored, "anthropic"),
    },
    apiKeys: llmKeysPresent({ openai: env.OPENAI_API_KEY, anthropic: env.ANTHROPIC_API_KEY }),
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
  const interfaceModel = needsDefault ? await readInterfaceModel(env) : null;
  const resolved = resolveAgentModel(offers, agent, env.AI_MODEL, interfaceModel);
  if (!resolved?.model) {
    throw new Error(
      agent.provider.trim() || agent.model.trim()
        ? "Choose a model for this agent. The saved model is no longer available."
        : "Add a model in Settings.",
    );
  }
  if (resolved.provider === "cloudflare") {
    return { provider: resolved.provider, model: resolved.model, apiKey: null };
  }
  const raw = resolved.provider === "openai" ? env.OPENAI_API_KEY : env.ANTHROPIC_API_KEY;
  const apiKey = typeof raw === "string" ? raw.trim() : "";
  return { provider: resolved.provider, model: resolved.model, apiKey: apiKey || null };
}

export async function writeLlmSettings(
  env: Env,
  input: { provider: string; models?: string[]; model?: string },
): Promise<string | null> {
  if (!isLlmProviderId(input.provider)) {
    return "Choose Cloudflare, OpenAI, or Anthropic.";
  }
  const provider = input.provider;
  const models = input.models ?? ((input.model ?? "").trim() ? [(input.model ?? "").trim()] : []);
  const normalized = normalizeAllowedModels(provider, models);
  if (!normalized.ok) return normalized.error;

  await writeSetting(env, allowedKey(provider), JSON.stringify(normalized.models));
  await deleteSetting(env, defaultKey(provider));
  if (normalized.models.length > 0) {
    await writeSetting(env, modelKey(provider), normalized.models[0] ?? "");
  } else {
    await deleteSetting(env, modelKey(provider));
  }
  if (provider === "cloudflare") {
    if (normalized.models.length === 0) await deleteSetting(env, "ai_model");
    else await writeSetting(env, "ai_model", normalized.models[0] ?? "");
  }
  return null;
}

export async function readInterfaceModel(env: Env): Promise<LlmModelRef | null> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(INTERFACE_MODEL_KEY)
    .first<{ value: string }>();
  return parseModelRefKey(row?.value ?? "");
}

export async function writeInterfaceModel(env: Env, ref: LlmModelRef): Promise<string | null> {
  const offers = await readLlmOffers(env);
  if (!findOffer(offers, ref.provider, ref.model)) {
    return "Choose a model from the ones this deployment offers.";
  }
  await writeSetting(env, INTERFACE_MODEL_KEY, modelRefKey(ref));
  return null;
}

export async function resolveStoredInterfaceModel(env: Env): Promise<LlmModelRef> {
  const offers = await readLlmOffers(env);
  return resolveInterfaceModel(offers, await readInterfaceModel(env), env.AI_MODEL);
}
