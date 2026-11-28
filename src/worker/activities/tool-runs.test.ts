import assert from "node:assert/strict";
import test from "node:test";
import { rememberToolRun } from "./tool-runs-db.ts";

test("a tool call records who ran it and whether it finished", async () => {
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
  });
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0]?.[1], "add_numbers");
  assert.equal(inserts[0]?.[2], "user-1");
  assert.equal(inserts[0]?.[3], "");
  assert.equal(inserts[0]?.[4], "agent");
  assert.equal(inserts[0]?.[5], "done");
  assert.equal(inserts[0]?.[6], null);

  await rememberToolRun(env, {
    toolKey: "add_numbers",
    userId: "",
    caller: "billing-cron",
    trigger: "api",
    status: "done",
    error: null,
  });
  assert.equal(inserts[1]?.[2], null);
  assert.equal(inserts[1]?.[3], "billing-cron");
  assert.equal(inserts[1]?.[4], "api");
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
  });
});
