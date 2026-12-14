import { randomToken } from "../auth/crypto";
import {
  emptyTriggerSettings,
  hashToken,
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
  /** When set, this tool runs that database call on the callee with no model turn. */
  dbCallName?: string;
  /** When set, this tool runs that file call on the callee with no model turn. */
  fileCallName?: string;
  /** When set, this tool starts that workflow and returns job JSON. */
  workflowId?: string;
};

type TriggerRow = {
  schedule_enabled: number;
  schedule_cron: string;
  schedule_input: string;
  api_enabled: number;
  api_token_hash: string;
  api_token_prefix: string;
  api_response_schema: string;
  webhook_enabled: number;
  webhook_url: string;
  mcp_enabled: number;
};

const COLUMNS = `schedule_enabled, schedule_cron, schedule_input, api_enabled, api_token_hash,
  api_token_prefix, api_response_schema, webhook_enabled, webhook_url, mcp_enabled`;

function mapSettings(row: TriggerRow | null): TriggerSettings {
  if (!row) return emptyTriggerSettings();
  return {
    scheduleEnabled: row.schedule_enabled === 1,
    scheduleCron: row.schedule_cron,
    scheduleInput: row.schedule_input,
    apiEnabled: row.api_enabled === 1,
    apiResponseSchema: row.api_response_schema ?? "",
    apiTokenPrefix: row.api_token_prefix,
    webhookEnabled: row.webhook_enabled === 1,
    webhookUrl: row.webhook_url,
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
       api_token_prefix, api_response_schema, webhook_enabled, webhook_url, function_enabled, function_name,
       function_description, function_parameters, mcp_enabled
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', '', '', ?)
     ON CONFLICT(agent_id) DO UPDATE SET
       schedule_enabled = excluded.schedule_enabled,
       schedule_cron = excluded.schedule_cron,
       schedule_input = excluded.schedule_input,
       api_enabled = excluded.api_enabled,
       api_token_hash = excluded.api_token_hash,
       api_token_prefix = excluded.api_token_prefix,
       api_response_schema = excluded.api_response_schema,
       webhook_enabled = excluded.webhook_enabled,
       webhook_url = excluded.webhook_url,
       function_enabled = 0,
       function_name = '',
       function_description = '',
       function_parameters = '',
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
      input.apiResponseSchema,
      input.webhookEnabled ? 1 : 0,
      input.webhookUrl,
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
