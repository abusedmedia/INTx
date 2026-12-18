import assert from "node:assert/strict";
import test from "node:test";
import { buildMcpCatalog } from "../mcp/mcp-catalog.ts";
import {
  agentSavePlan,
  agentToolGrantsError,
  agentToolKeysError,
  readAgentCallsArgs,
} from "./agent-builder-plan.ts";
import { AGENT_BUILDER_MCP_NAMES, agentsGuideText, isAgentBuilderMcpName } from "./agent-builder-names.ts";

const CURRENT = {
  name: "Notes",
  instructions: "Keep the notes short.",
  provider: "cloudflare",
  model: "@cf/meta/llama",
  sharing: "shared" as const,
};

const CALL = {
  name: "list",
  enabled: true,
  inputSchema: {
    type: "object",
    properties: { city: { type: "string", description: "City name" } },
    required: ["city"],
  },
  outputSchema: {
    type: "array",
    items: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
  },
  statement: "SELECT name FROM places WHERE city = ?",
  params: ["city"],
};

test("agent builder MCP names are fixed and reserved in the catalog", () => {
  assert.deepEqual([...AGENT_BUILDER_MCP_NAMES], [
    "agents_guide",
    "agents_list",
    "agent_read",
    "agent_save",
    "agent_calls",
    "agent_agents",
    "agent_workflows",
    "agent_triggers",
    "agent_files",
    "agent_schema",
    "agent_interface_read",
    "agent_interface_save",
  ]);
  assert.equal(isAgentBuilderMcpName("agent_save"), true);
  assert.equal(isAgentBuilderMcpName("agent_save_extra"), false);

  const catalog = buildMcpCatalog(
    [
      {
        key: "t111aaaabbbbccccdddd",
        name: "Agents Guide",
        description: "A user tool.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: true,
      },
    ],
    [{ id: "agent-1", name: "Agent Save", instructions: "Save agents." }],
    [{ id: "wf-1", name: "Agent Calls", description: "Runs a job.", parameters: { type: "object", properties: {}, required: [] } }],
  );
  assert.equal(catalog.some((tool) => tool.name === "agents_guide"), false);
  assert.equal(catalog.some((tool) => tool.name === "agent_save"), false);
  assert.equal(catalog.some((tool) => tool.name === "agent_calls"), false);
  assert.ok(catalog.every((tool) => !isAgentBuilderMcpName(tool.name)));
});

test("the agents guide names list, create, edit, and calls", () => {
  const guide = agentsGuideText();
  assert.match(guide, /agents_list/);
  assert.match(guide, /agent_read/);
  assert.match(guide, /agent_save/);
  assert.match(guide, /agent_calls/);
  assert.match(guide, /agent_files/);
  assert.match(guide, /agent_schema/);
  assert.match(guide, /agent_triggers/);
  assert.match(guide, /Do not call a model/);
  assert.match(guide, /Editing on Agents/);
  assert.match(guide, /does not write rows/);
  assert.match(guide, /does not run it/);
});

test("creating an agent requires a name and keeps omitted tools off the plan", () => {
  assert.deepEqual(agentSavePlan(null, {}), { error: "Name the agent." });

  const created = agentSavePlan(null, {
    name: " Notes ",
    instructions: " Keep them short. ",
    sharing: "personal",
    tools: ["sheets_read", "sheets_read"],
  });
  assert.equal("error" in created, false);
  if ("error" in created) return;
  assert.equal(created.name, "Notes");
  assert.equal(created.instructions, "Keep them short.");
  assert.equal(created.sharing, "personal");
  assert.deepEqual(created.tools, [{ key: "sheets_read", full: true, presets: [] }]);
  assert.equal(created.model, undefined);

  const presetOnly = agentSavePlan(null, {
    name: "Vendor Mail",
    tools: [{ key: "t11112222333344445555", presets: ["vendor_search"] }],
  });
  assert.equal("error" in presetOnly, false);
  if ("error" in presetOnly) return;
  assert.deepEqual(presetOnly.tools, [
    { key: "t11112222333344445555", full: false, presets: ["vendor_search"] },
  ]);
  const allowed = new Map([["t11112222333344445555", new Set(["vendor_search"])]]);
  assert.equal(agentToolGrantsError(presetOnly.tools ?? [], allowed), null);
  assert.equal(
    agentToolGrantsError([{ key: "t11112222333344445555", full: false, presets: ["other"] }], allowed),
    "Preset other is not enabled on t11112222333344445555.",
  );
});

test("an update keeps omitted fields and can clear the tool selection", () => {
  const kept = agentSavePlan(CURRENT, { instructions: "Keep them shorter." });
  assert.equal("error" in kept, false);
  if ("error" in kept) return;
  assert.equal(kept.name, "Notes");
  assert.equal(kept.instructions, "Keep them shorter.");
  assert.equal(kept.model, undefined);
  assert.equal(kept.sharing, undefined);
  assert.equal(kept.tools, undefined);

  const cleared = agentSavePlan(CURRENT, { tools: [] });
  assert.equal("error" in cleared, false);
  if ("error" in cleared) return;
  assert.deepEqual(cleared.tools, []);
});

test("an agent save refuses a bad model, sharing, tool list, and a long name", () => {
  assert.deepEqual(agentSavePlan(null, { name: "Notes", provider: "cloudflare" }), {
    error: "Choose a model from the available list.",
  });
  assert.deepEqual(agentSavePlan(CURRENT, { sharing: "public" }), { error: "Choose shared or personal." });
  assert.deepEqual(agentSavePlan(CURRENT, { tools: ["", "sheets_read"] }), {
    error: "Choose tools from the enabled list.",
  });
  assert.deepEqual(agentSavePlan(null, { name: "n".repeat(81) }), {
    error: "Name the agent in 80 characters or fewer.",
  });
  assert.equal(agentToolKeysError(["sheets_read"], new Set(["docs_read"])), "Choose tools from the enabled list.");
  assert.equal(agentToolKeysError(["docs_read"], new Set(["docs_read"])), null);
});

test("agent calls accept a schema object and refuse a reserved table", () => {
  const saved = readAgentCallsArgs({ calls: [CALL] });
  assert.equal("error" in saved, false);
  if ("error" in saved) return;
  assert.equal(saved.calls[0]?.name, "list");
  assert.equal(saved.calls[0]?.enabled, true);
  assert.deepEqual(saved.calls[0]?.params, ["city"]);

  const reserved = readAgentCallsArgs({
    calls: [{ ...CALL, statement: "SELECT name FROM cf_notes WHERE city = ?" }],
  });
  assert.equal("error" in reserved, true);

  const cleared = readAgentCallsArgs({ calls: [] });
  assert.deepEqual(cleared, { calls: [] });
  assert.deepEqual(readAgentCallsArgs({}), { error: "Send the database calls." });
});
