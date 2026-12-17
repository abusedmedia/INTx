import assert from "node:assert/strict";
import test from "node:test";
import { APP_BUILDER_MCP_NAMES, appsGuideText, isAppBuilderMcpName } from "./app-builder-names.ts";
import { readDatabaseProposalContent } from "./app-database-proposal.ts";
import { compileInterfaceSource } from "./app-compile.ts";
import { buildMcpCatalog } from "../mcp/mcp-catalog.ts";

test("App Builder MCP names are fixed and reserved in the catalog", () => {
  assert.deepEqual([...APP_BUILDER_MCP_NAMES], [
    "apps_guide",
    "apps_list",
    "app_read",
    "app_save",
  ]);
  assert.equal(isAppBuilderMcpName("apps_guide"), true);
  assert.equal(isAppBuilderMcpName("apps_guide_extra"), false);

  const catalog = buildMcpCatalog(
    [
      {
        key: "t111aaaabbbbccccdddd",
        name: "Apps Guide",
        description: "A user tool.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: true,
      },
    ],
    [{ id: "agent-1", name: "App Read", instructions: "Read apps." }],
  );
  assert.equal(catalog.some((tool) => tool.name === "apps_guide"), false);
  assert.equal(catalog.some((tool) => tool.name === "app_read"), false);
  assert.ok(catalog.every((tool) => !isAppBuilderMcpName(tool.name)));
});

test("the apps guide names the write contract", () => {
  const guide = appsGuideText();
  assert.match(guide, /Export default function Interface/);
  assert.match(guide, /intx\.callTool uses a tool checked on that agent/);
  assert.match(guide, /intx\.callAgent uses another agent/);
  assert.match(guide, /intx\.callAgentDb/);
  assert.match(guide, /intx\.callAgentFiles/);
  assert.match(guide, /agent_calls/);
  assert.match(guide, /agent_interface_save/);
  assert.match(guide, /app_save/);
  assert.match(guide, /compile error does not save/);
  assert.match(guide, /editingLocked/);
  assert.match(guide, /intx\.openExternal\(url\)/);
});

test("a bad component source fails compile and does not look like a page", () => {
  const bad = compileInterfaceSource("export default function Wrong() { return null }");
  assert.equal("error" in bad, true);
  if ("error" in bad) assert.match(bad.error, /Interface/);
});

test("database proposal content refuses reserved table names and multi-statement creates", () => {
  const reserved = readDatabaseProposalContent({
    name: "Notes",
    instructions: "Notes.",
    statement: "CREATE TABLE cf_notes (id INTEGER PRIMARY KEY)",
    calls: [
      {
        name: "list",
        inputSchema: { type: "object", properties: {}, required: [] },
        outputSchema: {
          type: "array",
          items: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
        },
        statement: "SELECT id FROM cf_notes",
        params: [],
      },
    ],
  });
  assert.equal("error" in reserved, true);

  const multi = readDatabaseProposalContent({
    name: "Notes",
    instructions: "Notes.",
    statement: "CREATE TABLE notes (id INTEGER PRIMARY KEY); CREATE TABLE other (id INTEGER)",
    calls: [
      {
        name: "list",
        inputSchema: { type: "object", properties: {}, required: [] },
        outputSchema: {
          type: "array",
          items: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
        },
        statement: "SELECT id FROM notes",
        params: [],
      },
    ],
  });
  assert.equal("error" in multi, true);

  const ok = readDatabaseProposalContent({
    name: "Notes",
    instructions: "Notes.",
    statement: "CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT)",
    calls: [
      {
        name: "list",
        inputSchema: { type: "object", properties: {}, required: [] },
        outputSchema: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "number" }, title: { type: "string" } },
            required: ["id", "title"],
          },
        },
        statement: "SELECT id, title FROM notes ORDER BY id",
        params: [],
      },
    ],
  });
  assert.equal("proposal" in ok, true);
});
