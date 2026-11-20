import assert from "node:assert/strict";
import test from "node:test";
import { databaseProposalReply, proposalFrom } from "../apps/app-database-proposal.ts";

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
