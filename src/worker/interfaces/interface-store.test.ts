import assert from "node:assert/strict";
import test from "node:test";
import tool, { INTERFACE_STORE_KEY as TOOL_KEY } from "../../tools/interface-store/tool.ts";
import { toolMcpClosed } from "../../tools/select.ts";
import {
  deleteStoreRecord,
  encodeInterfaceStoreValue,
  INTERFACE_STORE_KEY,
  isStoreKind,
  MAX_INTERFACE_STORE_VALUE,
  runStore,
} from "./interface-store.ts";

test("a store value must be a JSON object under the size cap", () => {
  assert.deepEqual(encodeInterfaceStoreValue({ items: [] }), { value: '{"items":[]}' });
  assert.equal("error" in encodeInterfaceStoreValue([]), true);
  assert.equal("error" in encodeInterfaceStoreValue(null), true);
  assert.equal("error" in encodeInterfaceStoreValue("x"), true);
  const large = { pad: "x".repeat(MAX_INTERFACE_STORE_VALUE) };
  assert.equal("error" in encodeInterfaceStoreValue(large), true);
});

test("interface_store is a plugin an agent can call for its own object", () => {
  assert.equal(TOOL_KEY, "intx_store");
  assert.equal(TOOL_KEY, INTERFACE_STORE_KEY);
  assert.equal(tool.key, INTERFACE_STORE_KEY);
  assert.equal(tool.name, "INTx Store");
  assert.equal(toolMcpClosed(tool.key), true);
  assert.match(tool.description, /app or agent/);
  assert.equal(tool.run({}, {} as Env), JSON.stringify({ error: "The store needs the app or agent that called it." }));
  assert.equal(isStoreKind("agent"), true);
  assert.equal(isStoreKind("interface"), true);
  assert.equal(isStoreKind("group"), false);
});

test("a store call reads and writes the caller's own row", async () => {
  const agent = fakeDb();
  assert.equal(await runStore(agent.env, "agent", "agent-1", { action: "read" }), "null");
  assert.match(agent.sqls[0], /agent_records/);
  assert.match(agent.sqls[0], /agent_id/);

  const written = await runStore(agent.env, "agent", "agent-1", { action: "write", value: { note: "a" } });
  assert.equal(written, '{"note":"a"}');
  assert.match(agent.sqls[1], /INSERT INTO agent_records/);

  const page = fakeDb();
  await runStore(page.env, "interface", "page-1", { action: "write", value: { note: "b" } });
  assert.match(page.sqls[0], /INSERT INTO interface_records/);
  assert.equal(await deleteStoreRecord(page.env, "interface", "page-1"), true);
  assert.match(page.sqls[1], /DELETE FROM interface_records/);
});

function fakeDb(): { env: Env; sqls: string[] } {
  const sqls: string[] = [];
  const env = {
    DB: {
      prepare(sql: string) {
        sqls.push(sql);
        return {
          bind() {
            return this;
          },
          async first() {
            return null;
          },
          async run() {
            return { meta: { changes: 1 } };
          },
        };
      },
    },
  } as unknown as Env;
  return { env, sqls };
}
