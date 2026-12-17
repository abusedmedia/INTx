import assert from "node:assert/strict";
import test from "node:test";
import { connectionRequired, pickerRequired } from "../../tools/connection.ts";
import { MAX_TOOL_RUN_PAYLOAD } from "../activities/tool-runs-db.ts";
import {
  buildCacheKey,
  bumpToolCacheGeneration,
  cacheableOutput,
  MAX_TOOL_CACHE_PAYLOAD,
  normalizeCacheSettings,
  openToolCache,
  stableJson,
} from "./tool-cache.ts";

test("stable JSON sorts object keys and keeps array order", () => {
  assert.equal(stableJson({ b: 1, a: { d: true, c: [2, { z: 1, y: 2 }] } }), stableJson({ a: { c: [2, { y: 2, z: 1 }], d: true }, b: 1 }));
  assert.notEqual(stableJson({ a: 1, b: 2 }), stableJson({ a: 2, b: 1 }));
  assert.notEqual(stableJson([1, 2]), stableJson([2, 1]));
});

test("a cache key names the tool, the person, the input, and the generation", async () => {
  const digest = "a".repeat(64);
  assert.equal(buildCacheKey("lookup_notes", "user-1", digest, 3), `tc:v1:lookup_notes:user-1:${digest}:3`);
  const accepted = normalizeCacheSettings(true, 60);
  assert.equal("ttlSeconds" in accepted ? accepted.ttlSeconds : 0, 60);
  assert.equal("error" in normalizeCacheSettings(true, 59), true);
  assert.equal("error" in normalizeCacheSettings(true, 604801), true);
  assert.equal("error" in normalizeCacheSettings("yes", 3600), true);
});

test("a response is stored for one person and one input, then dropped when the generation changes", async () => {
  const db = memoryDb({ enabled: 1, ttl: 120, generation: 2 });
  const kv = memoryKv();
  const env = fakeEnv(db, kv);
  const first = await openToolCache(env, { toolKey: "lookup_notes", userId: "user-1", input: { q: "a" } });
  assert.equal(first.hit, false);
  await first.store('{"ok":true}');
  const hit = await openToolCache(env, { toolKey: "lookup_notes", userId: "user-1", input: { q: "a" } });
  assert.equal(hit.hit, true);
  assert.equal(hit.output, '{"ok":true}');
  const otherPerson = await openToolCache(env, { toolKey: "lookup_notes", userId: "user-2", input: { q: "a" } });
  assert.equal(otherPerson.hit, false);
  const otherInput = await openToolCache(env, { toolKey: "lookup_notes", userId: "user-1", input: { q: "b" } });
  assert.equal(otherInput.hit, false);
  const anon = await openToolCache(env, { toolKey: "lookup_notes", userId: "", input: { q: "a" } });
  assert.equal(anon.hit, false);
  await anon.store('{"ok":true}');
  assert.equal(kv.store.size, 1);

  const bumped = await bumpToolCacheGeneration(env, "lookup_notes");
  assert.equal(bumped, true);
  assert.equal(db.row?.generation, 3);
  const after = await openToolCache(env, { toolKey: "lookup_notes", userId: "user-1", input: { q: "a" } });
  assert.equal(after.hit, false);
});

test("two calls on one tool do not share a response", async () => {
  const db = memoryDb({ enabled: 1, ttl: 120, generation: 0 });
  const kv = memoryKv();
  const env = fakeEnv(db, kv);
  const left = await openToolCache(env, { toolKey: "server", callKey: "remote_a", userId: "user-1", input: { q: "a" } });
  await left.store('{"from":"a"}');
  const right = await openToolCache(env, { toolKey: "server", callKey: "remote_b", userId: "user-1", input: { q: "a" } });
  assert.equal(right.hit, false);
});

test("failures and oversized responses are not stored", async () => {
  const db = memoryDb({ enabled: 1, ttl: 120, generation: 0 });
  const kv = memoryKv();
  const env = fakeEnv(db, kv);
  const opened = await openToolCache(env, { toolKey: "lookup_notes", userId: "user-1", input: {} });
  await opened.store(JSON.stringify({ error: "The tool call failed." }));
  await opened.store(connectionRequired("lookup_notes", "Mail", "personal"));
  await opened.store(pickerRequired("t0123456789abcdef0123", "Google Drive", "shared", "drive"));
  assert.equal(kv.store.size, 0);
  const large = await openToolCache(env, { toolKey: "lookup_notes", userId: "user-1", input: { page: 1 } });
  await large.store("x".repeat(MAX_TOOL_RUN_PAYLOAD + 1));
  assert.equal(kv.store.size, 1);
  assert.equal(cacheableOutput("x".repeat(MAX_TOOL_RUN_PAYLOAD)), true);
  assert.equal(cacheableOutput({ length: MAX_TOOL_CACHE_PAYLOAD + 1 } as unknown as string), false);
  assert.equal(cacheableOutput('{"error":""}'), true);
  assert.equal(cacheableOutput("plain text"), true);
  const off = memoryDb({ enabled: 0, ttl: 120, generation: 0 });
  const offKv = memoryKv();
  const closed = await openToolCache(fakeEnv(off, offKv), { toolKey: "lookup_notes", userId: "user-1", input: {} });
  await closed.store('{"ok":true}');
  assert.equal(offKv.store.size, 0);
});

test("caching stays off when KV is not bound", async () => {
  const db = memoryDb({ enabled: 1, ttl: 120, generation: 0 });
  const opened = await openToolCache(fakeEnv(db, null), { toolKey: "lookup_notes", userId: "user-1", input: { q: "a" } });
  assert.equal(opened.hit, false);
  await opened.store('{"ok":true}');
  const again = await openToolCache(fakeEnv(db, null), { toolKey: "lookup_notes", userId: "user-1", input: { q: "a" } });
  assert.equal(again.hit, false);
});

type CacheState = { enabled: number; ttl: number; generation: number };

function memoryKv(): { store: Map<string, string>; get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(key) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    async put(key, value) {
      store.set(key, value);
    },
  };
}

function memoryDb(initial: CacheState | null): { row: CacheState | null } {
  return { row: initial ? { ...initial } : null };
}

function fakeEnv(db: { row: CacheState | null }, kv: { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> } | null): Env {
  return {
    TOOL_CACHE: kv ?? undefined,
    DB: {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async first() {
                if (!db.row || !sql.includes("cache_enabled")) return null;
                if (sql.includes("tool_instances")) {
                  return {
                    cache_enabled: db.row.enabled,
                    cache_ttl_seconds: db.row.ttl,
                    cache_generation: db.row.generation,
                  };
                }
                return null;
              },
              async run() {
                if (!db.row) return { meta: { changes: 0 } };
                if (sql.includes("cache_generation = cache_generation + 1") && sql.includes("tool_instances")) {
                  db.row = { ...db.row, generation: db.row.generation + 1 };
                  return { meta: { changes: 1 } };
                }
                if (sql.includes("cache_enabled = ?") && sql.includes("tool_instances")) {
                  db.row = { ...db.row, enabled: Number(args[0]), ttl: Number(args[1]) };
                  return { meta: { changes: 1 } };
                }
                return { meta: { changes: 0 } };
              },
            };
          },
        };
      },
    },
  } as unknown as Env;
}
