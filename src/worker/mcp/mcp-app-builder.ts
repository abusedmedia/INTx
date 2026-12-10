import type { McpServer } from "@modelcontextprotocol/server";
import { userMayUseAppBuilderMcp } from "../access/groups-db.ts";
import {
  applyOwnedAppData,
  bindOwnedApp,
  listOwnedApps,
  readOwnedApp,
  saveOwnedApp,
} from "../apps/app-builder-api.ts";
import { APP_BUILDER_MCP_NAMES, appsGuideText } from "../apps/app-builder-names.ts";
import type { FunctionParameters } from "../triggers/triggers.ts";
import { zodParameters } from "./mcp-catalog.ts";

type ToolDef = {
  name: (typeof APP_BUILDER_MCP_NAMES)[number];
  title: string;
  description: string;
  parameters: FunctionParameters;
  run: (env: Env, userId: string, args: Record<string, unknown>) => Promise<unknown>;
};

const EMPTY: FunctionParameters = { type: "object", properties: {}, required: [] };

const TOOLS: ToolDef[] = [
  {
    name: "apps_guide",
    title: "Apps guide",
    description: "Returns the contract for writing an INTx app page and data model over MCP.",
    parameters: EMPTY,
    async run() {
      return { guide: appsGuideText() };
    },
  },
  {
    name: "apps_list",
    title: "List apps",
    description: "Lists apps this account owns (id and name).",
    parameters: EMPTY,
    async run(env, userId) {
      return listOwnedApps(env, userId);
    },
  },
  {
    name: "app_read",
    title: "Read app",
    description: "Reads one owned app: source, input model, tools, agents, calls, and tables.",
    parameters: {
      type: "object",
      properties: {
        appId: { type: "string", description: "The app id from apps_list or app_save." },
      },
      required: ["appId"],
    },
    async run(env, userId, args) {
      const appId = typeof args.appId === "string" ? args.appId.trim() : "";
      if (!appId) throw new Error("Name the app.");
      const read = await readOwnedApp(env, userId, appId);
      if ("error" in read) throw new Error(read.error);
      return read;
    },
  },
  {
    name: "app_save",
    title: "Save app",
    description: "Creates or updates an owned app name, React source, and input model. Compiles before save.",
    parameters: {
      type: "object",
      properties: {
        appId: { type: "string", description: "Omit to create. Pass to update that app." },
        name: { type: "string", description: "App name." },
        source: { type: "string", description: "Full React component source for Interface()." },
        input: {
          type: "array",
          description: "Input model fields: name, type (string|number|boolean), description. Empty list clears.",
        },
      },
      required: [],
    },
    async run(env, userId, args) {
      const saved = await saveOwnedApp(env, userId, {
        appId: typeof args.appId === "string" ? args.appId.trim() : undefined,
        name: typeof args.name === "string" ? args.name : undefined,
        source: typeof args.source === "string" ? args.source : undefined,
        inputFields: args.input,
      });
      if ("error" in saved) throw new Error(saved.error);
      return saved;
    },
  },
  {
    name: "app_bind",
    title: "Bind app tools",
    description: "Replaces the tools and agents this owned app may call. Send the full selection.",
    parameters: {
      type: "object",
      properties: {
        appId: { type: "string", description: "The app id." },
        tools: {
          type: "array",
          description:
            "Tool grants from app_read (full list to keep): objects { key, full?: boolean, presets?: string[] } or bare tool key strings for full tool.",
        },
        agents: {
          type: "array",
          description:
            "Objects { id, plainLanguage?: boolean, calls: string[] }. plainLanguage grants a model turn; calls grants database calls. Omit plainLanguage to keep the older true default.",
        },
      },
      required: ["appId"],
    },
    async run(env, userId, args) {
      const appId = typeof args.appId === "string" ? args.appId.trim() : "";
      if (!appId) throw new Error("Name the app.");
      const bound = await bindOwnedApp(env, userId, appId, {
        tools: args.tools,
        agents: args.agents,
      });
      if ("error" in bound) throw new Error(bound.error);
      return bound;
    },
  },
  {
    name: "app_data",
    title: "App data model",
    description:
      "Creates or updates the data agent for an owned app: table statement and database calls. Pass agentId to update.",
    parameters: {
      type: "object",
      properties: {
        appId: { type: "string", description: "The app id." },
        name: { type: "string", description: "Data agent name." },
        instructions: { type: "string", description: "What the records are." },
        statement: {
          type: "string",
          description: "One CREATE TABLE, or for updates one schema change or empty string.",
        },
        calls: {
          type: "array",
          description: "Database calls with name, inputSchema, outputSchema, statement, and params.",
        },
        agentId: { type: "string", description: "Pass to update a checked agent on this app." },
        confirmNew: {
          type: "boolean",
          description: "Set true to create another data agent when one already exists.",
        },
      },
      required: ["appId", "name", "instructions", "statement", "calls"],
    },
    async run(env, userId, args) {
      const result = await applyOwnedAppData(env, userId, args);
      if ("error" in result) {
        if (result.agents) {
          return { error: result.error, agents: result.agents };
        }
        throw new Error(result.error);
      }
      return result;
    },
  },
];

/** Seed the MCP catalog so deployment tools cannot take these names. */
export function appBuilderReservedNames(): ReadonlySet<string> {
  return new Set(APP_BUILDER_MCP_NAMES);
}

export async function registerAppBuilderTools(server: McpServer, env: Env, userId: string): Promise<boolean> {
  if (!(await userMayUseAppBuilderMcp(env, userId))) return false;
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description.slice(0, 500),
        inputSchema: zodParameters(tool.parameters),
      },
      async (args) => {
        try {
          if (!(await userMayUseAppBuilderMcp(env, userId))) {
            throw new Error("App Builder is not available on MCP for this account.");
          }
          const value = await tool.run(env, userId, argsRecord(args));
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
