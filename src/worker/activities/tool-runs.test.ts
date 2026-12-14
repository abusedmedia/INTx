import assert from "node:assert/strict";
import test from "node:test";
import { clipToolRunPayload, MAX_TOOL_RUN_PAYLOAD, rememberToolRun } from "./tool-runs-db.ts";

test("a tool call records who ran it, the payload, and whether it finished", async () => {
  const inserts: unknown[][] = [];
  const env = {
    DB: {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async run() {
                if (sql.includes("INSERT INTO tool_runs")) inserts.push(args);
              },
            };
          },
        };
      },
    },
  } as unknown as Env;
  await rememberToolRun(env, {
    toolKey: "add_numbers",
    userId: "user-1",
    trigger: "agent",
    status: "done",
    error: null,
    input: { a: 1, b: 2 },
    output: '{"sum":3}',
    startedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0]?.[1], "add_numbers");
  assert.equal(inserts[0]?.[2], "user-1");
  assert.equal(inserts[0]?.[3], "");
  assert.equal(inserts[0]?.[4], "agent");
  assert.equal(inserts[0]?.[5], "done");
  assert.equal(inserts[0]?.[6], null);
  assert.equal(inserts[0]?.[7], '{"a":1,"b":2}');
  assert.equal(inserts[0]?.[8], '{"sum":3}');
  assert.equal(inserts[0]?.[9], "2026-01-01T00:00:00.000Z");
  assert.equal(typeof inserts[0]?.[10], "string");

  await rememberToolRun(env, {
    toolKey: "add_numbers",
    userId: "",
    caller: "billing-cron",
    trigger: "api",
    status: "done",
    error: null,
    input: {},
    output: "ok",
  });
  assert.equal(inserts[1]?.[2], null);
  assert.equal(inserts[1]?.[3], "billing-cron");
  assert.equal(inserts[1]?.[4], "api");
  assert.equal(inserts[1]?.[7], "{}");
  assert.equal(inserts[1]?.[8], "ok");
});

test("a priced tool call stores the ledger tokens and the USD", async () => {
  const inserts: unknown[][] = [];
  const env = {
    DB: {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async run() {
                if (sql.includes("INSERT INTO tool_runs")) inserts.push(args);
              },
            };
          },
        };
      },
    },
  } as unknown as Env;
  await rememberToolRun(env, {
    toolKey: "hubspot",
    userId: "user-1",
    trigger: "agent",
    status: "done",
    error: null,
    input: {},
    output: "ok",
    costUsd: 0.0005,
    promptTokens: 1000,
    completionTokens: 0,
  });
  assert.equal(inserts[0]?.[11], 0.0005);
  assert.equal(inserts[0]?.[12], 1000);
  assert.equal(inserts[0]?.[13], 0);
  assert.equal(inserts[0]?.[14], 0);
});

test("a cache hit is recorded without cost and marked in Activities", async () => {
  const inserts: unknown[][] = [];
  const env = {
    DB: {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async run() {
                if (sql.includes("INSERT INTO tool_runs")) inserts.push(args);
              },
            };
          },
        };
      },
    },
  } as unknown as Env;
  const { rememberToolCacheHit } = await import("./tool-runs-db.ts");
  await rememberToolCacheHit(env, {
    toolKey: "lookup",
    userId: "user-1",
    trigger: "agent",
    input: { q: "a" },
    output: '{"cached":true}',
  });
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0]?.[5], "done");
  assert.equal(inserts[0]?.[11], null);
  assert.equal(inserts[0]?.[14], 1);
});

test("a failed activity write does not throw", async () => {
  const env = {
    DB: {
      prepare() {
        return {
          bind() {
            return {
              async run() {
                throw new Error("d1 down");
              },
            };
          },
        };
      },
    },
  } as unknown as Env;
  await rememberToolRun(env, {
    toolKey: "add_numbers",
    userId: "",
    trigger: "schedule",
    status: "error",
    error: "nope",
    input: { when: "now" },
  });
});

test("clips a long tool run payload", () => {
  const long = "x".repeat(MAX_TOOL_RUN_PAYLOAD + 10);
  const clipped = clipToolRunPayload(long);
  assert.equal(clipped.length, MAX_TOOL_RUN_PAYLOAD + 1);
  assert.ok(clipped.endsWith("…"));
  assert.equal(clipToolRunPayload({ ok: true }), '{"ok":true}');
});
