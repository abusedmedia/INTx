import assert from "node:assert/strict";
import test from "node:test";
import { saveFollowupCode } from "./followup-db.ts";
import { applyFollowup, executeFollowup } from "./followup-run.ts";
import {
  DEFAULT_FOLLOWUP_CODE,
  acceptFollowupCode,
  followupChatReply,
  isIdentityFollowup,
  serviceData,
} from "./followup-source.ts";

const SOURCE = "export async function run(data) { return { value: data.value }; }";

test("the default follow-up returns the service response", () => {
  assert.equal(isIdentityFollowup(DEFAULT_FOLLOWUP_CODE), true);
  assert.equal(isIdentityFollowup(`  ${DEFAULT_FOLLOWUP_CODE}  `), true);
  assert.equal(isIdentityFollowup(SOURCE), false);
  assert.equal("error" in acceptFollowupCode("return data;"), true);
  assert.equal("error" in acceptFollowupCode("export async function run(data) { return eval(data); }"), true);
  assert.deepEqual(acceptFollowupCode(`  ${DEFAULT_FOLLOWUP_CODE}  `), { code: DEFAULT_FOLLOWUP_CODE });
});

test("a follow-up reply keeps the code from the model", () => {
  const turned = followupChatReply(`Kept the status.\n\`\`\`json\n{"code":${JSON.stringify(SOURCE)}}\n\`\`\``);
  assert.equal(turned.code, SOURCE);
  assert.equal(turned.reply, "Kept the status.");
  const kept = followupChatReply("I need a field name first.");
  assert.equal(kept.code, null);
  assert.equal(kept.reply, "I need a field name first.");
  assert.equal(kept.error, null);
});

test("a service response is passed through when the follow-up is unchanged", async () => {
  let loaded = false;
  const env = fakeEnv(DEFAULT_FOLLOWUP_CODE, () => {
    loaded = true;
  });
  const text = await applyFollowup(env, "dropbox", '{"status":1}', null);
  assert.equal(text, '{"status":1}');
  assert.equal(loaded, false);
  const missing = await applyFollowup(fakeEnv(null, () => {
    loaded = true;
  }), "dropbox", "plain", null);
  assert.equal(missing, "plain");
  assert.equal(loaded, false);
});

test("a follow-up receives the service response and returns its own JSON", async () => {
  let outbound: unknown = "unset";
  let saw: unknown = null;
  const loader = {
    load(code: { globalOutbound: unknown }) {
      outbound = code.globalOutbound;
      return {
        getEntrypoint() {
          return {
            async fetch(input: Request | string) {
              const request = input instanceof Request ? input : new Request(input);
              const body = (await request.json()) as { data?: { value?: number } };
              saw = body.data;
              return Response.json({ value: body.data?.value });
            },
          };
        },
      };
    },
  };
  const text = await executeFollowup(loader, SOURCE, { value: 4 }, null);
  assert.equal(text, '{"value":4}');
  assert.deepEqual(saw, { value: 4 });
  assert.equal(outbound, null);
  assert.deepEqual(serviceData('{"value":4}'), { value: 4 });
  assert.equal(serviceData("not json"), "not json");
});

test("saving a follow-up stores the accepted source", async () => {
  const db = fakeDb();
  const saved = await saveFollowupCode(db.env, "lookup_notes", `  ${SOURCE}  `);
  assert.deepEqual(saved, { code: SOURCE });
  assert.match(db.sqls[0] ?? "", /INSERT INTO tool_followups/);
  assert.equal(db.binds[0]?.[0], "lookup_notes");
  assert.equal(db.binds[0]?.[1], SOURCE);
  const rejected = await saveFollowupCode(fakeDb().env, "lookup_notes", "return data;");
  assert.equal("error" in rejected, true);
});

function fakeEnv(code: string | null, onLoad: () => void): Env {
  return {
    DB: {
      prepare() {
        return {
          bind() {
            return this;
          },
          async first() {
            return code === null ? null : { code };
          },
        };
      },
    },
    LOADER: {
      load() {
        onLoad();
        return { getEntrypoint() { return { fetch() { return Promise.resolve(Response.json({})); } }; } };
      },
    },
  } as unknown as Env;
}

function fakeDb(): { env: Env; sqls: string[]; binds: unknown[][] } {
  const sqls: string[] = [];
  const binds: unknown[][] = [];
  const env = {
    DB: {
      prepare(sql: string) {
        sqls.push(sql);
        return {
          bind(...args: unknown[]) {
            binds.push(args);
            return this;
          },
          async run() {
            return { meta: { changes: 1 } };
          },
        };
      },
    },
  } as unknown as Env;
  return { env, sqls, binds };
}
