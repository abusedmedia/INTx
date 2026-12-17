import { readConnectionRequired, readPickerRequired } from "../../tools/connection.ts";

export const CACHE_TTL_MIN = 60;
/** Workers KV allows 25 MiB per value; Activities still clips runs at 100k. */
export const MAX_TOOL_CACHE_PAYLOAD = 25 * 1024 * 1024;
export const CACHE_TTL_MAX = 604_800;
export const CACHE_TTL_DEFAULT = 3600;

export type ToolCacheSettings = {
  enabled: boolean;
  ttlSeconds: number;
};

export type ToolCacheConfig = ToolCacheSettings & {
  generation: number;
};

export type ToolCacheSlot = {
  hit: boolean;
  output: string;
  store: (output: string) => Promise<void>;
};

type CacheRow = {
  cache_enabled: number;
  cache_ttl_seconds: number;
  cache_generation: number;
};

const miss: ToolCacheSlot = { hit: false, output: "", store: async () => {} };

export function normalizeCacheSettings(enabled: unknown, ttl: unknown): ToolCacheSettings | { error: string } {
  if (typeof enabled !== "boolean") return { error: "Turn cache on or off." };
  const ttlSeconds = readTtl(ttl);
  if (typeof ttlSeconds !== "number") return { error: ttlSeconds };
  return { enabled, ttlSeconds };
}

export function readCachePatch(
  body: { cacheEnabled?: unknown; cacheTtlSeconds?: unknown } | null,
): ToolCacheSettings | { error: string } | undefined {
  if (!body || (body.cacheEnabled === undefined && body.cacheTtlSeconds === undefined)) return undefined;
  return normalizeCacheSettings(
    body.cacheEnabled === undefined ? false : body.cacheEnabled,
    body.cacheTtlSeconds === undefined ? CACHE_TTL_DEFAULT : body.cacheTtlSeconds,
  );
}

export function stableJson(value: unknown): string {
  const sorted = sortValue(value);
  if (sorted === undefined) return "null";
  return JSON.stringify(sorted) ?? "null";
}

export async function inputDigest(input: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableJson(input)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function buildCacheKey(toolKey: string, userId: string, digest: string, generation: number): string {
  return `tc:v1:${toolKey}:${userId}:${digest}:${generation}`;
}

export function cacheableOutput(output: string): boolean {
  if (output.length > MAX_TOOL_CACHE_PAYLOAD) return false;
  if (readConnectionRequired(output) || readPickerRequired(output)) return false;
  const trimmed = output.trim();
  if (!trimmed.startsWith("{")) return true;
  try {
    const parsed = JSON.parse(trimmed) as { error?: unknown };
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      typeof parsed.error === "string" &&
      parsed.error.length > 0
    ) {
      return false;
    }
  } catch {
    return true;
  }
  return true;
}

export async function readToolCacheConfig(env: Env, toolKey: string): Promise<ToolCacheConfig | null> {
  const instance = await env.DB.prepare(
    `SELECT cache_enabled, cache_ttl_seconds, cache_generation FROM tool_instances WHERE key = ?`,
  )
    .bind(toolKey)
    .first<CacheRow>();
  if (instance) return configFrom(instance);
  const crafted = await env.DB.prepare(
    `SELECT cache_enabled, cache_ttl_seconds, cache_generation FROM crafted_tools WHERE key = ?`,
  )
    .bind(toolKey)
    .first<CacheRow>();
  return crafted ? configFrom(crafted) : null;
}

export async function openToolCache(
  env: Env,
  options: { toolKey: string; callKey?: string; userId: string; input: unknown },
): Promise<ToolCacheSlot> {
  const userId = options.userId.trim();
  const kv = env.TOOL_CACHE;
  if (!userId || !kv) return miss;
  const config = await readToolCacheConfig(env, options.toolKey);
  if (!config?.enabled) return miss;
  const callKey = options.callKey?.trim() || options.toolKey;
  const material = callKey !== options.toolKey ? { call: callKey, input: options.input } : options.input;
  let key: string;
  try {
    key = buildCacheKey(options.toolKey, userId, await inputDigest(material), config.generation);
  } catch {
    return miss;
  }
  let cached: string | null;
  try {
    cached = await kv.get(key);
  } catch {
    return miss;
  }
  if (typeof cached === "string") return { hit: true, output: cached, store: async () => {} };
  return {
    hit: false,
    output: "",
    store: async (output: string) => {
      if (!cacheableOutput(output)) return;
      try {
        await kv.put(key, output, { expirationTtl: config.ttlSeconds });
      } catch {
        // A cache write must not change the tool result.
      }
    },
  };
}

export async function writeToolCacheSettings(env: Env, toolKey: string, settings: ToolCacheSettings): Promise<boolean> {
  const now = new Date().toISOString();
  const enabled = settings.enabled ? 1 : 0;
  const instance = await env.DB.prepare(
    "UPDATE tool_instances SET cache_enabled = ?, cache_ttl_seconds = ?, updated_at = ? WHERE key = ?",
  )
    .bind(enabled, settings.ttlSeconds, now, toolKey)
    .run();
  if ((instance.meta.changes ?? 0) > 0) return true;
  const crafted = await env.DB.prepare(
    "UPDATE crafted_tools SET cache_enabled = ?, cache_ttl_seconds = ?, updated_at = ? WHERE key = ?",
  )
    .bind(enabled, settings.ttlSeconds, now, toolKey)
    .run();
  return (crafted.meta.changes ?? 0) > 0;
}

export async function bumpToolCacheGeneration(env: Env, toolKey: string): Promise<boolean> {
  const now = new Date().toISOString();
  const instance = await env.DB.prepare(
    "UPDATE tool_instances SET cache_generation = cache_generation + 1, updated_at = ? WHERE key = ?",
  )
    .bind(now, toolKey)
    .run();
  if ((instance.meta.changes ?? 0) > 0) return true;
  const crafted = await env.DB.prepare(
    "UPDATE crafted_tools SET cache_generation = cache_generation + 1, updated_at = ? WHERE key = ?",
  )
    .bind(now, toolKey)
    .run();
  return (crafted.meta.changes ?? 0) > 0;
}

export function purgeToolCache(env: Env, toolKey: string): Promise<boolean> {
  return bumpToolCacheGeneration(env, toolKey);
}

function readTtl(ttl: unknown): number | string {
  if (typeof ttl !== "number" || !Number.isInteger(ttl)) return "Set cache time in whole seconds.";
  if (ttl < CACHE_TTL_MIN || ttl > CACHE_TTL_MAX) {
    return `Set cache time from ${CACHE_TTL_MIN} to ${CACHE_TTL_MAX} seconds.`;
  }
  return ttl;
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (!value || typeof value !== "object") return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const item = (value as Record<string, unknown>)[key];
    if (item === undefined) continue;
    sorted[key] = sortValue(item);
  }
  return sorted;
}

function configFrom(row: CacheRow): ToolCacheConfig {
  return {
    enabled: row.cache_enabled === 1,
    ttlSeconds: clampTtl(row.cache_ttl_seconds),
    generation: Number.isInteger(row.cache_generation) ? row.cache_generation : 0,
  };
}

function clampTtl(value: number): number {
  if (!Number.isInteger(value)) return CACHE_TTL_DEFAULT;
  if (value < CACHE_TTL_MIN) return CACHE_TTL_MIN;
  if (value > CACHE_TTL_MAX) return CACHE_TTL_MAX;
  return value;
}
