import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyTriggerSettings } from "../triggers/triggers.ts";
import { emptyToolTriggers } from "../tools/tool-triggers.ts";
import {
  agentEntityConfig,
  appEntityConfig,
  asksForEntityConfig,
  entityConfigPrompt,
  toolEntityConfig,
  withEntityConfig,
} from "./entity-config.ts";
import type { AgentToolView, ToolAdminView } from "../tools/tools.ts";

describe("asksForEntityConfig", () => {
  it("matches Settings, Triggers, and selection questions", () => {
    assert.equal(asksForEntityConfig("What are my settings?"), true);
    assert.equal(asksForEntityConfig("Is the schedule trigger on?"), true);
    assert.equal(asksForEntityConfig("Which tools are enabled?"), true);
    assert.equal(asksForEntityConfig("Show the agents that are selected"), true);
    assert.equal(asksForEntityConfig("Turn on MCP"), true);
  });

  it("ignores ordinary build requests", () => {
    assert.equal(asksForEntityConfig("Add a button that calls the weather tool"), false);
    assert.equal(asksForEntityConfig("Rewrite the follow-up to keep only the id"), false);
    assert.equal(asksForEntityConfig(""), false);
  });
});

describe("entity config shapes", () => {
  it("serializes a code tool with triggers and secret names only", () => {
    const tool = toolEntityConfig(sampleTool(), {
      ...emptyToolTriggers(),
      scheduleEnabled: true,
      scheduleCron: "0 8 * * *",
      apiTokenPrefix: "abcd1234",
      mcpEnabled: true,
    });
    assert.equal(tool.kind, "code");
    assert.deepEqual(tool.secrets, ["TOOL_API"]);
    assert.equal(tool.triggers?.schedule.cron, "0 8 * * *");
    assert.equal(tool.triggers?.api.tokenPrefix, "abcd1234");
    assert.equal(tool.triggers?.mcp.enabled, true);
    assert.equal(tool.cache.enabled, false);
    assert.equal(tool.cache.ttlSeconds, 3600);
  });

  it("omits triggers for a private tool", () => {
    const tool = toolEntityConfig({ ...sampleTool(), private: true, crafted: false }, emptyToolTriggers());
    assert.equal(tool.kind, "private");
    assert.equal(tool.triggers, null);
  });

  it("lists selected agent tools in full and disabled tools by name", () => {
    const tools: AgentToolView[] = [
      { key: "a", name: "Alpha", description: "Does A.", selected: true, full: true, presets: [] },
      { key: "b", name: "Beta", description: "Does B.", selected: false, full: false, presets: [] },
      { key: "c", name: "Clock", description: "Time.", selected: true, full: true, presets: [] },
    ];
    const config = agentEntityConfig(
      { name: "Notes", provider: "workers-ai", model: "llama" },
      tools,
      emptyTriggerSettings(),
    );
    assert.deepEqual(config.tools.selected, [
      { name: "Alpha", description: "Does A." },
      { name: "Clock", description: "Time." },
    ]);
    assert.deepEqual(config.tools.disabled, ["Beta"]);
  });

  it("lists app tools and agents with selected status", () => {
    const config = appEntityConfig(
      { name: "Board", provider: "workers-ai", model: "llama" },
      [
        { name: "Store", selected: true },
        { name: "Weather", selected: false },
      ],
      [{ name: "Notes", selected: true }],
    );
    assert.deepEqual(config.tools, [
      { name: "Store", selected: true },
      { name: "Weather", selected: false },
    ]);
    assert.deepEqual(config.agents, [{ name: "Notes", selected: true }]);
  });

  it("appends a read-only fence only when config is present", () => {
    assert.equal(withEntityConfig("Base.", null), "Base.");
    const block = entityConfigPrompt({ name: "Notes" });
    assert.match(block, /read-only/);
    assert.match(block, /```json/);
    assert.match(withEntityConfig("Base.", { name: "Notes" }), /Base\.\n\nThe person asked/);
  });
});

function sampleTool(): ToolAdminView {
  return {
    key: "t1",
    name: "Adder",
    description: "Adds numbers.",
    parameters: { type: "object", properties: {}, required: [] },
    code: "export async function run() { return {}; }",
    enabled: true,
    mcpEnabled: false,
    crafted: true,
    instance: false,
    presetCapable: false,
    pluginKey: null,
    pluginName: null,
    settings: null,
    fields: null,
    secrets: ["TOOL_API"],
    folder: "",
    starred: false,
    cacheEnabled: false,
    cacheTtlSeconds: 3600,
    createdAt: "2026-01-01T00:00:00.000Z",
    private: false,
  };
}
