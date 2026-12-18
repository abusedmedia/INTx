import type { McpServer } from "@modelcontextprotocol/server";
import { z, type ZodType } from "zod";
import { userMayUseAppBuilderMcp } from "../access/groups-db.ts";
import type { FunctionParameters } from "../triggers/triggers.ts";
import {
  listActivitiesForBuilder,
  listGroupsForBuilder,
  listModelsForBuilder,
  listUsersForBuilder,
  readCostForBuilder,
} from "./platform-builder-api.ts";
import { PLATFORM_BUILDER_MCP_NAMES } from "./platform-builder-names.ts";
import { zodParameters } from "./mcp-catalog.ts";

type ToolDef = {
  name: (typeof PLATFORM_BUILDER_MCP_NAMES)[number];
  title: string;
  description: string;
  parameters: FunctionParameters;
  schema?: ZodType;
  run: (env: Env, userId: string, args: Record<string, unknown>) => Promise<unknown>;
};

const EMPTY: FunctionParameters = { type: "object", properties: {}, required: [] };

const TOOLS: ToolDef[] = [
  {
    name: "models_list",
    title: "List models",
    description: "Lists providers, models, and prices. A provider secret is present or missing, never the value.",
    parameters: EMPTY,
    async run(env, userId) {
      return listModelsForBuilder(env, userId);
    },
  },
  {
    name: "activities_list",
    title: "List activities",
    description: "Lists one Activities tab: agents, apps, tools, or workflows. A super admin can pass ownerId.",
    parameters: EMPTY,
    schema: z.object({
      tab: z.string().describe("agents, apps, tools, or workflows."),
      ownerId: z.string().optional().describe("Limit to this owner. A super admin may omit it to see every owner."),
    }),
    async run(env, userId, args) {
      return listActivitiesForBuilder(env, userId, args);
    },
  },
  {
    name: "users_list",
    title: "List users",
    description: "Lists people on the allowlist, including groups. Needs the Users settings page.",
    parameters: EMPTY,
    async run(env, userId) {
      return listUsersForBuilder(env, userId);
    },
  },
  {
    name: "groups_list",
    title: "List groups",
    description: "Lists groups, members, and the sections and settings pages each group opens. Needs the Groups settings page.",
    parameters: EMPTY,
    async run(env, userId) {
      return listGroupsForBuilder(env, userId);
    },
  },
  {
    name: "cost_read",
    title: "Read cost",
    description: "Reads organization cost caps, group limits, and the deployment cost summary. Needs the Cost settings page.",
    parameters: EMPTY,
    async run(env, userId) {
      return readCostForBuilder(env, userId);
    },
  },
];

export async function registerPlatformBuilderTools(server: McpServer, env: Env, userId: string): Promise<boolean> {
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
