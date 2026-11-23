import assert from "node:assert/strict";
import test from "node:test";
import {
  databaseProposalCorrection,
  databaseProposalReply,
  databaseProposalShapePrompt,
  proposalFrom,
} from "../apps/app-database-proposal.ts";

const proposal = {
  type: "database",
  content: {
    name: "Tasks",
    instructions: "Keep a task list.",
    statement: "CREATE TABLE tasks (id INTEGER PRIMARY KEY, text TEXT NOT NULL)",
    calls: [
      {
        name: "list",
        inputSchema: '{"type":"object","properties":{}}',
        outputSchema:
          '{"type":"array","items":{"type":"object","properties":{"id":{"type":"number"},"text":{"type":"string"}},"required":["id","text"]}}',
        statement: "SELECT id, text FROM tasks",
        params: [],
      },
    ],
  },
};

test("an agent chat can store a database proposal reply", () => {
  const turned = databaseProposalReply(JSON.stringify(proposal));
  assert.ok(turned && "reply" in turned);
  if (!turned || !("reply" in turned)) return;
  const stored = proposalFrom(turned.reply);
  assert.equal("error" in stored, false);
  if ("error" in stored) return;
  assert.equal(stored.name, "Tasks");
  assert.equal(stored.calls[0]?.name, "list");
});

test("stores an update proposal with agentId and ALTER TABLE", () => {
  const update = {
    type: "database",
    content: {
      ...proposal.content,
      agentId: "agent-1",
      statement: "ALTER TABLE tasks ADD COLUMN done INTEGER",
    },
  };
  const turned = databaseProposalReply(JSON.stringify(update));
  assert.ok(turned && "reply" in turned);
  if (!turned || !("reply" in turned)) return;
  const stored = proposalFrom(turned.reply);
  assert.equal("error" in stored, false);
  if ("error" in stored) return;
  assert.equal(stored.agentId, "agent-1");
  assert.match(stored.statement, /ALTER TABLE/);
});

test("allows an update proposal with an empty statement", () => {
  const update = {
    type: "database",
    content: {
      ...proposal.content,
      agentId: "agent-1",
      statement: "",
    },
  };
  const turned = databaseProposalReply(JSON.stringify(update));
  assert.ok(turned && "reply" in turned);
  if (!turned || !("reply" in turned)) return;
  const stored = proposalFrom(turned.reply);
  assert.equal("error" in stored, false);
  if ("error" in stored) return;
  assert.equal(stored.statement, "");
  assert.equal(stored.agentId, "agent-1");
});

test("rejects ALTER TABLE on a create proposal", () => {
  const bad = {
    type: "database",
    content: {
      ...proposal.content,
      statement: "ALTER TABLE tasks ADD COLUMN done INTEGER",
    },
  };
  const turned = databaseProposalReply(JSON.stringify(bad));
  assert.ok(turned && "error" in turned);
});

test("accepts schema objects and nullable field types in a proposal", () => {
  const nested = {
    type: "database",
    content: {
      name: "Assistant",
      instructions: "Task records stored in the tasks table.",
      statement: "CREATE TABLE tasks (id TEXT PRIMARY KEY, label TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', priority TEXT)",
      calls: [
        {
          name: "list_tasks",
          inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
          outputSchema: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                status: { type: "string" },
                priority: { type: ["string", "null"] },
              },
              required: ["id", "label", "status", "priority"],
              additionalProperties: false,
            },
          },
          statement: "SELECT id, label, status, priority FROM tasks",
        },
      ],
    },
  };
  const turned = databaseProposalReply(JSON.stringify(nested));
  assert.ok(turned && "reply" in turned);
  if (!turned || !("reply" in turned)) return;
  const stored = proposalFrom(turned.reply);
  assert.equal("error" in stored, false);
  if ("error" in stored) return;
  assert.equal(stored.calls[0]?.name, "list_tasks");
});

test("accepts integer as number in a proposal schema", () => {
  const withInteger = {
    type: "database",
    content: {
      name: "Jokes Inventor",
      instructions: "Joke records with an id and text.",
      statement: "CREATE TABLE jokes (id INTEGER PRIMARY KEY, joke TEXT NOT NULL)",
      calls: [
        {
          name: "list_all_records",
          inputSchema: {
            type: "object",
            properties: { after_id: { type: "integer" } },
            required: ["after_id"],
          },
          outputSchema: {
            type: "array",
            items: {
              type: "object",
              properties: { id: { type: "integer" }, joke: { type: "string" } },
              required: ["id", "joke"],
            },
          },
          statement: "SELECT id, joke FROM jokes WHERE id > ? ORDER BY id LIMIT 50",
          params: ["after_id"],
        },
      ],
    },
  };
  const turned = databaseProposalReply(JSON.stringify(withInteger));
  assert.ok(turned && "reply" in turned);
  if (!turned || !("reply" in turned)) return;
  const stored = proposalFrom(turned.reply);
  assert.equal("error" in stored, false);
  if ("error" in stored) return;
  assert.equal(stored.calls[0]?.name, "list_all_records");
  assert.match(stored.calls[0]?.inputSchema ?? "", /"type": "number"/);
});

test("rejects schemas written as unescaped JSON strings", () => {
  const broken =
    '{"type":"database","content":{"name":"Jokes Inventor","instructions":"Records of jokes.","statement":"CREATE TABLE jokes (id INTEGER PRIMARY KEY, joke TEXT NOT NULL)","calls":[{"name":"list_all_records","inputSchema":"{"type":"object","properties":{}}","outputSchema":"{"type":"array","items":{"type":"object","properties":{"id":{"type":"integer"},"joke":{"type":"string"}},"required":["id","joke"]}}","statement":"SELECT id, joke FROM jokes ORDER BY id","params":[]}]}}';
  const turned = databaseProposalReply(broken);
  assert.ok(turned && "error" in turned);
  if (!turned || !("error" in turned)) return;
  assert.match(turned.error, /JSON Schema objects/);
  const correction = databaseProposalCorrection(broken);
  assert.ok(correction);
  assert.match(correction ?? "", /JSON Schema objects/);
});

test("shape prompt nests schema objects instead of stringifying them", () => {
  const prompt = databaseProposalShapePrompt();
  assert.match(prompt, /"inputSchema":\{"type":"object"/);
  assert.doesNotMatch(prompt, /"inputSchema":"\{/);
  assert.match(prompt, /Do not write them as strings/);
  assert.match(prompt, /Use "number" for ids and counts, not "integer"/);
  assert.match(prompt, /"type":"number"/);
});
