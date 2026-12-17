import {
  chargeFromPricing,
  emptyPricing,
  formatUsd,
  monthPeriodKey,
  monthStartIso,
  pricingIsComplete,
  toolCallCost,
  toolChargeIsFreePass,
  type ResourcePricing,
} from "../../cost.ts";
import { findAllowedModel } from "../../llm-providers.ts";
import type { LlmUsage } from "../../llm-usage.ts";
import { readLlmPublic } from "../llm/llm-config.ts";
import { isAdminEmail } from "../auth/admins.ts";

export type CostConsumerKind = "agent" | "app" | "workflow" | "tool" | "build";
export type CostResourceKind = "model" | "tool";
export type CostCategory = "agent" | "app" | "workflow";

export type SpendContext = {
  consumerKind: CostConsumerKind;
  consumerId: string;
  personId: string;
  trigger: string;
  parentRunId?: string;
  parentJobId?: string;
  parentToolRunId?: string;
};

export class CostLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CostLimitError";
  }
}

type BudgetRow = {
  id: string;
  scope_kind: string;
  scope_id: string;
  limit_usd: number;
  enforce: string;
  warn_pct: number | null;
};

const CATEGORY_LABEL: Record<CostCategory, string> = {
  agent: "Agents",
  app: "Apps",
  workflow: "Workflows",
};

export function modelResourceId(provider: string, model: string): string {
  return `${provider}:${model}`;
}

export async function readToolPricing(env: Env, toolKey: string): Promise<ResourcePricing> {
  const row = await env.DB.prepare(
    `SELECT input_per_million_usd, output_per_million_usd, tokens_per_call
     FROM tool_instances WHERE key = ?`,
  )
    .bind(toolKey)
    .first<{ input_per_million_usd: number | null; output_per_million_usd: number | null; tokens_per_call: number | null }>();
  const crafted = row
    ? null
    : await env.DB.prepare(
        `SELECT input_per_million_usd, output_per_million_usd, tokens_per_call
         FROM crafted_tools WHERE key = ?`,
      )
        .bind(toolKey)
        .first<{ input_per_million_usd: number | null; output_per_million_usd: number | null; tokens_per_call: number | null }>();
  const source = row ?? crafted;
  if (!source) return emptyPricing();
  return {
    inputPerMillion: finiteOrNull(source.input_per_million_usd),
    outputPerMillion: finiteOrNull(source.output_per_million_usd),
    tokensPerCall: nonNegInt(source.tokens_per_call),
  };
}

export async function writeToolPricing(env: Env, toolKey: string, pricing: ResourcePricing): Promise<boolean> {
  const now = new Date().toISOString();
  const instance = await env.DB.prepare(
    `UPDATE tool_instances
     SET input_per_million_usd = ?, output_per_million_usd = ?, tokens_per_call = ?, updated_at = ?
     WHERE key = ?`,
  )
    .bind(pricing.inputPerMillion, pricing.outputPerMillion, pricing.tokensPerCall, now, toolKey)
    .run();
  if ((instance.meta.changes ?? 0) > 0) return true;
  const crafted = await env.DB.prepare(
    `UPDATE crafted_tools
     SET input_per_million_usd = ?, output_per_million_usd = ?, tokens_per_call = ?, updated_at = ?
     WHERE key = ?`,
  )
    .bind(pricing.inputPerMillion, pricing.outputPerMillion, pricing.tokensPerCall, now, toolKey)
    .run();
  return (crafted.meta.changes ?? 0) > 0;
}

export async function modelPricing(env: Env, provider: string, model: string): Promise<ResourcePricing> {
  const config = await readLlmPublic(env);
  const allowed = findAllowedModel(config.allowed, provider, model, config.custom);
  return {
    inputPerMillion: allowed?.inputPerMillion ?? null,
    outputPerMillion: allowed?.outputPerMillion ?? null,
    tokensPerCall: allowed?.tokensPerCall ?? 0,
  };
}

/** Refuse before a model completion when a blocking cap applies. */
export async function assertModelSpend(
  env: Env,
  input: SpendContext & { provider: string; model: string },
): Promise<void> {
  const pricing = await modelPricing(env, input.provider, input.model);
  const resourceId = modelResourceId(input.provider, input.model);
  const estimate = chargeFromPricing(undefined, pricing).costUsd ?? 0;
  await assertSpend(env, {
    context: input,
    resourceKind: "model",
    resourceId,
    estimateUsd: estimate,
    unpriced: !pricingIsComplete(pricing),
  });
}

/** Refuse before a tool call when a blocking cap applies. */
export async function assertToolSpend(env: Env, context: SpendContext, toolKey: string): Promise<ResourcePricing> {
  const pricing = await readToolPricing(env, toolKey);
  const cost = toolCallCost(pricing);
  await assertSpend(env, {
    context,
    resourceKind: "tool",
    resourceId: toolKey,
    estimateUsd: cost ?? 0,
    unpriced: !pricingIsComplete(pricing) || toolChargeIsFreePass(pricing),
  });
  return pricing;
}

export async function recordModelSpend(
  env: Env,
  input: SpendContext & { provider: string; model: string; measured?: LlmUsage },
): Promise<void> {
  const pricing = await modelPricing(env, input.provider, input.model);
  const charge = chargeFromPricing(input.measured, pricing);
  if (charge.costUsd === null) return;
  await insertCostEvent(env, {
    amountUsd: charge.costUsd,
    resourceKind: "model",
    resourceId: modelResourceId(input.provider, input.model),
    promptTokens: charge.usage.promptTokens,
    completionTokens: charge.usage.completionTokens,
    totalTokens: charge.usage.totalTokens,
    measuredPromptTokens: charge.measuredPromptTokens,
    measuredCompletionTokens: charge.measuredCompletionTokens,
    context: input,
  });
  await notifyBudgets(env, "model", modelResourceId(input.provider, input.model)).catch(() => undefined);
}

export async function recordToolSpend(
  env: Env,
  context: SpendContext,
  toolKey: string,
  pricing: ResourcePricing,
): Promise<{ costUsd: number | null; promptTokens: number; completionTokens: number }> {
  const charge = chargeFromPricing(undefined, pricing);
  if (charge.costUsd !== null) {
    await insertCostEvent(env, {
      amountUsd: charge.costUsd,
      resourceKind: "tool",
      resourceId: toolKey,
      promptTokens: charge.usage.promptTokens,
      completionTokens: charge.usage.completionTokens,
      totalTokens: charge.usage.totalTokens,
      measuredPromptTokens: null,
      measuredCompletionTokens: null,
      context,
      idempotencyKey: context.parentToolRunId ?? "",
    });
    await notifyBudgets(env, "tool", toolKey).catch(() => undefined);
  }
  return {
    costUsd: charge.costUsd,
    promptTokens: charge.usage.promptTokens,
    completionTokens: charge.usage.completionTokens,
  };
}

async function assertSpend(
  env: Env,
  input: {
    context: SpendContext;
    resourceKind: CostResourceKind;
    resourceId: string;
    estimateUsd: number;
    unpriced: boolean;
  },
): Promise<void> {
  const since = monthStartIso();
  const category = categoryOf(input.context.consumerKind);
  const personId = input.context.personId.trim();
  if (category && personId) {
    const limit = await categoryLimit(env, personId, category);
    if (limit !== null) {
      if (input.unpriced) {
        throw new CostLimitError(
          `${CATEGORY_LABEL[category]} has a monthly limit, and this call is not priced. Set input and output rates, and tokens per call for a tool, before it can run.`,
        );
      }
      const spent = await sumCategory(env, personId, category, since);
      if (spent + input.estimateUsd >= limit) {
        throw new CostLimitError(
          `${CATEGORY_LABEL[category]} spending this month is ${formatUsd(spent)} of ${formatUsd(limit)}.`,
        );
      }
    }
  }

  const budgets = await budgetsFor(env, input.resourceKind, input.resourceId);
  for (const budget of budgets) {
    if (budget.enforce !== "block") continue;
    if (input.unpriced) {
      throw new CostLimitError(
        "An organization limit applies, and this call is not priced. Set input and output rates, and tokens per call for a tool, before it can run.",
      );
    }
    const spent = await sumResource(env, input.resourceKind, input.resourceId, since, budget.scope_kind === "deployment");
    if (spent + input.estimateUsd >= budget.limit_usd) {
      const name = budget.scope_kind === "deployment" ? "This deployment" : "This resource";
      throw new CostLimitError(
        `${name} spending this month is ${formatUsd(spent)} of ${formatUsd(budget.limit_usd)}.`,
      );
    }
  }
}

function categoryOf(kind: CostConsumerKind): CostCategory | null {
  if (kind === "agent" || kind === "app" || kind === "workflow") return kind;
  return null;
}

async function categoryLimit(env: Env, personId: string, category: CostCategory): Promise<number | null> {
  const result = await env.DB.prepare(
    `SELECT l.limit_usd AS limit_usd
     FROM group_members m
     JOIN group_cost_limits l ON l.group_id = m.group_id
     WHERE m.user_id = ? AND l.category = ? AND l.period = 'month'`,
  )
    .bind(personId, category)
    .all<{ limit_usd: number }>();
  let min: number | null = null;
  for (const row of result.results) {
    if (!Number.isFinite(row.limit_usd)) continue;
    min = min === null ? row.limit_usd : Math.min(min, row.limit_usd);
  }
  return min;
}

async function budgetsFor(env: Env, resourceKind: CostResourceKind, resourceId: string): Promise<BudgetRow[]> {
  const result = await env.DB.prepare(
    `SELECT id, scope_kind, scope_id, limit_usd, enforce, warn_pct
     FROM cost_budgets
     WHERE period = 'month'
       AND (
         (scope_kind = ? AND scope_id = ?)
         OR scope_kind = 'deployment'
       )`,
  )
    .bind(resourceKind, resourceId)
    .all<BudgetRow>();
  return result.results;
}

async function sumCategory(env: Env, personId: string, category: CostCategory, since: string): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(amount_usd), 0) AS total
     FROM cost_events
     WHERE person_id = ? AND consumer_kind = ? AND created_at >= ?`,
  )
    .bind(personId, category, since)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

async function sumResource(
  env: Env,
  resourceKind: string,
  resourceId: string,
  since: string,
  deployment: boolean,
): Promise<number> {
  if (deployment) {
    const row = await env.DB.prepare(
      `SELECT COALESCE(SUM(amount_usd), 0) AS total FROM cost_events WHERE created_at >= ?`,
    )
      .bind(since)
      .first<{ total: number }>();
    return row?.total ?? 0;
  }
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(amount_usd), 0) AS total
     FROM cost_events
     WHERE resource_kind = ? AND resource_id = ? AND created_at >= ?`,
  )
    .bind(resourceKind, resourceId, since)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

async function insertCostEvent(
  env: Env,
  event: {
    amountUsd: number;
    resourceKind: CostResourceKind;
    resourceId: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    measuredPromptTokens: number | null;
    measuredCompletionTokens: number | null;
    context: SpendContext;
    idempotencyKey?: string;
  },
): Promise<void> {
  const key = (event.idempotencyKey ?? "").trim();
  if (key) {
    const existing = await env.DB.prepare("SELECT id FROM cost_events WHERE idempotency_key = ?")
      .bind(key)
      .first<{ id: string }>();
    if (existing) return;
  }
  await env.DB.prepare(
    `INSERT INTO cost_events (
       id, created_at, amount_usd, resource_kind, resource_id,
       prompt_tokens, completion_tokens, total_tokens,
       measured_prompt_tokens, measured_completion_tokens,
       consumer_kind, consumer_id, person_id, trigger,
       parent_run_id, parent_job_id, parent_tool_run_id, idempotency_key
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      new Date().toISOString(),
      event.amountUsd,
      event.resourceKind,
      event.resourceId,
      event.promptTokens,
      event.completionTokens,
      event.totalTokens,
      event.measuredPromptTokens,
      event.measuredCompletionTokens,
      event.context.consumerKind,
      event.context.consumerId,
      event.context.personId,
      event.context.trigger,
      event.context.parentRunId ?? null,
      event.context.parentJobId ?? null,
      event.context.parentToolRunId ?? null,
      key,
    )
    .run();
}

export async function rollupRunCost(env: Env, runId: string): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN resource_kind = 'model' THEN amount_usd END), 0) AS model_cost,
       COALESCE(SUM(CASE WHEN resource_kind = 'tool' THEN amount_usd END), 0) AS tool_cost,
       COALESCE(SUM(amount_usd), 0) AS total_cost,
       COUNT(*) AS n
     FROM cost_events WHERE parent_run_id = ?`,
  )
    .bind(runId)
    .first<{ model_cost: number; tool_cost: number; total_cost: number; n: number }>();
  if (!row || row.n < 1) return;
  await env.DB.prepare(
    `UPDATE runs
     SET model_cost_usd = ?, tool_cost_usd = ?, total_cost_usd = ?, cost_usd = ?
     WHERE id = ?`,
  )
    .bind(row.model_cost, row.tool_cost, row.total_cost, row.total_cost, runId)
    .run();
}

export async function rollupJobCost(env: Env, jobId: string): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(amount_usd), 0) AS total, COUNT(*) AS n
     FROM cost_events WHERE parent_job_id = ?`,
  )
    .bind(jobId)
    .first<{ total: number; n: number }>();
  if (!row || row.n < 1) return;
  await env.DB.prepare("UPDATE workflow_jobs SET cost_usd = ? WHERE id = ?").bind(row.total, jobId).run();
}

export type GroupCostLimits = { agent: number | null; app: number | null; workflow: number | null };

export async function readGroupCostLimits(env: Env, groupId: string): Promise<GroupCostLimits> {
  const result = await env.DB.prepare(
    `SELECT category, limit_usd FROM group_cost_limits WHERE group_id = ? AND period = 'month'`,
  )
    .bind(groupId)
    .all<{ category: string; limit_usd: number }>();
  const limits: GroupCostLimits = { agent: null, app: null, workflow: null };
  for (const row of result.results) {
    if (row.category === "agent" || row.category === "app" || row.category === "workflow") {
      limits[row.category] = row.limit_usd;
    }
  }
  return limits;
}

export async function writeGroupCostLimits(env: Env, groupId: string, raw: unknown): Promise<{ error: string } | GroupCostLimits> {
  if (!raw || typeof raw !== "object") return { error: "Send monthly limits for agents, apps, and workflows." };
  const record = raw as Record<string, unknown>;
  const agent = parseOptionalUsd(record.agent);
  const app = parseOptionalUsd(record.app);
  const workflow = parseOptionalUsd(record.workflow);
  if (agent === false || app === false || workflow === false) {
    return { error: "A monthly limit is a non-negative USD amount, or empty." };
  }
  const next: GroupCostLimits = { agent, app, workflow };
  const statements = [
    env.DB.prepare("DELETE FROM group_cost_limits WHERE group_id = ? AND period = 'month'").bind(groupId),
  ];
  for (const category of ["agent", "app", "workflow"] as const) {
    const limit = next[category];
    if (limit === null) continue;
    statements.push(
      env.DB.prepare(
        `INSERT INTO group_cost_limits (group_id, category, period, limit_usd) VALUES (?, ?, 'month', ?)`,
      ).bind(groupId, category, limit),
    );
  }
  await env.DB.batch(statements);
  return next;
}

function parseOptionalUsd(value: unknown): number | null | false {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
  if (!Number.isFinite(number) || number < 0 || number > 1_000_000_000) return false;
  return number;
}

export type CostBudgetInput = {
  scopeKind: "model" | "tool" | "deployment";
  scopeId: string;
  limitUsd: number | null;
  enforce: "block" | "notify_only";
  warnPct: number | null;
};

export async function listCostBudgets(env: Env): Promise<CostBudgetInput[]> {
  const result = await env.DB.prepare(
    `SELECT scope_kind, scope_id, limit_usd, enforce, warn_pct
     FROM cost_budgets WHERE period = 'month' ORDER BY scope_kind, scope_id`,
  ).all<{ scope_kind: string; scope_id: string; limit_usd: number; enforce: string; warn_pct: number | null }>();
  return result.results.flatMap((row) => {
    if (row.scope_kind !== "model" && row.scope_kind !== "tool" && row.scope_kind !== "deployment") return [];
    return [
      {
        scopeKind: row.scope_kind,
        scopeId: row.scope_id,
        limitUsd: row.limit_usd,
        enforce: row.enforce === "notify_only" ? "notify_only" : "block",
        warnPct: row.warn_pct,
      },
    ];
  });
}

export async function replaceCostBudgets(env: Env, raw: unknown): Promise<{ error: string } | { ok: true }> {
  if (!Array.isArray(raw)) return { error: "Send the organization limits." };
  const rows: CostBudgetInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return { error: "Each limit needs a resource." };
    const record = item as Record<string, unknown>;
    const scopeKind = record.scopeKind;
    if (scopeKind !== "model" && scopeKind !== "tool" && scopeKind !== "deployment") {
      return { error: "A limit applies to a model, a tool, or the deployment." };
    }
    const scopeId = typeof record.scopeId === "string" ? record.scopeId.trim() : "";
    if (scopeKind !== "deployment" && !scopeId) return { error: "Name the model or tool." };
    const limit = parseOptionalUsd(record.limitUsd);
    if (limit === false) return { error: "A monthly limit is a non-negative USD amount, or empty." };
    if (limit === null) continue;
    const enforce = record.enforce === "notify_only" ? "notify_only" : "block";
    let warnPct: number | null = null;
    if (record.warnPct !== null && record.warnPct !== undefined && record.warnPct !== "") {
      const pct = typeof record.warnPct === "number" ? record.warnPct : Number(record.warnPct);
      if (!Number.isInteger(pct) || pct < 1 || pct > 100) return { error: "Warn at a whole percent from 1 to 100." };
      warnPct = pct;
    }
    rows.push({ scopeKind, scopeId: scopeKind === "deployment" ? "" : scopeId, limitUsd: limit, enforce, warnPct });
  }
  const statements = [env.DB.prepare("DELETE FROM cost_budgets WHERE period = 'month'")];
  for (const row of rows) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO cost_budgets (id, scope_kind, scope_id, period, limit_usd, enforce, warn_pct)
         VALUES (?, ?, ?, 'month', ?, ?, ?)`,
      ).bind(crypto.randomUUID(), row.scopeKind, row.scopeId, row.limitUsd, row.enforce, row.warnPct),
    );
  }
  await env.DB.batch(statements);
  return { ok: true };
}

const ALERTS_KEY = "cost_alert_emails";

export async function readAlertEmails(env: Env): Promise<string[]> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(ALERTS_KEY)
    .first<{ value: string }>();
  if (!row) return [];
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.includes("@"));
  } catch {
    return [];
  }
}

export async function writeAlertEmails(env: Env, raw: unknown): Promise<{ error: string } | { emails: string[] }> {
  if (!Array.isArray(raw)) return { error: "Send the alert addresses." };
  const emails: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return { error: "Each alert address is an email." };
    const email = item.trim().toLowerCase();
    if (!email) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Each alert address is an email." };
    if (!emails.includes(email)) emails.push(email);
  }
  if (emails.length > 20) return { error: "Add at most 20 alert addresses." };
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(ALERTS_KEY, JSON.stringify(emails), now)
    .run();
  return { emails };
}

async function notifyBudgets(env: Env, resourceKind: CostResourceKind, resourceId: string): Promise<void> {
  const budgets = await budgetsFor(env, resourceKind, resourceId);
  if (budgets.length === 0) return;
  const since = monthStartIso();
  const period = monthPeriodKey();
  for (const budget of budgets) {
    const deployment = budget.scope_kind === "deployment";
    const spent = await sumResource(env, resourceKind, resourceId, since, deployment);
    const warn = budget.warn_pct !== null && spent >= (budget.limit_usd * budget.warn_pct) / 100;
    const hit = spent >= budget.limit_usd;
    if (warn) await fireAlert(env, budget, period, "warn", spent);
    if (hit) await fireAlert(env, budget, period, "limit", spent);
  }
}

async function fireAlert(
  env: Env,
  budget: BudgetRow,
  period: string,
  kind: "warn" | "limit",
  spent: number,
): Promise<void> {
  const claimed = await env.DB.prepare(
    `INSERT INTO cost_budget_alerts (budget_id, period_key, kind, fired_at) VALUES (?, ?, ?, ?)`,
  )
    .bind(budget.id, period, kind, new Date().toISOString())
    .run()
    .then(() => true)
    .catch(() => false);
  if (!claimed) return;
  const recipients = await alertRecipients(env);
  if (recipients.length === 0 || typeof env.EMAIL?.send !== "function" || !env.EMAIL_FROM?.trim()) return;
  const subject =
    kind === "warn"
      ? `INTx spending is at ${budget.warn_pct}% of a monthly limit`
      : "INTx spending reached a monthly limit";
  const text = [
    subject + ".",
    "",
    `Scope: ${budget.scope_kind}${budget.scope_id ? ` ${budget.scope_id}` : ""}`,
    `Spent this month: ${formatUsd(spent)}`,
    `Limit: ${formatUsd(budget.limit_usd)}`,
    budget.enforce === "block" ? "Further calls that would pass this limit are refused." : "This limit notifies only.",
  ].join("\n");
  for (const to of recipients) {
    try {
      await env.EMAIL.send({ to, from: env.EMAIL_FROM.trim(), subject, text });
    } catch {
      // One address failing does not stop the others.
    }
  }
}

async function alertRecipients(env: Env): Promise<string[]> {
  const saved = await readAlertEmails(env);
  if (saved.length > 0) return saved;
  return (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.includes("@") && isAdminEmail(env.ADMIN_EMAILS, item));
}

export async function costAlertsOpen(env: Env): Promise<{ scopeKind: string; scopeId: string; level: "warn" | "limit" }[]> {
  const period = monthPeriodKey();
  const result = await env.DB.prepare(
    `SELECT b.scope_kind AS scope_kind, b.scope_id AS scope_id, a.kind AS kind
     FROM cost_budget_alerts a
     JOIN cost_budgets b ON b.id = a.budget_id
     WHERE a.period_key = ?`,
  )
    .bind(period)
    .all<{ scope_kind: string; scope_id: string; kind: string }>();
  return result.results.map((row) => ({
    scopeKind: row.scope_kind,
    scopeId: row.scope_id,
    level: row.kind === "limit" ? "limit" : "warn",
  }));
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegInt(value: number | null | undefined): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}
