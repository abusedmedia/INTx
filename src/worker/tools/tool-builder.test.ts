import assert from "node:assert/strict";
import test from "node:test";
import { buildMcpCatalog } from "../mcp/mcp-catalog.ts";
import { secretNamesOnTool, secretSetup } from "./tool-secrets.ts";
import { isToolBuilderMcpName, TOOL_BUILDER_MCP_NAMES, toolsGuideText } from "./tool-builder-names.ts";

test("tool builder MCP names are fixed and reserved", () => {
  assert.deepEqual([...TOOL_BUILDER_MCP_NAMES], [
    "tools_guide",
    "tools_list",
    "tool_read",
    "tool_save",
    "tool_presets",
    "tool_triggers",
  ]);
  assert.equal(isToolBuilderMcpName("tool_save"), true);
  assert.equal(isToolBuilderMcpName("tool_save_extra"), false);
  const catalog = buildMcpCatalog(
    [
      {
        key: "t111aaaabbbbccccdddd",
        name: "Tools Guide",
        description: "A user tool.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: true,
      },
    ],
    [],
    [],
  );
  assert.equal(catalog.some((tool) => tool.name === "tools_guide"), false);
  assert.ok(catalog.every((tool) => !isToolBuilderMcpName(tool.name)));
});

test("the tools guide keeps secret values off the page and names Wrangler", () => {
  const guide = toolsGuideText();
  assert.match(guide, /tools_list/);
  assert.match(guide, /tool_save/);
  assert.match(guide, /tool_presets/);
  assert.match(guide, /tool_triggers/);
  assert.match(guide, /wrangler secret put/);
  assert.match(guide, /never returns a secret value/);
  assert.match(guide, /Editing on Tools/);
});

test("secret setup reports names and never the value", () => {
  const names = secretNamesOnTool({
    secrets: ["TOOL_TOKEN"],
    settings: { clientId: "DRIVE_CLIENT_ID", extra: [{ name: "HTTP_AUTH", header: "Authorization", scheme: "Bearer" }] },
    fields: [
      { type: "secret", key: "clientId", label: "Client", description: "", prefix: "DRIVE_" },
      { type: "secrets", key: "extra", label: "Headers", description: "", prefix: "HTTP_" },
    ],
  });
  assert.deepEqual(names, ["TOOL_TOKEN", "DRIVE_CLIENT_ID", "HTTP_AUTH"]);
  const report = secretSetup({ DRIVE_CLIENT_ID: "super-secret-value", TOOL_TOKEN: "   " }, names);
  assert.deepEqual(
    report.secrets.map((item) => item.name),
    names,
  );
  assert.equal(report.secrets.find((item) => item.name === "DRIVE_CLIENT_ID")?.set, true);
  assert.equal(report.secrets.find((item) => item.name === "TOOL_TOKEN")?.set, false);
  assert.match(report.instruction ?? "", /wrangler secret put NAME/);
  assert.equal(JSON.stringify(report).includes("super-secret-value"), false);
});
