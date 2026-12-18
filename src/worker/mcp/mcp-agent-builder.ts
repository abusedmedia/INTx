import type { McpServer } from "@modelcontextprotocol/server";
import { z, type ZodType } from "zod";
import { userMayUseAppBuilderMcp } from "../access/groups-db.ts";
import {
  listOwnedAgents,
  readOwnedAgentForBuilder,
  saveOwnedAgent,
  saveOwnedAgentAgents,
  saveOwnedAgentCalls,
  saveOwnedAgentFiles,
  saveOwnedAgentSchema,
  saveOwnedAgentTriggers,
  saveOwnedAgentWorkflows,
} from "../agents/agent-builder-api.ts";
import { readAgentInterface, saveAgentInterface } from "../apps/app-builder-api.ts";
import { AGENT_BUILDER_MCP_NAMES, agentsGuideText } from "../agents/agent-builder-names.ts";
import type { FunctionParameters } from "../triggers/triggers.ts";
import { zodParameters } from "./mcp-catalog.ts";

type ToolDef = {
  name: (typeof AGENT_BUILDER_MCP_NAMES)[number];
  title: string;
  description: string;
  parameters: FunctionParameters;
  schema?: ZodType;
  run: (env: Env, userId: string, args: Record<string, unknown>) => Promise<unknown>;
};

const EMPTY: FunctionParameters = { type: "object", properties: {}, required: [] };

const TOOLS: ToolDef[] = [
  {
    name: "agents_guide",
    title: "Agents guide",
    description: "Returns the contract for listing, creating, and editing an INTx agent and its database calls over MCP.",
    parameters: EMPTY,
    async run() {
      return { guide: agentsGuideText() };
    },
  },
  {
    name: "agents_list",
    title: "List agents",
    description: "Lists agents this account owns, plus the models and tools a save may use.",
    parameters: EMPTY,
    async run(env, userId) {
      return listOwnedAgents(env, userId);
    },
  },
  {
    name: "agent_read",
    title: "Read agent",
    description:
      "Reads one owned agent: name, instructions, model, sharing, tools, calls, tables, files, triggers, checklists, and connections.",
    parameters: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "The agent id from agents_list or agent_save." },
      },
      required: ["agentId"],
    },
    async run(env, userId, args) {
      const agentId = typeof args.agentId === "string" ? args.agentId.trim() : "";
      if (!agentId) throw new Error("Name the agent.");
      return readOwnedAgentForBuilder(env, userId, agentId);
    },
  },
  {
    name: "agent_save",
    title: "Save agent",
    description:
      "Creates or updates an agent this account owns. Omit agentId to create. Send tools to replace the selection. Call agents_guide for the contract.",
    parameters: EMPTY,
    schema: agentSaveSchema(),
    async run(env, userId, args) {
      return saveOwnedAgent(env, userId, args);
    },
  },
  {
    name: "agent_calls",
    title: "Save agent calls",
    description:
      "Replaces the database calls on an agent this account owns. Send the full list. An empty list removes them. Call agents_guide for the call contract.",
    parameters: EMPTY,
    schema: agentCallsSchema(),
    async run(env, userId, args) {
      return saveOwnedAgentCalls(env, userId, args);
    },
  },
  {
    name: "agent_agents",
    title: "Save agent checklist",
    description:
      "Replaces the Agents checklist on an agent this account owns. Send the full list. An empty list clears it.",
    parameters: EMPTY,
    schema: agentAgentsSchema(),
    async run(env, userId, args) {
      return saveOwnedAgentAgents(env, userId, args);
    },
  },
  {
    name: "agent_workflows",
    title: "Save agent workflows",
    description: "Replaces the workflows checked on an agent this account owns. Send the full id list.",
    parameters: EMPTY,
    schema: agentWorkflowsSchema(),
    async run(env, userId, args) {
      return saveOwnedAgentWorkflows(env, userId, args);
    },
  },
  {
    name: "agent_triggers",
    title: "Agent triggers",
    description:
      "Reads or replaces Schedule, API, Webhook, and MCP on an agent this account owns. rotateApiToken returns a new token once.",
    parameters: EMPTY,
    schema: agentTriggersSchema(),
    async run(env, userId, args) {
      return saveOwnedAgentTriggers(env, userId, args);
    },
  },
  {
    name: "agent_files",
    title: "Save agent file calls",
    description:
      "Replaces the file calls on an agent this account owns. Send the full list. An empty list removes them.",
    parameters: EMPTY,
    schema: agentFilesSchema(),
    async run(env, userId, args) {
      return saveOwnedAgentFiles(env, userId, args);
    },
  },
  {
    name: "agent_schema",
    title: "Change agent tables",
    description:
      "Runs one CREATE TABLE, CREATE INDEX, ALTER TABLE, DROP TABLE, or DROP INDEX on an agent this account owns.",
    parameters: EMPTY,
    schema: agentSchemaSchema(),
    async run(env, userId, args) {
      return saveOwnedAgentSchema(env, userId, args);
    },
  },
  {
    name: "agent_interface_read",
    title: "Read agent interface",
    description: "Reads the optional page on an agent this account owns.",
    parameters: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "The agent id." },
      },
      required: ["agentId"],
    },
    async run(env, userId, args) {
      const agentId = typeof args.agentId === "string" ? args.agentId.trim() : "";
      if (!agentId) throw new Error("Name the agent.");
      const read = await readAgentInterface(env, userId, agentId);
      if ("error" in read) throw new Error(read.error);
      return read;
    },
  },
  {
    name: "agent_interface_save",
    title: "Save agent interface",
    description: "Creates or updates the React page on an agent this account owns. Compiles before save.",
    parameters: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "The agent id." },
        name: { type: "string", description: "Page name. Defaults to the agent name when creating." },
        source: { type: "string", description: "Full React component source for Interface()." },
        input: {
          type: "array",
          description: "Input model fields: name, type (string|number|boolean), description. Empty list clears.",
        },
      },
      required: ["agentId"],
    },
    async run(env, userId, args) {
      const agentId = typeof args.agentId === "string" ? args.agentId.trim() : "";
      if (!agentId) throw new Error("Name the agent.");
      const saved = await saveAgentInterface(env, userId, {
        agentId,
        name: typeof args.name === "string" ? args.name : undefined,
        source: typeof args.source === "string" ? args.source : undefined,
        inputFields: args.input,
      });
      if ("error" in saved) throw new Error(saved.error);
      return saved;
    },
  },
];

function agentSaveSchema() {
  return z.object({
    agentId: z.string().optional().describe("Omit to create. Pass the id from agents_list to update."),
    name: z.string().optional().describe("Agent name, at most 80 characters. Required when creating."),
    instructions: z
      .string()
      .optional()
      .describe("Instructions, at most 8000 characters. Omit on create to use the prompt saved for a new agent."),
    provider: z
      .string()
      .optional()
      .describe("Model provider from models. Send with model, or omit both."),
    model: z.string().optional().describe("Model id from models. Send with provider, or omit both."),
    sharing: z.string().optional().describe("shared or personal. A new agent is shared when omitted."),
    tools: z
      .array(
        z.union([
          z.string(),
          z.object({
            key: z.string().describe("Tool key from tools."),
            full: z.boolean().optional().describe("Grant the full tool. Defaults to true when presets is omitted or empty, false otherwise."),
            presets: z.array(z.string()).optional().describe("Enabled preset names on that tool instance."),
          }),
        ]),
      )
      .optional()
      .describe(
        "Tool grants from tools: objects { key, full?, presets? } or bare tool key strings (full tool). Sending this replaces the selection. An empty list clears it. Omit to keep the current tools.",
      ),
  });
}

function agentCallsSchema() {
  return z.object({
    agentId: z.string().describe("The agent id from agents_list or agent_save."),
    calls: z
      .array(
        z.object({
          name: z.string().optional().describe("Letters, numbers, and underscores. Empty only when this is the only call."),
          enabled: z.boolean().describe("A call stays off until this is true."),
          inputSchema: z
            .union([z.string(), z.record(z.string(), z.unknown())])
            .describe("JSON object schema, or that schema as text."),
          outputSchema: z
            .union([z.string(), z.record(z.string(), z.unknown())])
            .describe("One object or a list of objects, or that schema as text."),
          statement: z.string().describe("One SELECT, or one INSERT, UPDATE, or DELETE that uses RETURNING."),
          params: z.array(z.string()).describe("Input field names, in the order of the ? placeholders."),
        }),
      )
      .describe("Full call list. Replaces every database call on the agent. An empty list removes them."),
  });
}

function agentAgentsSchema() {
  return z.object({
    agentId: z.string().describe("The agent id."),
    agents: z
      .array(
        z.object({
          id: z.string().describe("Agent id this account can open."),
          plainLanguage: z.boolean().optional().describe("Allow a model turn. Defaults to true."),
          calls: z.array(z.string()).describe("Enabled database call names. Empty when that agent has one unnamed call."),
          fileCalls: z.array(z.string()).optional().describe("Enabled file call names."),
        }),
      )
      .describe("Full checklist. An empty list clears it."),
  });
}

function agentWorkflowsSchema() {
  return z.object({
    agentId: z.string().describe("The agent id."),
    ids: z.array(z.string()).describe("Workflow ids this account owns. An empty list clears the checklist."),
  });
}

function agentTriggersSchema() {
  return z.object({
    agentId: z.string().describe("The agent id."),
    rotateApiToken: z.boolean().optional().describe("Return a new API token once. The API must already be on."),
    scheduleEnabled: z.boolean().optional(),
    scheduleCron: z.string().optional().describe("Five-field cron in UTC."),
    scheduleInput: z.string().optional(),
    apiEnabled: z.boolean().optional(),
    apiResponseSchema: z.string().optional().describe("JSON Schema for the API reply, or empty."),
    webhookEnabled: z.boolean().optional(),
    webhookUrl: z.string().optional(),
    mcpEnabled: z.boolean().optional(),
  });
}

function agentFilesSchema() {
  return z.object({
    agentId: z.string().describe("The agent id."),
    calls: z
      .array(
        z.object({
          name: z.string().describe("Letters, numbers, and underscores."),
          enabled: z.boolean(),
          operation: z.string().describe("listTree, readFile, writeFile, or search."),
          inputSchema: z.union([z.string(), z.record(z.string(), z.unknown())]),
          outputSchema: z.union([z.string(), z.record(z.string(), z.unknown())]),
          literals: z.record(z.string(), z.string()).describe("Fixed argument values."),
          params: z.record(z.string(), z.string()).describe("Argument name to input field name."),
        }),
      )
      .describe("Full file-call list. An empty list removes them."),
  });
}

function agentSchemaSchema() {
  return z.object({
    agentId: z.string().describe("The agent id."),
    statement: z
      .string()
      .describe("One CREATE TABLE, CREATE INDEX, ALTER TABLE, DROP TABLE, or DROP INDEX. No placeholders."),
  });
}

export async function registerAgentBuilderTools(server: McpServer, env: Env, userId: string): Promise<boolean> {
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
