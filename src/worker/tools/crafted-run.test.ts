import assert from "node:assert/strict";
import test from "node:test";
import { executeCraftedTool } from "./crafted-run.ts";
import type { craftedWorkerCode } from "./crafted-source.ts";

test("a crafted tool call returns the worker JSON", async () => {
  let outbound: unknown = "unset";
  let sawEnv = false;
  const loader = {
    load(code: ReturnType<typeof craftedWorkerCode>) {
      outbound = code.globalOutbound;
      sawEnv = "env" in code;
      return {
        getEntrypoint() {
          return {
            async fetch(input: Request | string) {
              const request = input instanceof Request ? input : new Request(input);
              const body = (await request.json()) as { args?: { a?: number; b?: number } };
              return Response.json({ sum: Number(body.args?.a) + Number(body.args?.b) });
            },
          };
        },
      };
    },
  };
  const gate = { fetch() {} };
  const text = await executeCraftedTool(loader, "export async function run() { return {}; }", { a: 2, b: 3 }, gate as Fetcher);
  assert.equal(text, '{"sum":5}');
  assert.equal(outbound, gate);
  assert.equal(sawEnv, false);
});

test("a call with no loader does not run", async () => {
  const text = await executeCraftedTool(undefined, "export async function run() { return {}; }", {}, null);
  assert.match(text, /Worker Loader/);
});

test("a call with no saved source does not run", async () => {
  let loaded = false;
  const loader = {
    load() {
      loaded = true;
      return {
        getEntrypoint() {
          return {
            fetch() {
              return Promise.resolve(Response.json({ ok: true }));
            },
          };
        },
      };
    },
  };
  const text = await executeCraftedTool(loader, "  ", {}, null);
  assert.equal(text, '{"error":"The tool has no code."}');
  assert.equal(loaded, false);
});

test("a crafted tool failure stays a JSON error", async () => {
  const loader = {
    load() {
      return {
        getEntrypoint() {
          return {
            fetch() {
              return Promise.reject(new Error("The tool failed."));
            },
          };
        },
      };
    },
  };
  const text = await executeCraftedTool(loader, "export async function run() { return {}; }", {}, null);
  assert.equal(text, '{"error":"The tool failed."}');
});
