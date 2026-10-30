import assert from "node:assert/strict";
import test from "node:test";
import { saveCraftedCode } from "./crafted-db.ts";

const SOURCE = "export async function run(args) { return { ok: true, value: args.value }; }";

test("saving code stores the accepted source and skips a rejected edit", async () => {
  const db = fakeDb();
  const rejected = await saveCraftedCode(db.env, "t0123456789abcdef0123", "return 1;");
  assert.equal("error" in rejected, true);
  assert.equal(db.sqls.length, 0);

  const saved = await saveCraftedCode(db.env, "t0123456789abcdef0123", `  ${SOURCE}  `);
  assert.deepEqual(saved, { code: SOURCE });
  assert.match(db.sqls[0] ?? "", /UPDATE crafted_tools SET code = \?/);
  assert.equal(db.binds[0]?.[0], SOURCE);
  assert.equal(db.binds[0]?.[2], "t0123456789abcdef0123");
});

test("a missing tool does not keep a saved source", async () => {
  const db = fakeDb(0);
  const saved = await saveCraftedCode(db.env, "t0123456789abcdef0123", SOURCE);
  assert.equal("error" in saved && saved.error, "That tool is not on this deployment.");
});

function fakeDb(changes = 1): { env: Env; sqls: string[]; binds: unknown[][] } {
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
            return { meta: { changes } };
          },
        };
      },
    },
  } as unknown as Env;
  return { env, sqls, binds };
}
