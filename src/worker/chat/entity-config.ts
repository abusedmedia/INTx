import { fieldsFromSchema, type ResponseField } from "../../response-model.ts";
import type { ToolSettingValue } from "../../tools/types.ts";
import type { AgentToolView, ToolAdminView } from "../tools/tools.ts";
import type { ToolTriggerSettings } from "../tools/tool-triggers.ts";
import type { TriggerSettings } from "../triggers/triggers.ts";

const ASK =
  /\b(settings?|triggers?|schedule|cron|webhook|api\s+token|function\s+trigger|\bmcp\b)\b/i;
const ASK_LIST =
  /\b(which|what|list|show|enable|disable|turn\s+on|turn\s+off|check|uncheck).{0,48}\b(tools?|agents?)\b/i;
const ASK_STATUS =
  /\b(tools?|agents?).{0,48}\b(enabled|disabled|selected|checked|available|on|off)\b/i;

/** True when the latest user message is asking about Settings, Triggers, or tool/agent selection. */
export function asksForEntityConfig(text: string): boolean {
  const value = text.trim();
  if (!value) return false;
  return ASK.test(value) || ASK_LIST.test(value) || ASK_STATUS.test(value);
}

export function entityConfigPrompt(config: unknown): string {
  return [
    "The person asked about this item's Settings, Triggers, or which tools or agents are selected.",
    "The following JSON is read-only. Guide them to the sidebar to change it. Do not claim you changed Settings or Triggers.",
    "Secret values are never included—only names, and an API token only as a prefix when one exists.",
    "```json",
    JSON.stringify(config, null, 2),
    "```",
  ].join("\n");
}

export function withEntityConfig(system: string, config: unknown | null): string {
  if (!config) return system;
  return `${system}\n\n${entityConfigPrompt(config)}`;
}

export type ToolEntityConfig = {
  name: string;
  description: string;
  enabled: boolean;
  kind: "code" | "instance" | "private";
  plugin: string | null;
  secrets: string[];
  settings: Record<string, ToolSettingValue> | null;
  triggers: ReturnType<typeof publicToolTriggers> | null;
};

export function toolEntityConfig(tool: ToolAdminView, triggers: ToolTriggerSettings | null): ToolEntityConfig {
  const kind = tool.private ? "private" : tool.crafted ? "code" : "instance";
  return {
    name: tool.name,
    description: tool.description,
    enabled: tool.enabled,
    kind,
    plugin: tool.pluginName,
    secrets: tool.secrets,
    settings: tool.settings,
    triggers: tool.private
      ? null
      : publicToolTriggers(
          triggers ?? {
            scheduleEnabled: false,
            scheduleCron: "",
            scheduleInput: "",
            apiEnabled: false,
            apiTokenPrefix: "",
            webhookEnabled: false,
            webhookUrl: "",
            functionEnabled: false,
            mcpEnabled: tool.mcpEnabled,
          },
        ),
  };
}

export type AgentEntityConfig = {
  name: string;
  provider: string;
  model: string;
  jsonReply: ResponseField[] | null;
  tools: {
    selected: { name: string; description: string; locked: boolean }[];
    disabled: string[];
  };
  triggers: ReturnType<typeof publicAgentTriggers>;
};

export function agentEntityConfig(
  agent: {
    name: string;
    provider: string;
    model: string;
    responseModel?: ResponseField[];
    response_schema?: string;
  },
  tools: AgentToolView[],
  triggers: TriggerSettings,
): AgentEntityConfig {
  const responseModel =
    agent.responseModel ?? (agent.response_schema !== undefined ? fieldsFromSchema(agent.response_schema) : []);
  const selected: AgentEntityConfig["tools"]["selected"] = [];
  const disabled: string[] = [];
  for (const tool of tools) {
    if (tool.selected) {
      selected.push({ name: tool.name, description: tool.description, locked: tool.locked });
    } else {
      disabled.push(tool.name);
    }
  }
  return {
    name: agent.name,
    provider: agent.provider,
    model: agent.model,
    jsonReply: responseModel.length > 0 ? responseModel : null,
    tools: { selected, disabled },
    triggers: publicAgentTriggers(triggers),
  };
}

export type AppEntityConfig = {
  name: string;
  provider: string;
  model: string;
  tools: { name: string; selected: boolean }[];
  agents: { name: string; selected: boolean }[];
};

export function appEntityConfig(
  app: { name: string; provider: string; model: string },
  tools: { name: string; selected: boolean }[],
  agents: { name: string; selected: boolean }[],
): AppEntityConfig {
  return {
    name: app.name,
    provider: app.provider,
    model: app.model,
    tools: tools.map((tool) => ({ name: tool.name, selected: tool.selected })),
    agents: agents.map((agent) => ({ name: agent.name, selected: agent.selected })),
  };
}

export function publicToolTriggers(triggers: ToolTriggerSettings) {
  return {
    schedule: {
      enabled: triggers.scheduleEnabled,
      cron: triggers.scheduleCron,
      input: triggers.scheduleInput,
    },
    api: {
      enabled: triggers.apiEnabled,
      tokenPrefix: triggers.apiTokenPrefix,
    },
    webhook: {
      enabled: triggers.webhookEnabled,
      url: triggers.webhookUrl,
    },
    function: { enabled: triggers.functionEnabled },
    mcp: { enabled: triggers.mcpEnabled },
  };
}

export function publicAgentTriggers(triggers: TriggerSettings) {
  return {
    schedule: {
      enabled: triggers.scheduleEnabled,
      cron: triggers.scheduleCron,
      input: triggers.scheduleInput,
    },
    api: {
      enabled: triggers.apiEnabled,
      tokenPrefix: triggers.apiTokenPrefix,
    },
    webhook: {
      enabled: triggers.webhookEnabled,
      url: triggers.webhookUrl,
    },
    function: {
      enabled: triggers.functionEnabled,
      name: triggers.functionName,
      description: triggers.functionDescription,
      parameters: triggers.functionParameters,
    },
    mcp: { enabled: triggers.mcpEnabled },
  };
}
