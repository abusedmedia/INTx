import { randomToken } from "../auth/crypto.ts";
import { hashToken } from "../triggers/triggers.ts";
import {
  emptyToolTriggers,
  type ToolTriggerInput,
  type ToolTriggerSettings,
} from "./tool-triggers.ts";

type TriggerRow = {
  tool_key: string;
  schedule_enabled: number;
  schedule_cron: string;
  schedule_input: string;
  schedule_ran_at: string;
  api_enabled: number;
  api_token_hash: string;
  api_token_prefix: string;
  webhook_enabled: number;
  webhook_url: string;
  function_enabled: number;
};

const COLUMNS = `tool_key, schedule_enabled, schedule_cron, schedule_input, schedule_ran_at, api_enabled,
  api_token_hash, api_token_prefix, webhook_enabled, webhook_url, function_enabled`;

export type ScheduledTool = {
  key: string;
  cron: string;
  input: string;
  ranAt: string;
};

export async function readToolTriggerRow(env: Env, key: string): Promise<TriggerRow | null> {
  return env.DB.prepare(`SELECT ${COLUMNS} FROM tool_triggers WHERE tool_key = ?`).bind(key).first<TriggerRow>();
}

export function toolTriggerSettings(row: TriggerRow | null, mcpEnabled: boolean): ToolTriggerSettings {
  if (!row) return { ...emptyToolTriggers(), mcpEnabled };
  return {
    scheduleEnabled: row.schedule_enabled === 1,
    scheduleCron: row.schedule_cron,
    scheduleInput: row.schedule_input,
    apiEnabled: row.api_enabled === 1,
    apiTokenPrefix: row.api_token_prefix,
    webhookEnabled: row.webhook_enabled === 1,
    webhookUrl: row.webhook_url,
    functionEnabled: row.function_enabled === 1,
    mcpEnabled,
  };
}

export async function writeToolTriggers(
  env: Env,
  key: string,
  input: ToolTriggerInput,
): Promise<{ triggers: ToolTriggerSettings; apiToken?: string }> {
  const existing = await readToolTriggerRow(env, key);
  let hash = existing?.api_token_hash ?? "";
  let prefix = existing?.api_token_prefix ?? "";
  let apiToken: string | undefined;
  if (input.apiEnabled && !hash) {
    apiToken = randomToken(32);
    hash = await hashToken(apiToken);
    prefix = apiToken.slice(0, 8);
  }
  await env.DB.prepare(
    `INSERT INTO tool_triggers (
       tool_key, schedule_enabled, schedule_cron, schedule_input, api_enabled, api_token_hash,
       api_token_prefix, webhook_enabled, webhook_url, function_enabled
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tool_key) DO UPDATE SET
       schedule_enabled = excluded.schedule_enabled,
       schedule_cron = excluded.schedule_cron,
       schedule_input = excluded.schedule_input,
       api_enabled = excluded.api_enabled,
       api_token_hash = excluded.api_token_hash,
       api_token_prefix = excluded.api_token_prefix,
       webhook_enabled = excluded.webhook_enabled,
       webhook_url = excluded.webhook_url,
       function_enabled = excluded.function_enabled`,
  )
    .bind(
      key,
      input.scheduleEnabled ? 1 : 0,
      input.scheduleCron,
      input.scheduleInput,
      input.apiEnabled ? 1 : 0,
      hash,
      prefix,
      input.webhookEnabled ? 1 : 0,
      input.webhookUrl,
      input.functionEnabled ? 1 : 0,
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

export async function rotateToolApiToken(
  env: Env,
  key: string,
): Promise<{ apiToken: string; apiTokenPrefix: string }> {
  const apiToken = randomToken(32);
  const tokenHash = await hashToken(apiToken);
  const apiTokenPrefix = apiToken.slice(0, 8);
  await env.DB.prepare("UPDATE tool_triggers SET api_token_hash = ?, api_token_prefix = ? WHERE tool_key = ?")
    .bind(tokenHash, apiTokenPrefix, key)
    .run();
  return { apiToken, apiTokenPrefix };
}

export async function listFunctionToolKeys(env: Env): Promise<Set<string>> {
  const result = await env.DB.prepare(
    "SELECT tool_key FROM tool_triggers WHERE function_enabled = 1",
  ).all<{ tool_key: string }>();
  return new Set(result.results.map((row) => row.tool_key));
}

export async function listScheduledTools(env: Env): Promise<ScheduledTool[]> {
  const result = await env.DB.prepare(
    `SELECT tool_key, schedule_cron, schedule_input, schedule_ran_at
     FROM tool_triggers WHERE schedule_enabled = 1`,
  ).all<{
    tool_key: string;
    schedule_cron: string;
    schedule_input: string;
    schedule_ran_at: string;
  }>();
  return result.results.map((row) => ({
    key: row.tool_key,
    cron: row.schedule_cron,
    input: row.schedule_input,
    ranAt: row.schedule_ran_at,
  }));
}

export async function claimScheduleMinute(env: Env, key: string, minute: string): Promise<boolean> {
  const result = await env.DB.prepare(
    `UPDATE tool_triggers
     SET schedule_ran_at = ?
     WHERE tool_key = ? AND schedule_enabled = 1 AND schedule_ran_at != ?`,
  )
    .bind(minute, key, minute)
    .run();
  return (result.meta.changes ?? 0) > 0;
}
