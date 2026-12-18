import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { userMayUseAppBuilderMcp } from "../access/groups-db.ts";
import {
  listOwnedWorkflows,
  readOwnedWorkflowForBuilder,
  saveOwnedWorkflow,
  saveOwnedWorkflowTriggers,
} from "../workflows/workflow-builder-api.ts";
import { WORKFLOW_BUILDER_MCP_NAMES, workflowsGuideText } from "../workflows/workflow-builder-names.ts";
import type { FunctionParameters } from "../triggers/triggers.ts";
import { zodParameters } from "./mcp-catalog.ts";

type ToolDef = {
  name: (typeof WORKFLOW_BUILDER_MCP_NAMES)[number];
  title: string;
  description: string;
  parameters: FunctionParameters;
  schema?: ReturnType<typeof workflowSaveSchema> | ReturnType<typeof workflowTriggersSchema>;
  run: (env: Env, userId: string, args: Record<string, unknown>) => Promise<unknown>;
};

const EMPTY: FunctionParameters = { type: "object", properties: {}, required: [] };

const TOOLS: ToolDef[] = [
  {
    name: "workflows_guide",
    title: "Workflows guide",
    description: "Returns the contract for listing, creating, and editing an INTx workflow over MCP.",
    parameters: EMPTY,
    async run() {
      return { guide: workflowsGuideText() };
    },
  },
  {
    name: "workflows_list",
    title: "List workflows",
    description: "Lists workflows this account owns, plus the tools and database calls a step may use.",
    parameters: EMPTY,
    async run(env, userId) {
      return listOwnedWorkflows(env, userId);
    },
  },
  {
    name: "workflow_read",
    title: "Read workflow",
    description: "Reads one owned workflow: name, steps, input schema, output mapping, and the tools a step may use.",
    parameters: {
      type: "object",
      properties: {
        workflowId: { type: "string", description: "The workflow id from workflows_list or workflow_save." },
      },
      required: ["workflowId"],
    },
    async run(env, userId, args) {
      const workflowId = typeof args.workflowId === "string" ? args.workflowId.trim() : "";
      if (!workflowId) throw new Error("Name the workflow.");
      return readOwnedWorkflowForBuilder(env, userId, workflowId);
    },
  },
  {
    name: "workflow_save",
    title: "Save workflow",
    description:
      "Creates or updates a workflow this account owns. Omit workflowId to create. Send steps to replace the whole list. Call workflows_guide for the step contract.",
    parameters: EMPTY,
    schema: workflowSaveSchema(),
    async run(env, userId, args) {
      return saveOwnedWorkflow(env, userId, args);
    },
  },
  {
    name: "workflow_triggers",
    title: "Workflow triggers",
    description:
      "Reads or replaces Schedule, API, Webhook, and MCP on a workflow this account owns. rotateApiToken returns a new token once.",
    parameters: EMPTY,
    schema: workflowTriggersSchema(),
    async run(env, userId, args) {
      return saveOwnedWorkflowTriggers(env, userId, args);
    },
  },
];

function workflowSaveSchema() {
  return z.object({
    workflowId: z.string().optional().describe("Omit to create. Pass the id from workflows_list to update."),
    name: z.string().optional().describe("Workflow name, at most 80 characters. Required when creating."),
    description: z.string().optional().describe("What the workflow does."),
    inputSchema: z
      .union([z.string(), z.record(z.string(), z.unknown())])
      .optional()
      .describe("JSON Schema object for the job input, or that schema as JSON text."),
    steps: z
      .array(z.record(z.string(), z.unknown()))
      .optional()
      .describe("Full step list. Omit on update to keep the current steps. See workflows_guide."),
    outputMap: z
      .union([z.string(), z.record(z.string(), z.unknown()), z.null()])
      .optional()
      .describe("Template object, JSON text, or an empty string to return the last step."),
    enabled: z.boolean().optional().describe("Whether the workflow can run."),
  });
}

function workflowTriggersSchema() {
  return z.object({
    workflowId: z.string().describe("The workflow id."),
    rotateApiToken: z.boolean().optional().describe("Return a new API token once. The API must already be on."),
    scheduleEnabled: z.boolean().optional(),
    scheduleCron: z.string().optional().describe("Five-field cron in UTC."),
    scheduleInput: z.string().optional().describe("JSON object as text, or empty."),
    apiEnabled: z.boolean().optional(),
    webhookEnabled: z.boolean().optional(),
    webhookUrl: z.string().optional(),
    mcpEnabled: z.boolean().optional(),
  });
}

export async function registerWorkflowBuilderTools(server: McpServer, env: Env, userId: string): Promise<boolean> {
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
