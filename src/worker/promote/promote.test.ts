import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyPromoteTrigger,
  parsePromoteDocument,
  schemaStatements,
  settleTrigger,
  type PromoteDocument,
  type PromoteTarget,
} from "./format.ts";
import { decidePromotion } from "./plan.ts";

const agentId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const workflowId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

function document(patch: Partial<PromoteDocument> = {}): PromoteDocument {
  return {
    format: "intx.promote",
    version: 1,
    exportedAt: "",
    agents: [
      {
        id: agentId,
        ownerEmail: "owner@example.com",
        name: "Store",
        instructions: "Keep records.",
        provider: "",
        model: "",
        folder: "",
        starred: false,
        archived: false,
        sharing: "shared",
        toolsSet: true,
        agentsSet: false,
        toolKeys: ["t0123456789abcdef0123"],
        toolPresets: [],
        agents: [],
        workflowIds: [workflowId],
        calls: [],
        schema: ["CREATE TABLE notes (id TEXT)"],
        trigger: { ...emptyPromoteTrigger(), scheduleEnabled: true, scheduleCron: "0 8 * * *" },
      },
    ],
    apps: [],
    workflows: [
      {
        id: workflowId,
        ownerEmail: "owner@example.com",
        name: "Digest",
        description: "",
        inputSchema: "{}",
        outputMap: "",
        enabled: true,
        folder: "",
        starred: false,
        archived: false,
        testInput: "{}",
        steps: [],
        trigger: emptyPromoteTrigger(),
      },
    ],
    tools: [],
    warnings: [],
    ...patch,
  };
}

function target(patch: Partial<PromoteTarget> = {}): PromoteTarget {
  return {
    usersByEmail: new Map([["owner@example.com", "user-1"]]),
    agents: new Map(),
    apps: new Map(),
    workflows: new Map(),
    instances: new Set(),
    crafted: new Set(),
    ...patch,
  };
}

test("a promotion file keeps ids and refuses an import file", () => {
  const parsed = parsePromoteDocument(document());
  assert.equal("error" in parsed, false);
  if ("error" in parsed) return;
  assert.equal(parsed.agents[0]?.toolKeys[0], "t0123456789abcdef0123");
  assert.equal("error" in parsePromoteDocument({ format: "intx.export", version: 1, items: [] }), true);
});

test("an owner who is not on the list is skipped and an existing id is replaced", () => {
  const created = decidePromotion(document(), target());
  assert.equal(created.find((item) => item.id === agentId)?.action, "create");
  assert.equal(created.find((item) => item.id === workflowId)?.action, "create");

  const replaced = decidePromotion(
    document(),
    target({
      agents: new Map([[agentId, { ownerEmail: "owner@example.com" }]]),
      workflows: new Map([[workflowId, { ownerEmail: "owner@example.com" }]]),
    }),
  );
  assert.equal(replaced.find((item) => item.id === agentId)?.action, "replace");

  const missing = decidePromotion(document(), target({ usersByEmail: new Map() }));
  assert.equal(missing.find((item) => item.id === agentId)?.action, "skip");
  assert.match(missing.find((item) => item.id === agentId)?.warnings.join("\n") ?? "", /not on the user list/);
});

test("a different owner keeps the private database where it was", () => {
  const changes = decidePromotion(
    document(),
    target({ agents: new Map([[agentId, { ownerEmail: "previous@example.com" }]]) }),
  );
  const agent = changes.find((item) => item.id === agentId);
  assert.equal(agent?.action, "replace");
  assert.match(agent?.warnings.join("\n") ?? "", /private database stays with the previous owner/);
});

test("a tool id that is already another kind is left off", () => {
  const parsed = parsePromoteDocument(
    document({
      tools: [
        {
          kind: "instance",
          key: "t0123456789abcdef0123",
          pluginKey: "http_request",
          name: "Mail",
          description: "",
          settings: { method: "GET", url: "https://example.com", headers: [], body: "", secrets: [] },
          enabled: true,
          mcpEnabled: false,
          folder: "",
          starred: false,
          followup: null,
          presets: [],
          trigger: emptyPromoteTrigger(),
        },
      ],
    }),
  );
  assert.equal("error" in parsed, false);
  if ("error" in parsed) return;
  const changes = decidePromotion(parsed, target({ crafted: new Set(["t0123456789abcdef0123"]) }));
  const tool = changes.find((item) => item.kind === "tool");
  assert.equal(tool?.action, "skip");
  assert.match(tool?.warnings.join("\n") ?? "", /another kind of tool/);
});

test("a trigger stays in the schema and a reserved table is left out", () => {
  const kept = schemaStatements([
    "CREATE TABLE notes (id TEXT)",
    "CREATE TRIGGER notes_touch AFTER INSERT ON notes BEGIN SELECT 1; END",
    "CREATE TABLE cf_secret (id TEXT)",
  ]);
  assert.equal(kept.dropped, 1);
  assert.equal(kept.schema.length, 2);
  assert.match(kept.schema[1] ?? "", /CREATE TRIGGER notes_touch/);
});

test("a bad cron is turned off and a reserved table is left out of the schema plan", () => {
  const settled = settleTrigger({ ...emptyPromoteTrigger(), scheduleEnabled: true, scheduleCron: "nope" });
  assert.equal(settled.trigger.scheduleEnabled, false);
  assert.match(settled.warnings.join("\n"), /cron/);
  const changes = decidePromotion(
    document({
      agents: [
        {
          ...document().agents[0]!,
          schema: ["CREATE TABLE notes (id TEXT)", "CREATE TABLE cf_secret (id TEXT)"],
        },
      ],
    }),
    target(),
  );
  assert.match(changes.find((item) => item.id === agentId)?.warnings.join("\n") ?? "", /left out schema/);
});

test("an app that does not compile is skipped", () => {
  const parsed = parsePromoteDocument(
    document({
      apps: [
        {
          id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
          ownerEmail: "owner@example.com",
          name: "Mini",
          source: "not a component",
          inputSchema: "",
          provider: "",
          model: "",
          folder: "",
          starred: false,
          archived: false,
          editingLocked: false,
          toolsSet: false,
          agentsSet: false,
          toolKeys: [],
          toolPresets: [],
          agents: [],
          workflowIds: [],
        },
      ],
    }),
  );
  assert.equal("error" in parsed, false);
  if ("error" in parsed) return;
  const app = decidePromotion(parsed, target()).find((item) => item.kind === "app");
  assert.equal(app?.action, "skip");
});
