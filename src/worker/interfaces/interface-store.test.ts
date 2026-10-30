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
  listStoreRecords,
  readInterfaceRecordKey,
  runStore,
  storeScope,
  visibleInterfaceRecords,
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
  assert.match(tool.description, /scope "user"/);
  assert.match(tool.description, /scope "app"/);
  assert.equal(tool.run({}, {} as Env), JSON.stringify({ error: "The store needs the app or agent that called it." }));
  assert.equal(isStoreKind("agent"), true);
  assert.equal(isStoreKind("interface"), true);
  assert.equal(isStoreKind("group"), false);
});

test("tables include a built-in app and still require an owner for a generated app", () => {
  const listed = visibleInterfaceRecords(
    [
      {
        interface_id: "page-1",
        user_id: "",
        value: '{"n":1}',
        created_at: "t1",
        updated_at: "t1",
        interface_name: "Notes",
        owner_email: "a@b.c",
        user_email: null,
      },
      {
        interface_id: "welcome",
        user_id: "",
        value: '{"starts":2}',
        created_at: "t2",
        updated_at: "t2",
        interface_name: null,
        owner_email: null,
        user_email: null,
      },
      {
        interface_id: "welcome",
        user_id: "person-1",
        value: '{"starts":1}',
        created_at: "t3",
        updated_at: "t3",
        interface_name: null,
        owner_email: null,
        user_email: "one@b.c",
      },
      {
        interface_id: "gone",
        user_id: "",
        value: "{}",
        created_at: "t0",
        updated_at: "t0",
        interface_name: null,
        owner_email: null,
        user_email: null,
      },
    ],
    [{ id: "welcome", name: "Welcome" }],
  );
  assert.deepEqual(
    listed.map((row) => [row.id, row.name, row.ownerEmail, row.scope]),
    [
      ["page-1", "Notes", "a@b.c", "app"],
      ["welcome", "Welcome", "", "app"],
      ["welcome:person-1", "Welcome", "one@b.c", "user"],
    ],
  );
  assert.deepEqual(readInterfaceRecordKey("welcome:person-1"), { interfaceId: "welcome", userId: "person-1" });
  assert.deepEqual(readInterfaceRecordKey("page-1"), { interfaceId: "page-1", userId: "" });
  assert.deepEqual(storeScope("interface", undefined, "person-1"), { userId: "" });
  assert.deepEqual(storeScope("interface", "app", "person-1"), { userId: "" });
  assert.deepEqual(storeScope("interface", "user", "person-1"), { userId: "person-1" });
  assert.equal("error" in storeScope("interface", "user", ""), true);
  assert.equal("error" in storeScope("interface", "group", "person-1"), true);
  assert.deepEqual(storeScope("agent", "user", "person-1"), { userId: "" });
});

test("listing keeps a built-in app row that has no owner", async () => {
  const sqls: string[] = [];
  const env = {
    DB: {
      prepare(sql: string) {
        sqls.push(sql);
        return {
          async all() {
            if (!sql.includes("interface_records")) return { results: [] };
            return {
              results: [
                {
                  interface_id: "welcome",
                  user_id: "",
                  value: '{"starts":2}',
                  created_at: "2026-01-02T00:00:00.000Z",
                  updated_at: "2026-01-03T00:00:00.000Z",
                  interface_name: null,
                  owner_email: null,
                  user_email: null,
                },
              ],
            };
          },
        };
      },
    },
  } as unknown as Env;
  const records = await listStoreRecords(env, [{ id: "welcome", name: "Welcome" }]);
  const listed = sqls.find((sql) => sql.includes("interface_records")) ?? "";
  assert.match(listed, /LEFT JOIN interfaces/);
  assert.match(listed, /LEFT JOIN users owner/);
  assert.match(listed, /LEFT JOIN users person/);
  assert.match(listed, /r\.user_id/);
  assert.equal(records.length, 1);
  assert.equal(records[0]?.id, "welcome");
  assert.equal(records[0]?.name, "Welcome");
  assert.equal(records[0]?.ownerEmail, "");
  assert.equal(records[0]?.scope, "app");
  assert.equal(records[0]?.value, '{"starts":2}');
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
  assert.match(page.sqls[0], /user_id/);
  assert.equal(page.binds[0]?.[0], "page-1");
  assert.equal(page.binds[0]?.[1], "");
  assert.equal(await deleteStoreRecord(page.env, "interface", "page-1"), true);
  assert.match(page.sqls[1], /DELETE FROM interface_records/);
  assert.match(page.sqls[1], /user_id/);

  const personal = fakeDb();
  const personalWritten = await runStore(
    personal.env,
    "interface",
    "page-1",
    { action: "write", scope: "user", value: { note: "c" }, userId: "other" },
    "person-1",
  );
  assert.equal(personalWritten, '{"note":"c"}');
  assert.deepEqual(personal.binds[0]?.slice(0, 3), ["page-1", "person-1", '{"note":"c"}']);
  await runStore(personal.env, "interface", "page-1", { action: "read", scope: "user" }, "person-1");
  assert.match(personal.sqls[1], /user_id = \?/);
  assert.deepEqual(personal.binds[1], ["page-1", "person-1"]);
  assert.equal(await deleteStoreRecord(personal.env, "interface", "page-1:person-1"), true);
  assert.deepEqual(personal.binds[2], ["page-1", "person-1"]);
});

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
  return { env, sqls, binds };
}
