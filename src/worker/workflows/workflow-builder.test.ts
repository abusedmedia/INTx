import assert from "node:assert/strict";
import test from "node:test";
import { buildMcpCatalog } from "../mcp/mcp-catalog.ts";
import { workflowSavePlan } from "./workflow-builder-plan.ts";
import {
  WORKFLOW_BUILDER_MCP_NAMES,
  isWorkflowBuilderMcpName,
  workflowsGuideText,
} from "./workflow-builder-names.ts";

const CURRENT = {
  name: "Sync",
  description: "Copies rows.",
  inputSchema: '{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}',
  steps: [
    { id: "s_abcd1234", name: "Fetch", toolKey: "sheets_read", args: { q: "{{input.city}}" }, retries: 1 },
  ],
  outputMap: "",
  enabled: true,
};

test("workflow builder MCP names are fixed", () => {
  assert.deepEqual([...WORKFLOW_BUILDER_MCP_NAMES], [
    "workflows_guide",
    "workflows_list",
    "workflow_read",
    "workflow_save",
    "workflow_triggers",
  ]);
  assert.equal(isWorkflowBuilderMcpName("workflow_save"), true);
  assert.equal(isWorkflowBuilderMcpName("workflow_save_extra"), false);
});

test("workflow builder names stay reserved on the MCP catalog", () => {
  const catalog = buildMcpCatalog(
    [
      {
        key: "t111aaaabbbbccccdddd",
        name: "Workflows Guide",
        description: "A user tool.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: true,
      },
    ],
    [],
    [
      {
        id: "wf-1",
        name: "Workflow Save",
        description: "Runs a job.",
        parameters: { type: "object", properties: {}, required: [] },
      },
    ],
  );
  assert.equal(catalog.some((tool) => tool.name === "workflows_guide"), false);
  assert.equal(catalog.some((tool) => tool.name === "workflow_save"), false);
  assert.ok(catalog.every((tool) => !isWorkflowBuilderMcpName(tool.name)));
});

test("the workflows guide names list, create, and edit", () => {
  const guide = workflowsGuideText();
  assert.match(guide, /workflows_list/);
  assert.match(guide, /workflow_read/);
  assert.match(guide, /workflow_save/);
  assert.match(guide, /workflow_triggers/);
  assert.match(guide, /does not call a model/);
  assert.match(guide, /Editing on Workflows/);
  assert.match(guide, /\{\{steps\.stepId\.path\}\}/);
  assert.match(guide, /does not run it/);
});

test("creating a workflow requires a name and keeps a step list", () => {
  const missing = workflowSavePlan(null, {});
  assert.deepEqual(missing, { error: "Name the workflow." });

  const created = workflowSavePlan(null, {
    name: "Sync",
    description: "Copies rows.",
    inputSchema: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    },
    steps: [{ name: "Fetch", toolKey: "sheets_read", args: { q: "{{input.city}}" }, retries: 1 }],
    enabled: false,
  });
  assert.equal("error" in created, false);
  if ("error" in created) return;
  assert.equal(created.definition.name, "Sync");
  assert.match(created.definition.inputSchema, /"city"/);
  assert.equal(created.definition.steps.length, 1);
  assert.equal(created.definition.steps[0]?.toolKey, "sheets_read");
  assert.equal(created.enabled, false);
  assert.equal(created.stepsSent, true);
});

test("an update keeps omitted fields and can clear the output mapping", () => {
  const kept = workflowSavePlan(CURRENT, { description: "Copies the city." });
  assert.equal("error" in kept, false);
  if ("error" in kept) return;
  assert.equal(kept.definition.name, "Sync");
  assert.equal(kept.definition.description, "Copies the city.");
  assert.equal(kept.definition.steps[0]?.id, "s_abcd1234");
  assert.equal(kept.stepsSent, false);
  assert.equal(kept.enabled, undefined);

  const cleared = workflowSavePlan(CURRENT, { outputMap: "" });
  assert.equal("error" in cleared, false);
  if ("error" in cleared) return;
  assert.equal(cleared.definition.outputMap, "");

  const mapped = workflowSavePlan(CURRENT, { outputMap: { city: "{{steps.s_abcd1234.q}}" } });
  assert.equal("error" in mapped, false);
  if ("error" in mapped) return;
  assert.match(mapped.definition.outputMap, /\{\{steps\.s_abcd1234\.q\}\}/);
});

test("a workflow save refuses a bad step and a non-boolean enabled flag", () => {
  const steps = workflowSavePlan(null, {
    name: "Sync",
    steps: [{ name: "Fetch", toolKey: "Not A Key", args: {}, retries: 1 }],
  });
  assert.equal("error" in steps, true);

  const enabled = workflowSavePlan(CURRENT, { enabled: "yes" });
  assert.deepEqual(enabled, { error: "Enabled must be on or off." });
});
