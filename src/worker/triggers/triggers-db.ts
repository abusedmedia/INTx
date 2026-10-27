import { fieldsFromSchema, withReplyShape } from "../../response-model.ts";
import { randomToken } from "../auth/crypto";
import {
  emptyTriggerSettings,
  hashToken,
  readFunctionParameters,
  type FunctionParameters,
  type TriggerInput,
  type TriggerSettings,
} from "./triggers";

export type FunctionTool = {
  agentId: string;
  agentName: string;
  name: string;
  description: string;
  parameters: FunctionParameters;
};

type TriggerRow = {
  schedule_enabled: number;
  schedule_cron: string;
  schedule_input: string;
  api_enabled: number;
  api_token_hash: string;
  api_token_prefix: string;
  webhook_enabled: number;
  webhook_url: string;
  function_enabled: number;
  function_name: string;
  function_description: string;
  function_parameters: string;
  mcp_enabled: number;
};

const COLUMNS = `schedule_enabled, schedule_cron, schedule_input, api_enabled, api_token_hash,
  api_token_prefix, webhook_enabled, webhook_url, function_enabled, function_name,
  function_description, function_parameters, mcp_enabled`;

function mapSettings(row: TriggerRow | null): TriggerSettings {
  if (!row) return emptyTriggerSettings();
  return {
    scheduleEnabled: row.schedule_enabled === 1,
    scheduleCron: row.schedule_cron,
    scheduleInput: row.schedule_input,
    apiEnabled: row.api_enabled === 1,
    apiTokenPrefix: row.api_token_prefix,
    webhookEnabled: row.webhook_enabled === 1,
    webhookUrl: row.webhook_url,
    functionEnabled: row.function_enabled === 1,
    functionName: row.function_name,
    functionDescription: row.function_description,
    functionParameters: row.function_parameters,
    mcpEnabled: row.mcp_enabled === 1,
  };
}

export async function readTriggers(env: Env, agentId: string): Promise<TriggerSettings> {
  const row = await readTriggerRow(env, agentId);
  return mapSettings(row);
}

export async function readTriggerRow(env: Env, agentId: string): Promise<TriggerRow | null> {
  return env.DB.prepare(`SELECT ${COLUMNS} FROM agent_triggers WHERE agent_id = ?`)
    .bind(agentId)
    .first<TriggerRow>();
}

export async function functionNameConflict(
  env: Env,
  ownerId: string,
  agentId: string,
  name: string,
  toolKeys: readonly string[],
): Promise<string | null> {
  if (toolKeys.includes(name)) return "That function name is already a tool.";

  const other = await env.DB.prepare(
    `SELECT t.agent_id
     FROM agent_triggers t
     JOIN agents a ON a.id = t.agent_id
     WHERE a.owner_id = ? AND t.function_enabled = 1 AND t.function_name = ? AND t.agent_id != ?`,
  )
    .bind(ownerId, name, agentId)
    .first<{ agent_id: string }>();
  if (other) return "Another agent already uses that function name.";
  return null;
}

export async function writeTriggers(
  env: Env,
  agentId: string,
  input: TriggerInput,
): Promise<{ triggers: TriggerSettings; apiToken?: string }> {
  const existing = await readTriggerRow(env, agentId);
  let hash = existing?.api_token_hash ?? "";
  let prefix = existing?.api_token_prefix ?? "";
  let apiToken: string | undefined;
  if (input.apiEnabled && !hash) {
    apiToken = randomToken(32);
    hash = await hashToken(apiToken);
    prefix = apiToken.slice(0, 8);
  }

  await env.DB.prepare(
    `INSERT INTO agent_triggers (
       agent_id, schedule_enabled, schedule_cron, schedule_input, api_enabled, api_token_hash,
       api_token_prefix, webhook_enabled, webhook_url, function_enabled, function_name,
       function_description, function_parameters, mcp_enabled
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(agent_id) DO UPDATE SET
       schedule_enabled = excluded.schedule_enabled,
       schedule_cron = excluded.schedule_cron,
       schedule_input = excluded.schedule_input,
       api_enabled = excluded.api_enabled,
       api_token_hash = excluded.api_token_hash,
       api_token_prefix = excluded.api_token_prefix,
       webhook_enabled = excluded.webhook_enabled,
       webhook_url = excluded.webhook_url,
       function_enabled = excluded.function_enabled,
       function_name = excluded.function_name,
       function_description = excluded.function_description,
       function_parameters = excluded.function_parameters,
       mcp_enabled = excluded.mcp_enabled`,
  )
    .bind(
      agentId,
      input.scheduleEnabled ? 1 : 0,
      input.scheduleCron,
      input.scheduleInput,
      input.apiEnabled ? 1 : 0,
      hash,
      prefix,
      input.webhookEnabled ? 1 : 0,
      input.webhookUrl,
      input.functionEnabled ? 1 : 0,
      input.functionName,
      input.functionDescription,
      input.functionParameters,
      input.mcpEnabled ? 1 : 0,
    )
    .run();

  return {
    triggers: {
      ...input,
      apiTokenPrefix: prefix,
    },
    ...(apiToken ? { apiToken } : {}),
  };
}

export async function writeScheduleColumns(
  env: Env,
  agentId: string,
  scheduleEnabled: boolean,
  scheduleCron: string,
): Promise<void> {
  await env.DB.prepare(
    "UPDATE agent_triggers SET schedule_enabled = ?, schedule_cron = ? WHERE agent_id = ?",
  )
    .bind(scheduleEnabled ? 1 : 0, scheduleCron, agentId)
    .run();
}

export async function rotateApiToken(
  env: Env,
  agentId: string,
): Promise<{ apiToken: string; apiTokenPrefix: string }> {
  const apiToken = randomToken(32);
  const hash = await hashToken(apiToken);
  const apiTokenPrefix = apiToken.slice(0, 8);
  await env.DB.prepare(
    "UPDATE agent_triggers SET api_token_hash = ?, api_token_prefix = ? WHERE agent_id = ?",
  )
    .bind(hash, apiTokenPrefix, agentId)
    .run();
  return { apiToken, apiTokenPrefix };
}

export async function listFunctionTools(
  env: Env,
  ownerId: string,
  exceptAgentIds: string[],
): Promise<FunctionTool[]> {
  const result = await env.DB.prepare(
    `SELECT t.agent_id, t.function_name, t.function_description, t.function_parameters, a.name,
            a.response_schema
     FROM agent_triggers t
     JOIN agents a ON a.id = t.agent_id
     WHERE a.owner_id = ? AND t.function_enabled = 1
     ORDER BY t.function_name`,
  )
    .bind(ownerId)
    .all<{
      agent_id: string;
      function_name: string;
      function_description: string;
      function_parameters: string;
      name: string;
      response_schema: string;
    }>();

  const hidden = new Set(exceptAgentIds);
  const tools: FunctionTool[] = [];
  for (const row of result.results) {
    if (hidden.has(row.agent_id)) continue;
    const parsed = readFunctionParameters(row.function_parameters);
    if ("error" in parsed) continue;
    tools.push({
      agentId: row.agent_id,
      agentName: row.name,
      name: row.function_name,
      description: withReplyShape(row.function_description, fieldsFromSchema(row.response_schema)),
      parameters: parsed.parameters,
    });
  }
  return tools;
}
