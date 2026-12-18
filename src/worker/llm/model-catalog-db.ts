import {
  mergeModelCatalog,
  normalizeCatalogModels,
  type CatalogModel,
} from "../../llm-model-catalog.ts";

const LLM_MODEL_CATALOG_KEY = "llm_model_catalog";

async function readRawCatalog(env: Env): Promise<CatalogModel[]> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(LLM_MODEL_CATALOG_KEY)
    .first<{ value: string }>();
  if (!row?.value?.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.value);
  } catch {
    return [];
  }
  const normalized = normalizeCatalogModels(parsed);
  return "error" in normalized ? [] : normalized;
}

export async function readModelCatalog(env: Env): Promise<CatalogModel[]> {
  return mergeModelCatalog(await readRawCatalog(env), env.AI_MODEL);
}

export async function writeModelCatalog(env: Env, models: CatalogModel[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(LLM_MODEL_CATALOG_KEY, JSON.stringify(models), now)
    .run();
}