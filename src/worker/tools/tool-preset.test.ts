import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { oauthInstanceKey } from "../../tools/connection.ts";
import { isToolKey } from "../../tools/select.ts";
import type { ToolParameters, ToolPlugin } from "../../tools/types.ts";
import { resolveFollowKey } from "./followup-run.ts";
import {
  buildPresetPlugin,
  mergePresetPayload,
  parsePresetKey,
  preparePluginCall,
  presetCallableKey,
  presetCapable,
  readToolPresetsInput,
} from "./tool-preset.ts";
import { readToolGrantsInput } from "./tool-preset-grants.ts";

const INSTANCE_KEY = "t0123456789abcdef0123";

const GMAIL_PARAMS: ToolParameters = {
  type: "object",
  properties: {
    operation: { type: "string", enum: ["search", "get"] },
    query: { type: "string" },
    pageToken: { type: "string" },
    messageId: { type: "string" },
  },
  required: ["operation"],
};

const POSTGRES_PARAMS: ToolParameters = {
  type: "object",
  properties: {
    sql: { type: "string" },
    params: { type: "array" },
  },
  required: ["sql"],
};

describe("tool presets — eligibility and deterministic keys", () => {
  it("allows template instances and excludes MCP and code tools", () => {
    assert.equal(presetCapable({ pluginKey: "gmail" }), true);
    assert.equal(presetCapable({ pluginKey: "postgres" }), true);
    assert.equal(presetCapable({ pluginKey: "http_request" }), true);
    assert.equal(presetCapable({ pluginKey: "mcp_server" }), false);
    assert.equal(presetCapable(undefined), false);
    assert.equal(presetCapable(null), false);
  });

  it("builds deterministic callable keys compatible with isToolKey and oauthInstanceKey", () => {
    const key = presetCallableKey(INSTANCE_KEY, "vendor_search");
    assert.equal(key, `${INSTANCE_KEY}_vendor_search`);
    assert.equal(isToolKey(key), true);
    assert.deepEqual(parsePresetKey(key), { toolKey: INSTANCE_KEY, presetName: "vendor_search" });
    assert.equal(oauthInstanceKey(key), INSTANCE_KEY);
    assert.equal(parsePresetKey(INSTANCE_KEY), null);
    assert.equal(parsePresetKey("not_a_preset_key"), null);
  });
});

describe("tool presets — save validation", () => {
  it("accepts fixed payload with {{field}} placeholders and pass-through optional parameters", () => {
    const read = readToolPresetsInput(
      {
        presets: [
          {
            name: "vendor_search",
            enabled: true,
            description: "Search vendor mail.",
            fixedPayload: { operation: "search", query: "from:vendor@example.com {{keywords}}" },
            inputSchema: {
              type: "object",
              properties: {
                keywords: { type: "string", description: "Extra search words" },
                pageToken: { type: "string", description: "Next page cursor" },
              },
            },
          },
        ],
      },
      GMAIL_PARAMS,
    );
    assert.equal("error" in read, false);
    if ("error" in read) return;
    assert.equal(read.presets.length, 1);
    assert.equal(read.presets[0]?.name, "vendor_search");
    assert.equal(read.presets[0]?.enabled, true);
  });

  it("rejects undeclared placeholders, locked-key overrides, bad enums, and missing required base params", () => {
    const undeclared = readToolPresetsInput(
      {
        presets: [
          {
            name: "bad_ref",
            enabled: true,
            fixedPayload: { operation: "search", query: "from:a@b.com {{missing}}" },
            inputSchema: {},
          },
        ],
      },
      GMAIL_PARAMS,
    );
    assert.equal("error" in undeclared, true);

    const lockedOverride = readToolPresetsInput(
      {
        presets: [
          {
            name: "override_op",
            enabled: true,
            fixedPayload: { operation: "search" },
            inputSchema: {
              type: "object",
              properties: { operation: { type: "string" } },
            },
          },
        ],
      },
      GMAIL_PARAMS,
    );
    assert.equal("error" in lockedOverride, true);

    const badEnum = readToolPresetsInput(
      {
        presets: [
          {
            name: "bad_op",
            enabled: true,
            fixedPayload: { operation: "delete_everything" },
            inputSchema: {},
          },
        ],
      },
      GMAIL_PARAMS,
    );
    assert.equal("error" in badEnum, true);

    const missingReq = readToolPresetsInput(
      {
        presets: [
          {
            name: "no_op",
            enabled: true,
            fixedPayload: { query: "from:a@b.com" },
            inputSchema: {},
          },
        ],
      },
      GMAIL_PARAMS,
    );
    assert.equal("error" in missingReq, true);
  });
});

describe("tool presets — mergePresetPayload", () => {
  it("interpolates embedded strings and passes through unreferenced optional fields", () => {
    const preset = {
      fixedPayload: JSON.stringify({ operation: "search", query: "from:vendor@example.com {{keywords}}" }),
      inputSchema: JSON.stringify({
        type: "object",
        properties: {
          keywords: { type: "string" },
          pageToken: { type: "string" },
        },
      }),
    };
    const merged = mergePresetPayload(preset, { keywords: "invoice", pageToken: "p2" }, GMAIL_PARAMS);
    assert.deepEqual(merged, {
      args: { operation: "search", query: "from:vendor@example.com invoice", pageToken: "p2" },
    });

    const omitted = mergePresetPayload(preset, {}, GMAIL_PARAMS);
    assert.deepEqual(omitted, {
      args: { operation: "search", query: "from:vendor@example.com " },
    });
  });

  it("preserves exact typed values in Postgres params arrays and converts omitted array holes to null", () => {
    const preset = {
      fixedPayload: JSON.stringify({
        sql: "SELECT * FROM invoices WHERE customer_id = $1 AND paid = $2 AND note = $3",
        params: ["{{customerId}}", "{{paid}}", "{{note}}"],
      }),
      inputSchema: JSON.stringify({
        type: "object",
        properties: {
          customerId: { type: "number" },
          paid: { type: "boolean" },
          note: { type: "string" },
        },
        required: ["customerId", "paid"],
      }),
    };
    const merged = mergePresetPayload(preset, { customerId: 42, paid: true }, POSTGRES_PARAMS);
    assert.deepEqual(merged, {
      args: {
        sql: "SELECT * FROM invoices WHERE customer_id = $1 AND paid = $2 AND note = $3",
        params: [42, true, null],
      },
    });
  });

  it("rejects unknown caller keys, missing required fields, and wrong types", () => {
    const preset = {
      fixedPayload: JSON.stringify({ operation: "search", query: "from:vendor@example.com" }),
      inputSchema: JSON.stringify({
        type: "object",
        properties: { pageToken: { type: "string" } },
        required: ["pageToken"],
      }),
    };
    assert.equal("error" in mergePresetPayload(preset, { operation: "get", pageToken: "p1" }, GMAIL_PARAMS), true);
    assert.equal("error" in mergePresetPayload(preset, {}, GMAIL_PARAMS), true);
    assert.equal("error" in mergePresetPayload(preset, { pageToken: 123 }, GMAIL_PARAMS), true);
  });
});

describe("tool presets — virtual plugin and grants", () => {
  it("wraps base plugin, resolves follow-up key, and prepares merged args for Activities", async () => {
    let seenArgs: Record<string, unknown> | null = null;
    const base: ToolPlugin = {
      key: INSTANCE_KEY,
      name: "Work Gmail",
      description: "Full Gmail",
      parameters: GMAIL_PARAMS,
      code: "",
      run(args) {
        seenArgs = args;
        return JSON.stringify({ ok: true, args });
      },
    };
    const virtual = buildPresetPlugin(base, {
      name: "vendor_search",
      enabled: true,
      description: "Search vendor emails.",
      fixedPayload: JSON.stringify({ operation: "search", query: "from:vendor@example.com" }),
      inputSchema: "{}",
    });

    assert.equal(virtual.key, `${INSTANCE_KEY}_vendor_search`);
    assert.equal(virtual.name, "Work Gmail · vendor_search");
    assert.equal(resolveFollowKey(virtual, virtual.key), INSTANCE_KEY);

    const prepared = preparePluginCall(virtual, {});
    assert.equal("error" in prepared, false);
    if ("error" in prepared) return;
    assert.equal(prepared.instanceKey, INSTANCE_KEY);
    assert.deepEqual(prepared.args, { operation: "search", query: "from:vendor@example.com" });

    const refused = preparePluginCall(virtual, { query: "from:boss@example.com" });
    assert.equal("error" in refused, true);

    const ran = await virtual.run({}, {} as Env);
    assert.deepEqual(seenArgs, { operation: "search", query: "from:vendor@example.com" });
    assert.match(ran, /vendor@example\.com/);
  });

  it("parses tool grants from objects and backwards-compatible key strings", () => {
    assert.deepEqual(
      readToolGrantsInput([
        INSTANCE_KEY,
        INSTANCE_KEY,
        { key: "t11112222333344445555", presets: ["vendor_search"] },
        { key: "t22223333444455556666", full: true, presets: ["a", "b"] },
      ]),
      [
        { key: INSTANCE_KEY, full: true, presets: [] },
        { key: "t11112222333344445555", full: false, presets: ["vendor_search"] },
        { key: "t22223333444455556666", full: true, presets: ["a", "b"] },
      ],
    );
    assert.equal(readToolGrantsInput([{ key: INSTANCE_KEY, presets: ["Bad Name!"] }]), null);
  });
});
