import type { Hono } from "hono";
import { normalizePerMillion } from "../../llm-usage.ts";
import { normalizeTokensPerCall } from "../../cost.ts";
import { userIsAdmin, type AppEnv } from "../auth/auth";
import { listGroups, listGroupsForUser } from "../access/groups-db.ts";
import { listUsers, readUser } from "../access/users-db.ts";
import { listAgentsForUser } from "../agents/agents-db.ts";
import { listBridgeApps } from "../apps/apps-db.ts";
import { listedModelOptions } from "../../llm-providers.ts";
import { readLlmPublic } from "../llm/llm-config.ts";
import { listAdminTools } from "../tools/tools.ts";
import { listWorkflowsForOwner } from "../workflows/store.ts";
import {
  costAlertsOpen,
  listCostBudgets,
  readAlertEmails,
  readToolPricing,
  replaceCostBudgets,
  writeAlertEmails,
  writeToolPricing,
} from "./spend.ts";

export function mountCostRoutes(app: Hono<AppEnv>): void {
  app.get("/api/admin/cost", async (c) => {
    const [budgets, emails, llm, tools, alerts] = await Promise.all([
      listCostBudgets(c.env),
      readAlertEmails(c.env),
      readLlmPublic(c.env),
      listAdminTools(c.env),
      costAlertsOpen(c.env),
    ]);
    const models = listedModelOptions(llm.allowed);
    return c.json({
      budgets,
      emails,
      alerts,
      models,
      tools: tools.filter((tool) => !tool.private).map((tool) => ({ key: tool.key, name: tool.name })),
    });
  });

  app.put("/api/admin/cost", async (c) => {
    const body = await c.req.json<{ budgets?: unknown; emails?: unknown }>().catch(() => null);
    if (!body) return c.json({ error: "Send the cost settings." }, 400);
    if (body.budgets !== undefined) {
      const saved = await replaceCostBudgets(c.env, body.budgets);
      if ("error" in saved) return c.json({ error: saved.error }, 400);
    }
    if (body.emails !== undefined) {
      const saved = await writeAlertEmails(c.env, body.emails);
      if ("error" in saved) return c.json({ error: saved.error }, 400);
    }
    return c.json({
      budgets: await listCostBudgets(c.env),
      emails: await readAlertEmails(c.env),
    });
  });

  app.get("/api/admin/tools/:key/pricing", async (c) => {
    return c.json({ pricing: await readToolPricing(c.env, c.req.param("key")) });
  });

  app.put("/api/admin/tools/:key/pricing", async (c) => {
    const body = await c.req.json<{ inputPerMillion?: unknown; outputPerMillion?: unknown; tokensPerCall?: unknown }>().catch(() => null);
    if (!body) return c.json({ error: "Send the tool pricing." }, 400);
    const input = normalizePerMillion(body.inputPerMillion);
    if (!input.ok) return c.json({ error: input.error }, 400);
    const output = normalizePerMillion(body.outputPerMillion);
    if (!output.ok) return c.json({ error: output.error }, 400);
    const tokens = normalizeTokensPerCall(body.tokensPerCall);
    if (!tokens.ok) return c.json({ error: tokens.error }, 400);
    const pricing = { inputPerMillion: input.value, outputPerMillion: output.value, tokensPerCall: tokens.value };
    const saved = await writeToolPricing(c.env, c.req.param("key"), pricing);
    if (!saved) return c.json({ error: "That tool is not on this deployment." }, 404);
    return c.json({ pricing });
  });

  app.get("/api/activities/cost/filters", async (c) => {
    const user = c.get("user");
    const admin = userIsAdmin(c.env, user.email);
    return c.json(await listCostFilterOptions(c.env, user.id, admin));
  });

  app.get("/api/activities/cost/summary", async (c) => {
    const user = c.get("user");
    const admin = userIsAdmin(c.env, user.email);
    const filter = readCostFilter(c.req.query(), admin ? "" : user.id);
    if ("error" in filter) return c.json({ error: filter.error }, 400);
    const summary = await summarizeCost(c.env, filter);
    const alerts = admin ? await costAlertsOpen(c.env) : [];
    return c.json({ summary, alerts });
  });

  app.get("/api/activities/cost/events", async (c) => {
    const user = c.get("user");
    const admin = userIsAdmin(c.env, user.email);
    const filter = readCostFilter(c.req.query(), admin ? "" : user.id);
    if ("error" in filter) return c.json({ error: filter.error }, 400);
    return c.json({ events: await listCostEvents(c.env, filter) });
  });
}

async function listCostFilterOptions(env: Env, userId: string, admin: boolean) {
  const [groups, users, llm, tools, agents, apps, workflows] = await Promise.all([
    admin ? listGroups(env) : listGroupsForUser(env, userId),
    admin ? listUsers(env) : readUser(env, userId),
    readLlmPublic(env),
    listAdminTools(env),
    admin
      ? env.DB.prepare("SELECT id, name FROM agents ORDER BY created_at").all<{ id: string; name: string }>()
      : listAgentsForUser(env, userId).then((rows) => ({ results: rows.map((row) => ({ id: row.id, name: row.name })) })),
    admin
      ? env.DB.prepare("SELECT id, name FROM apps ORDER BY created_at").all<{ id: string; name: string }>()
      : listBridgeApps(env, userId).then((rows) => ({ results: rows.map((row) => ({ id: row.id, name: row.name })) })),
    admin
      ? env.DB.prepare("SELECT id, name FROM workflows ORDER BY created_at").all<{ id: string; name: string }>()
      : listWorkflowsForOwner(env, userId).then((rows) => ({ results: rows.map((row) => ({ id: row.id, name: row.name })) })),
  ]);
  const models = listedModelOptions(llm.allowed);
  return {
    lockedUserId: admin ? "" : userId,
    groups: groups.map((group) => ({ id: group.id, name: group.name })),
    users: (Array.isArray(users) ? users : users ? [users] : []).map((person) => ({
      id: person.id,
      label: person.name?.trim() ? `${person.name} (${person.email})` : person.email,
    })),
    tools: tools.filter((tool) => !tool.private).map((tool) => ({ key: tool.key, name: tool.name })),
    models,
    agents: agents.results,
    apps: apps.results,
    workflows: workflows.results,
  };
}

type CostFilter = {
  from: string;
  to: string;
  personId: string;
  groupId: string;
  tool: string;
  model: string;
  agent: string;
  app: string;
  workflow: string;
};

function readCostFilter(query: Record<string, string>, lockedPerson: string): CostFilter | { error: string } {
  const from = query.from?.trim() ?? "";
  const to = query.to?.trim() ?? "";
  if (from && Number.isNaN(Date.parse(from))) return { error: "From is an ISO time." };
  if (to && Number.isNaN(Date.parse(to))) return { error: "To is an ISO time." };
  return {
    from: from ? new Date(from).toISOString() : "",
    to: to ? new Date(to).toISOString() : "",
    personId: lockedPerson || (query.userId?.trim() ?? ""),
    groupId: query.groupId?.trim() ?? "",
    tool: query.tool?.trim() ?? "",
    model: query.model?.trim() ?? "",
    agent: query.agent?.trim() ?? "",
    app: query.app?.trim() ?? "",
    workflow: query.workflow?.trim() ?? "",
  };
}

function where(filter: CostFilter): { sql: string; binds: unknown[] } {
  const parts = ["1 = 1"];
  const binds: unknown[] = [];
  if (filter.from) {
    parts.push("e.created_at >= ?");
    binds.push(filter.from);
  }
  if (filter.to) {
    parts.push("e.created_at <= ?");
    binds.push(filter.to);
  }
  if (filter.personId) {
    parts.push("e.person_id = ?");
    binds.push(filter.personId);
  }
  if (filter.groupId) {
    parts.push("e.person_id IN (SELECT user_id FROM group_members WHERE group_id = ?)");
    binds.push(filter.groupId);
  }
  if (filter.tool) {
    parts.push("e.resource_kind = 'tool' AND e.resource_id = ?");
    binds.push(filter.tool);
  }
  if (filter.model) {
    parts.push("e.resource_kind = 'model' AND e.resource_id = ?");
    binds.push(filter.model);
  }
  if (filter.agent) {
    parts.push("e.consumer_kind = 'agent' AND e.consumer_id = ?");
    binds.push(filter.agent);
  }
  if (filter.app) {
    parts.push("e.consumer_kind = 'app' AND e.consumer_id = ?");
    binds.push(filter.app);
  }
  if (filter.workflow) {
    parts.push("e.consumer_kind = 'workflow' AND e.consumer_id = ?");
    binds.push(filter.workflow);
  }
  return { sql: parts.join(" AND "), binds };
}

const EMPTY_COST_FILTER: CostFilter = {
  from: "",
  to: "",
  personId: "",
  groupId: "",
  tool: "",
  model: "",
  agent: "",
  app: "",
  workflow: "",
};

export async function readCostOverview(env: Env) {
  const [budgets, alerts, summary] = await Promise.all([
    listCostBudgets(env),
    costAlertsOpen(env),
    summarizeCost(env, EMPTY_COST_FILTER),
  ]);
  return { budgets, alerts, summary };
}

async function summarizeCost(env: Env, filter: CostFilter) {
  const clause = where(filter);
  const total = await env.DB.prepare(
    `SELECT COALESCE(SUM(amount_usd), 0) AS usd,
            COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
            COALESCE(SUM(completion_tokens), 0) AS completion_tokens
     FROM cost_events e WHERE ${clause.sql}`,
  )
    .bind(...clause.binds)
    .first<{ usd: number; prompt_tokens: number; completion_tokens: number }>();
  const byKind = await env.DB.prepare(
    `SELECT consumer_kind AS kind, COALESCE(SUM(amount_usd), 0) AS usd
     FROM cost_events e WHERE ${clause.sql}
     GROUP BY consumer_kind`,
  )
    .bind(...clause.binds)
    .all<{ kind: string; usd: number }>();
  const byResource = await env.DB.prepare(
    `SELECT resource_kind AS kind, resource_id AS id, COALESCE(SUM(amount_usd), 0) AS usd
     FROM cost_events e WHERE ${clause.sql}
     GROUP BY resource_kind, resource_id
     ORDER BY usd DESC
     LIMIT 20`,
  )
    .bind(...clause.binds)
    .all<{ kind: string; id: string; usd: number }>();
  return {
    usd: total?.usd ?? 0,
    promptTokens: total?.prompt_tokens ?? 0,
    completionTokens: total?.completion_tokens ?? 0,
    byConsumer: byKind.results,
    byResource: byResource.results,
  };
}

async function listCostEvents(env: Env, filter: CostFilter) {
  const clause = where(filter);
  const result = await env.DB.prepare(
    `SELECT id, created_at, amount_usd, resource_kind, resource_id,
            prompt_tokens, completion_tokens, total_tokens,
            consumer_kind, consumer_id, person_id, trigger
     FROM cost_events e
     WHERE ${clause.sql}
     ORDER BY created_at DESC
     LIMIT 100`,
  )
    .bind(...clause.binds)
    .all<{
      id: string;
      created_at: string;
      amount_usd: number;
      resource_kind: string;
      resource_id: string;
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
      consumer_kind: string;
      consumer_id: string;
      person_id: string;
      trigger: string;
    }>();
  return result.results.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    amountUsd: row.amount_usd,
    resourceKind: row.resource_kind,
    resourceId: row.resource_id,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    totalTokens: row.total_tokens,
    consumerKind: row.consumer_kind,
    consumerId: row.consumer_id,
    personId: row.person_id,
    trigger: row.trigger,
  }));
}
