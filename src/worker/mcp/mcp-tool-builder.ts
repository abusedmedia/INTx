import type { McpServer } from "@modelcontextprotocol/server";
import { z, type ZodType } from "zod";
import { userMayUseAppBuilderMcp } from "../access/groups-db.ts";
import {
  listToolsForBuilder,
  readToolForBuilder,
  saveToolForBuilder,
  saveToolPresetsForBuilder,
  saveToolTriggersForBuilder,
} from "../tools/tool-builder-api.ts";
import { TOOL_BUILDER_MCP_NAMES, toolsGuideText } from "../tools/tool-builder-names.ts";
import type { FunctionParameters } from "../triggers/triggers.ts";
import { zodParameters } from "./mcp-catalog.ts";

type ToolDef = {
  name: (typeof TOOL_BUILDER_MCP_NAMES)[number];
  title: string;
  description: string;
  parameters: FunctionParameters;
  schema?: ZodType;
  run: (env: Env, userId: string, args: Record<string, unknown>) => Promise<unknown>;
};

const EMPTY: FunctionParameters = { type: "object", properties: {}, required: [] };

const TOOLS: ToolDef[] = [
  {
    name: "tools_guide",
    title: "Tools guide",
    description: "Returns the contract for listing, creating, and editing an INTx tool over MCP.",
    parameters: EMPTY,
    async run() {
      return { guide: toolsGuideText() };
    },
  },
  {
    name: "tools_list",
    title: "List tools",
    description: "Lists tools on this deployment and the kinds a save may create.",
    parameters: EMPTY,
    async run(env, userId) {
      return listToolsForBuilder(env, userId);
    },
  },
  {
    name: "tool_read",
    title: "Read tool",
    description: "Reads one tool: settings, source, presets, triggers, and which secret names are set.",
    parameters: {
      type: "object",
      properties: { key: { type: "string", description: "The tool key from tools_list or tool_save." } },
      required: ["key"],
    },
    async run(env, userId, args) {
      const key = typeof args.key === "string" ? args.key.trim() : "";
      if (!key) throw new Error("Name the tool.");
      return readToolForBuilder(env, userId, key);
    },
  },
  {
    name: "tool_save",
    title: "Save tool",
    description:
      "Creates or updates a tool. Omit key to create and send plugin. delete true removes it. Call tools_guide for the contract.",
    parameters: EMPTY,
    schema: toolSaveSchema(),
    async run(env, userId, args) {
      return saveToolForBuilder(env, userId, args);
    },
  },
  {
    name: "tool_presets",
    title: "Save tool presets",
    description: "Replaces the presets on a tool. Send the full list. An empty list removes them.",
    parameters: EMPTY,
    schema: toolPresetsSchema(),
    async run(env, userId, args) {
      return saveToolPresetsForBuilder(env, userId, args);
    },
  },
  {
    name: "tool_triggers",
    title: "Tool triggers",
    description:
      "Reads or replaces Schedule, API, Webhook, and MCP on a tool. rotateApiToken returns a new token once.",
    parameters: EMPTY,
    schema: toolTriggersSchema(),
    async run(env, userId, args) {
      return saveToolTriggersForBuilder(env, userId, args);
    },
  },
];

function toolSaveSchema() {
  return z.object({
    key: z.string().optional().describe("Omit to create. Pass the key from tools_list to update."),
    plugin: z
      .string()
      .optional()
      .describe("Required when creating. code, http_request, postgres, mcp_server, browser, artifacts, dropbox, drive, sheets, docs, gmail, trello, hubspot, or intx_bridge."),
    name: z.string().optional(),
    description: z.string().optional(),
    settings: z.record(z.string(), z.unknown()).optional().describe("Instance settings. Secret fields are names, not values."),
    secrets: z.array(z.string()).optional().describe("TOOL_ secret names for a code tool."),
    code: z.string().optional().describe("Code-tool source, or follow-up source for another kind."),
    enabled: z.boolean().optional(),
    delete: z.boolean().optional().describe("Remove this tool."),
  });
}

function toolPresetsSchema() {
  return z.object({
    key: z.string().describe("The tool key."),
    presets: z
      .array(z.record(z.string(), z.unknown()))
      .describe("Full preset list. Each preset has name, enabled, description, fixedPayload, and inputSchema."),
  });
}

function toolTriggersSchema() {
  return z.object({
    key: z.string().describe("The tool key."),
    rotateApiToken: z.boolean().optional().describe("Return a new API token once. The API must already be on."),
    scheduleEnabled: z.boolean().optional(),
    scheduleCron: z.string().optional().describe("Five-field cron in UTC."),
    scheduleInput: z.string().optional(),
    apiEnabled: z.boolean().optional(),
    webhookEnabled: z.boolean().optional(),
    webhookUrl: z.string().optional(),
    mcpEnabled: z.boolean().optional(),
  });
}

export async function registerToolBuilderTools(server: McpServer, env: Env, userId: string): Promise<boolean> {
  if (!(await userMayUseAppBuilderMcp(env, userId))) return false;
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description.slice(0, 500),
        inputSchema: tool.schema ?? zodParameters(tool.parameters),
      },
      async (args) => {
        try {
          if (!(await userMayUseAppBuilderMcp(env, userId))) {
            throw new Error("App Builder is not available on MCP for this account.");
          }
          const value = await tool.run(env, userId, argsRecord(args));
          if (value && typeof value === "object" && "error" in value && typeof value.error === "string") {
            throw new Error(value.error);
          }
          return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
        } catch (error) {
          const text = error instanceof Error ? error.message : "The call failed.";
          return { isError: true, content: [{ type: "text" as const, text: text.slice(0, 2000) }] };
        }
      },
    );
  }
  return true;
}

function argsRecord(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== "object" || Array.isArray(args)) return {};
  return args as Record<string, unknown>;
}
