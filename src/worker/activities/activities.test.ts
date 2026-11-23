import assert from "node:assert/strict";
import test from "node:test";
import {
  activityFilterSql,
  activityRunFacts,
  groupTurnTools,
  launcherDetail,
  launcherKey,
  launcherLabel,
  parseActivityQuery,
} from "./activities.ts";

const chat = {
  trigger: "chat",
  launcherUserId: "user-1",
  launcherEmail: "ada@example.com",
  launcherAgentId: "",
  launcherAgentName: "",
};

test("a person who starts a chat is the launcher", () => {
  assert.equal(launcherKey(chat), "user:user-1");
  assert.equal(launcherDetail(chat), "Chat · ada@example.com");
});

test("a function call is launched by the calling agent", () => {
  const run = {
    trigger: "function",
    launcherUserId: "",
    launcherEmail: "",
    launcherAgentId: "agent-2",
    launcherAgentName: "Helper",
  };
  assert.equal(launcherKey(run), "agent:agent-2");
  assert.equal(launcherDetail(run), "Function · Helper");
});

test("a schedule or an API call has no person", () => {
  const schedule = {
    trigger: "schedule",
    launcherUserId: "",
    launcherEmail: "",
    launcherAgentId: "",
    launcherAgentName: "",
  };
  assert.equal(launcherKey(schedule), "schedule");
  assert.equal(launcherDetail(schedule), "Schedule");
  assert.equal(
    launcherLabel({ ...schedule, trigger: "api" }),
    "API",
  );
  assert.equal(
    launcherDetail({ ...schedule, trigger: "app", launcherUserId: "user-9", launcherEmail: "bea@example.com" }),
    "App · bea@example.com",
  );
});

test("a removed launcher stays named", () => {
  assert.equal(
    launcherLabel({ ...chat, launcherEmail: "" }),
    "Removed account",
  );
  assert.equal(
    launcherLabel({
      trigger: "function",
      launcherUserId: "",
      launcherEmail: "",
      launcherAgentId: "agent-2",
      launcherAgentName: "",
    }),
    "Removed agent",
  );
});

test("filters accept an owner and a launcher", () => {
  assert.deepEqual(parseActivityQuery("owner-1", "user:user-1"), {
    ownerId: "owner-1",
    launcher: { kind: "user", id: "user-1" },
  });
  assert.deepEqual(parseActivityQuery("owner-1", "agent:agent-2"), {
    ownerId: "owner-1",
    launcher: { kind: "agent", id: "agent-2" },
  });
  assert.deepEqual(parseActivityQuery(undefined, "schedule"), {
    ownerId: "",
    launcher: { kind: "trigger", trigger: "schedule" },
  });
  assert.equal(parseActivityQuery("no spaces", "user:bad id").ownerId, "");
  assert.equal(parseActivityQuery("102938475610293847561", "user:102938475610293847561").ownerId, "102938475610293847561");
  assert.deepEqual(parseActivityQuery("owner-1", "billing").launcher, { kind: "all" });
  assert.deepEqual(parseActivityQuery("owner-1", "all").launcher, { kind: "all" });
});

const emptyTurn = { thought: "", text: "", reply: "", usage: null };

test("a run keeps the tools it called and how many model turns it took", () => {
  const progress = JSON.stringify({
    thought: "",
    status: "Thinking…",
    turns: 2,
    turnLog: [
      { turn: 1, thought: "Check time.", text: "Calling clock.", reply: "" },
      { turn: 2, thought: "", text: "", reply: '{"type":"text","content":"Noon."}' },
    ],
    steps: [
      { name: "Clock", arguments: "{}", result: "noon", note: "", turn: 1 },
      { name: "Clock", arguments: '{"zone":"utc"}', result: "later", note: "", turn: 2 },
    ],
  });
  assert.deepEqual(activityRunFacts(progress, null), {
    tools: ["Clock", "Clock"],
    turns: 2,
    turnTools: [
      {
        turn: 1,
        thought: "Check time.",
        text: "Calling clock.",
        reply: "",
        tools: [{ name: "Clock", input: "{}", output: "noon" }],
        usage: null,
      },
      {
        turn: 2,
        thought: "",
        text: "",
        reply: '{"type":"text","content":"Noon."}',
        tools: [{ name: "Clock", input: '{"zone":"utc"}', output: "later" }],
        usage: null,
      },
    ],
  });
  assert.deepEqual(activityRunFacts("", '[{"name":"Weather","arguments":"{}","result":"rain","note":""}]'), {
    tools: ["Weather"],
    turns: null,
    turnTools: [{ turn: 0, ...emptyTurn, tools: [{ name: "Weather", input: "{}", output: "rain" }] }],
  });
  assert.deepEqual(activityRunFacts("", ""), { tools: [], turns: null, turnTools: [] });
  assert.deepEqual(activityRunFacts("", null), { tools: null, turns: null, turnTools: null });
  assert.deepEqual(activityRunFacts('{"thought":"","steps":[],"status":"Thinking…","turns":6}', null), {
    tools: [],
    turns: 6,
    turnTools: [
      { turn: 1, ...emptyTurn, tools: [] },
      { turn: 2, ...emptyTurn, tools: [] },
      { turn: 3, ...emptyTurn, tools: [] },
      { turn: 4, ...emptyTurn, tools: [] },
      { turn: 5, ...emptyTurn, tools: [] },
      { turn: 6, ...emptyTurn, tools: [] },
    ],
  });
});

test("tool calls group under the model turn that made them", () => {
  assert.deepEqual(
    groupTurnTools(
      [
        { name: "Clock", arguments: "{}", result: "noon", turn: 1 },
        { name: "Weather", arguments: "{}", result: "rain", turn: 1 },
        { name: "Clock", arguments: "{}", result: "later", turn: 2 },
      ],
      3,
    ),
    [
      {
        turn: 1,
        ...emptyTurn,
        tools: [
          { name: "Clock", input: "{}", output: "noon" },
          { name: "Weather", input: "{}", output: "rain" },
        ],
      },
      { turn: 2, ...emptyTurn, tools: [{ name: "Clock", input: "{}", output: "later" }] },
      { turn: 3, ...emptyTurn, tools: [] },
    ],
  );
  assert.deepEqual(
    groupTurnTools(
      [
        { name: "Clock", arguments: "{}", result: "noon", turn: 0, note: "First." },
        { name: "Weather", arguments: "{}", result: "rain", turn: 0, note: "" },
        { name: "Clock", arguments: "{}", result: "later", turn: 0, note: "Again." },
      ],
      6,
    ),
    [
      {
        turn: 1,
        ...emptyTurn,
        tools: [
          { name: "Clock", input: "{}", output: "noon" },
          { name: "Weather", input: "{}", output: "rain" },
        ],
      },
      { turn: 2, ...emptyTurn, tools: [{ name: "Clock", input: "{}", output: "later" }] },
      { turn: 3, ...emptyTurn, tools: [] },
      { turn: 4, ...emptyTurn, tools: [] },
      { turn: 5, ...emptyTurn, tools: [] },
      { turn: 6, ...emptyTurn, tools: [] },
    ],
  );
  assert.deepEqual(
    groupTurnTools([{ name: "Clock", arguments: "{}", result: "noon", turn: 0 }], null),
    [{ turn: 0, ...emptyTurn, tools: [{ name: "Clock", input: "{}", output: "noon" }] }],
  );
});

test("the run filter matches the stored launcher", () => {
  assert.deepEqual(activityFilterSql("", { kind: "all" }), { clause: "1 = 1", binds: [] });
  assert.deepEqual(activityFilterSql("owner-1", { kind: "user", id: "user-1" }), {
    clause: "a.owner_id = ? AND r.launcher_user_id = ?",
    binds: ["owner-1", "user-1"],
  });
  assert.deepEqual(activityFilterSql("", { kind: "agent", id: "agent-2" }), {
    clause: "r.launcher_agent_id = ?",
    binds: ["agent-2"],
  });
  const schedule = activityFilterSql("owner-1", { kind: "trigger", trigger: "schedule" });
  assert.match(schedule.clause, /r\.trigger = \?/);
  assert.match(schedule.clause, /r\.launcher_user_id = ''/);
  assert.match(schedule.clause, /r\.launcher_agent_id = ''/);
  assert.deepEqual(schedule.binds, ["owner-1", "schedule"]);
});
