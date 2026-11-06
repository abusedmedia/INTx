import {
  findOffer,
  modelRefKey,
  parseModelRefKey,
  resolveAgentDefaultModel,
  type LlmModelRef,
} from "../../llm-providers.ts";
import { readAppModel, readLlmOffers } from "../llm/llm-config.ts";
import { DEFAULT_AGENT_INSTRUCTIONS, normalizeAgentPrompt } from "./agents-defaults.ts";

const PROMPT_KEY = "agent_prompt";
const MODEL_KEY = "agent_model";

async function readSetting(env: Env, key: string): Promise<string> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? "";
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

/** The prompt saved in Settings. Empty until one is saved. */
export async function readStoredAgentPrompt(env: Env): Promise<string> {
  return (await readSetting(env, PROMPT_KEY)).trim();
}

/** Instructions a new agent starts with. */
export async function readAgentPrompt(env: Env): Promise<string> {
  return (await readStoredAgentPrompt(env)) || DEFAULT_AGENT_INSTRUCTIONS;
}

export async function writeAgentPrompt(env: Env, value: string): Promise<string | null> {
  const normalized = normalizeAgentPrompt(value);
  if ("error" in normalized) return normalized.error;
  if (!normalized.prompt) {
    await deleteSetting(env, PROMPT_KEY);
    return null;
  }
  await writeSetting(env, PROMPT_KEY, normalized.prompt);
  return null;
}

/** The model saved for new agents. Null until one is saved. */
export async function readAgentModel(env: Env): Promise<LlmModelRef | null> {
  return parseModelRefKey(await readSetting(env, MODEL_KEY));
}

export async function writeAgentModel(env: Env, ref: LlmModelRef): Promise<string | null> {
  const offers = await readLlmOffers(env);
  if (!findOffer(offers, ref.provider, ref.model)) {
    return "Choose a model from the ones this deployment offers.";
  }
  await writeSetting(env, MODEL_KEY, modelRefKey(ref));
  return null;
}

export async function resolveStoredAgentModel(env: Env): Promise<LlmModelRef> {
  const [offers, saved, appModel] = await Promise.all([
    readLlmOffers(env),
    readAgentModel(env),
    readAppModel(env),
  ]);
  return resolveAgentDefaultModel(offers, saved, appModel, env.AI_MODEL);
}
