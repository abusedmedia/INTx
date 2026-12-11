import { randomToken } from "../auth/crypto.ts";
import { isCron } from "../triggers/cron.ts";
import { hashToken, webhookUrlError } from "../triggers/triggers.ts";
import type { WorkflowTriggerSettings } from "./store.ts";

export type WorkflowTriggerInput = {
  scheduleEnabled: boolean;
  scheduleCron: string;
  scheduleInput: string;
  apiEnabled: boolean;
  webhookEnabled: boolean;
  webhookUrl: string;
  mcpEnabled: boolean;
};

type TriggerRow = {
  workflow_id: string;
  schedule_enabled: number;
  schedule_cron: string;
  schedule_input: string;
  schedule_ran_at: string;
  api_enabled: number;
  api_token_hash: string;
  api_token_prefix: string;
  webhook_enabled: number;
  webhook_url: string;
  mcp_enabled: number;
};

const COLUMNS = `workflow_id, schedule_enabled, schedule_cron, schedule_input, schedule_ran_at, api_enabled,
  api_token_hash, api_token_prefix, webhook_enabled, webhook_url, mcp_enabled`;

export function emptyWorkflowTriggers(): WorkflowTriggerSettings {
  return {
    scheduleEnabled: false,
    scheduleCron: "",
    scheduleInput: "",
    apiEnabled: false,
    apiTokenPrefix: "",
    webhookEnabled: false,
    webhookUrl: "",
    mcpEnabled: false,
  };
}

export function isWorkflowTriggerInput(value: unknown): value is WorkflowTriggerInput {
  if (!value || typeof value !== "object") return false;
  const body = value as Record<string, unknown>;
  return (
    typeof body.scheduleEnabled === "boolean" &&
    typeof body.scheduleCron === "string" &&
    typeof body.scheduleInput === "string" &&
    typeof body.apiEnabled === "boolean" &&
    typeof body.webhookEnabled === "boolean" &&
    typeof body.webhookUrl === "string" &&
    typeof body.mcpEnabled === "boolean"
  );
}

export function workflowTriggerError(input: WorkflowTriggerInput): string | null {
  if (input.scheduleCron.length > 80 || (input.scheduleEnabled && !isCron(input.scheduleCron.trim()))) {
    return "Use a five-field cron expression in UTC.";
  }
  if (input.scheduleInput.trim()) {
    try {
      const value = JSON.parse(input.scheduleInput) as unknown;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return "Send the schedule input as a JSON object.";
      }
    } catch {
      return "Send the schedule input as a JSON object.";
    }
  }
  if (input.scheduleInput.length > 100_000) return "The schedule input is too long.";
  if (input.webhookEnabled) {
    const urlError = webhookUrlError(input.webhookUrl.trim());
    if (urlError) return urlError;
  }
  if (input.webhookUrl.length > 2000) return "Keep the webhook URL within 2000 characters.";
  return null;
}

export async function readWorkflowTriggerRow(env: Env, workflowId: string): Promise<TriggerRow | null> {
  return env.DB.prepare(`SELECT ${COLUMNS} FROM workflow_triggers WHERE workflow_id = ?`)
    .bind(workflowId)
    .first<TriggerRow>();
}

export function workflowTriggerSettings(row: TriggerRow | null): WorkflowTriggerSettings {
  if (!row) return emptyWorkflowTriggers();
  return {
    scheduleEnabled: row.schedule_enabled === 1,
    scheduleCron: row.schedule_cron,
    scheduleInput: row.schedule_input,
    apiEnabled: row.api_enabled === 1,
    apiTokenPrefix: row.api_token_prefix,
    webhookEnabled: row.webhook_enabled === 1,
    webhookUrl: row.webhook_url,
    mcpEnabled: row.mcp_enabled === 1,
  };
}

export async function writeWorkflowTriggers(
  env: Env,
  workflowId: string,
  input: WorkflowTriggerInput,
): Promise<{ triggers: WorkflowTriggerSettings; apiToken?: string }> {
  const existing = await readWorkflowTriggerRow(env, workflowId);
  let hash = existing?.api_token_hash ?? "";
  let prefix = existing?.api_token_prefix ?? "";
  let apiToken: string | undefined;
  if (input.apiEnabled && !hash) {
    apiToken = randomToken(32);
    hash = await hashToken(apiToken);
    prefix = apiToken.slice(0, 8);
  }
  if (!input.apiEnabled) {
    hash = "";
    prefix = "";
  }
  await env.DB.prepare(
    `INSERT INTO workflow_triggers (
       workflow_id, schedule_enabled, schedule_cron, schedule_input, api_enabled, api_token_hash,
       api_token_prefix, webhook_enabled, webhook_url, mcp_enabled
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(workflow_id) DO UPDATE SET
       schedule_enabled = excluded.schedule_enabled,
       schedule_cron = excluded.schedule_cron,
       schedule_input = excluded.schedule_input,
       api_enabled = excluded.api_enabled,
       api_token_hash = excluded.api_token_hash,
       api_token_prefix = excluded.api_token_prefix,
       webhook_enabled = excluded.webhook_enabled,
       webhook_url = excluded.webhook_url,
       mcp_enabled = excluded.mcp_enabled`,
  )
    .bind(
      workflowId,
      input.scheduleEnabled ? 1 : 0,
      input.scheduleCron.trim(),
      input.scheduleInput.trim(),
      input.apiEnabled ? 1 : 0,
      hash,
      prefix,
      input.webhookEnabled ? 1 : 0,
      input.webhookUrl.trim(),
      input.mcpEnabled ? 1 : 0,
    )
    .run();
  const triggers = workflowTriggerSettings(await readWorkflowTriggerRow(env, workflowId));
  return { triggers, ...(apiToken ? { apiToken } : {}) };
}

export async function disableWorkflowTriggersForArchive(env: Env, workflowId: string): Promise<void> {
  const current = workflowTriggerSettings(await readWorkflowTriggerRow(env, workflowId));
  if (
    !current.scheduleEnabled &&
    !current.apiEnabled &&
    !current.webhookEnabled &&
    !current.mcpEnabled
  ) {
    return;
  }
  await writeWorkflowTriggers(env, workflowId, {
    scheduleEnabled: false,
    scheduleCron: current.scheduleCron,
    scheduleInput: current.scheduleInput,
    apiEnabled: false,
    webhookEnabled: false,
    webhookUrl: current.webhookUrl,
    mcpEnabled: false,
  });
}

export async function rotateWorkflowApiToken(
  env: Env,
  workflowId: string,
): Promise<{ apiToken: string; apiTokenPrefix: string } | { error: string }> {
  const row = await readWorkflowTriggerRow(env, workflowId);
  if (!row || row.api_enabled !== 1) return { error: "Turn on the API and save before creating a token." };
  const apiToken = randomToken(32);
  const apiTokenPrefix = apiToken.slice(0, 8);
  await env.DB.prepare("UPDATE workflow_triggers SET api_token_hash = ?, api_token_prefix = ? WHERE workflow_id = ?")
    .bind(await hashToken(apiToken), apiTokenPrefix, workflowId)
    .run();
  return { apiToken, apiTokenPrefix };
}

export async function listScheduledWorkflows(env: Env): Promise<
  { id: string; cron: string; input: string; ranAt: string }[]
> {
  const result = await env.DB.prepare(
    `SELECT t.workflow_id, t.schedule_cron, t.schedule_input, t.schedule_ran_at
     FROM workflow_triggers t
     JOIN workflows w ON w.id = t.workflow_id
     WHERE t.schedule_enabled = 1 AND w.enabled = 1`,
  ).all<{ workflow_id: string; schedule_cron: string; schedule_input: string; schedule_ran_at: string }>();
  return result.results.map((row) => ({
    id: row.workflow_id,
    cron: row.schedule_cron,
    input: row.schedule_input,
    ranAt: row.schedule_ran_at,
  }));
}

export async function claimWorkflowSchedule(env: Env, workflowId: string, minute: string): Promise<boolean> {
  const result = await env.DB.prepare(
    `UPDATE workflow_triggers
     SET schedule_ran_at = ?
     WHERE workflow_id = ? AND schedule_enabled = 1 AND schedule_ran_at != ?`,
  )
    .bind(minute, workflowId, minute)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function deliverWorkflowWebhook(
  env: Env,
  workflowId: string,
  payload: {
    jobId: string;
    trigger: string;
    input: unknown;
    output: unknown;
    status: "done" | "error";
    error: string | null;
  },
): Promise<void> {
  const row = await readWorkflowTriggerRow(env, workflowId);
  if (!row || row.webhook_enabled !== 1 || !row.webhook_url) return;
  if (webhookUrlError(row.webhook_url)) return;
  try {
    const response = await fetch(row.webhook_url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workflowId, ...payload }),
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
  } catch {
    // A failed callback does not change the job result.
  }
}
