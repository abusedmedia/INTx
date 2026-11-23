import {
  activityFilterSql,
  activityRunFacts,
  launcherDetail,
  launcherKey,
  launcherLabel,
  triggerLabel,
  type ActivityTurn,
  type LauncherFilter,
  type LauncherNames,
} from "./activities";

const RUN_LIMIT = 50;

export type ActivityOwner = { id: string; email: string; name: string };

export type ActivityLauncher = { id: string; label: string };

export type ActivityAgent = {
  id: string;
  name: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  running: boolean;
  lastStatus: string;
  lastRunAt: string;
};

export type ActivityRun = {
  id: string;
  status: string;
  /** Chat, Schedule, API, Function, App, or MCP. */
  trigger: string;
  /** How the run started, including the person or agent when one did. */
  launcher: string;
  /** Person or agent that started the run; empty for Schedule and API (tools still act as the agent owner). */
  startedBy: string;
  input: string;
  output: string;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  tools: string[] | null;
  turns: number | null;
  turnTools: ActivityTurn[] | null;
  provider: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
};

export type ActivityDetail = {
  agent: { id: string; name: string; ownerEmail: string; ownerName: string };
  runs: ActivityRun[];
};

type LauncherRow = {
  trigger: string;
  launcher_user_id: string;
  launcher_email: string;
  launcher_agent_id: string;
  launcher_agent_name: string;
};

type AgentListRow = {
  id: string;
  name: string;
  owner_id: string;
  owner_email: string;
  owner_name: string;
  last_status: string;
  last_run_at: string;
  running: number;
};

type RunRow = LauncherRow & {
  id: string;
  prompt: string;
  status: string;
  output: string;
  error: string | null;
  created_at: string;
  finished_at: string | null;
  progress_json: string;
  steps_json: string | null;
  provider: string;
  model: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  cost_usd: number | null;
};

function launcherNames(row: LauncherRow): LauncherNames {
  return {
    trigger: row.trigger,
    launcherUserId: row.launcher_user_id,
    launcherEmail: row.launcher_email,
    launcherAgentId: row.launcher_agent_id,
    launcherAgentName: row.launcher_agent_name,
  };
}

export async function listActivityOwners(env: Env): Promise<ActivityOwner[]> {
  const result = await env.DB.prepare(
    `SELECT DISTINCT u.id AS id, u.email AS email, u.name AS name
     FROM runs r
     JOIN agents a ON a.id = r.agent_id
     JOIN users u ON u.id = a.owner_id
     ORDER BY u.email COLLATE NOCASE`,
  ).all<{ id: string; email: string; name: string }>();
  return result.results;
}

/** When ownerId is set, only launchers from that owner's agent runs are listed. */
export async function listActivityLaunchers(env: Env, ownerId = ""): Promise<ActivityLauncher[]> {
  const ownerClause = ownerId ? "JOIN agents owned ON owned.id = r.agent_id AND owned.owner_id = ?" : "";
  const statement = env.DB.prepare(
    `SELECT DISTINCT
       r.trigger AS trigger,
       r.launcher_user_id AS launcher_user_id,
       COALESCE(lu.email, '') AS launcher_email,
       r.launcher_agent_id AS launcher_agent_id,
       COALESCE(la.name, '') AS launcher_agent_name
     FROM runs r
     ${ownerClause}
     LEFT JOIN users lu ON lu.id = r.launcher_user_id
     LEFT JOIN agents la ON la.id = r.launcher_agent_id`,
  );
  const result = await (ownerId ? statement.bind(ownerId) : statement).all<LauncherRow>();
  const launchers = new Map<string, string>();
  for (const row of result.results) {
    const names = launcherNames(row);
    const id = launcherKey(names);
    if (!launchers.has(id)) launchers.set(id, launcherLabel(names));
  }
  return [...launchers.entries()]
    .map(([id, label]) => ({ id, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export async function listActivityAgents(
  env: Env,
  ownerId: string,
  launcher: LauncherFilter,
): Promise<ActivityAgent[]> {
  const filter = activityFilterSql(ownerId, launcher);
  const statement = env.DB.prepare(
    `SELECT id, name, owner_id, owner_email, owner_name, status AS last_status, created_at AS last_run_at, running
     FROM (
       SELECT
         a.id AS id,
         a.name AS name,
         a.owner_id AS owner_id,
         u.email AS owner_email,
         u.name AS owner_name,
         r.status AS status,
         r.created_at AS created_at,
         ROW_NUMBER() OVER (PARTITION BY a.id ORDER BY r.created_at DESC, r.id DESC) AS rn,
         MAX(CASE WHEN r.status = 'running' THEN 1 ELSE 0 END) OVER (PARTITION BY a.id) AS running
       FROM runs r
       JOIN agents a ON a.id = r.agent_id
       JOIN users u ON u.id = a.owner_id
       WHERE ${filter.clause}
     ) AS matched
     WHERE rn = 1
     ORDER BY created_at DESC`,
  );
  const result = await (filter.binds.length > 0 ? statement.bind(...filter.binds) : statement).all<AgentListRow>();
  return result.results.map((row) => ({
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    ownerEmail: row.owner_email,
    ownerName: row.owner_name,
    running: Number(row.running) === 1,
    lastStatus: row.last_status,
    lastRunAt: row.last_run_at,
  }));
}

export async function readActivity(
  env: Env,
  agentId: string,
  ownerId: string,
  launcher: LauncherFilter,
): Promise<ActivityDetail | null> {
  const agent = await env.DB.prepare(
    `SELECT a.id AS id, a.name AS name, u.email AS owner_email, u.name AS owner_name
     FROM agents a
     JOIN users u ON u.id = a.owner_id
     WHERE a.id = ?`,
  )
    .bind(agentId)
    .first<{ id: string; name: string; owner_email: string; owner_name: string }>();
  if (!agent) return null;

  const filter = activityFilterSql(ownerId, launcher);
  const runs = await env.DB.prepare(
    `SELECT
       r.id AS id,
       r.trigger AS trigger,
       r.prompt AS prompt,
       r.status AS status,
       r.output AS output,
       r.error AS error,
       r.created_at AS created_at,
       r.finished_at AS finished_at,
       r.progress_json AS progress_json,
       m.steps_json AS steps_json,
       r.launcher_user_id AS launcher_user_id,
       COALESCE(lu.email, '') AS launcher_email,
       r.launcher_agent_id AS launcher_agent_id,
       COALESCE(la.name, '') AS launcher_agent_name,
       COALESCE(r.provider, '') AS provider,
       COALESCE(r.model, '') AS model,
       r.prompt_tokens AS prompt_tokens,
       r.completion_tokens AS completion_tokens,
       r.total_tokens AS total_tokens,
       r.cost_usd AS cost_usd
     FROM runs r
     JOIN agents a ON a.id = r.agent_id
     LEFT JOIN chat_messages m ON m.id = r.id AND m.role = 'assistant'
     LEFT JOIN users lu ON lu.id = r.launcher_user_id
     LEFT JOIN agents la ON la.id = r.launcher_agent_id
     WHERE r.agent_id = ? AND ${filter.clause}
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT ${RUN_LIMIT}`,
  )
    .bind(agentId, ...filter.binds)
    .all<RunRow>();
  if (runs.results.length === 0) return null;
  return {
    agent: {
      id: agent.id,
      name: agent.name,
      ownerEmail: agent.owner_email,
      ownerName: agent.owner_name,
    },
    runs: runs.results.map((row) => {
      const facts = activityRunFacts(row.progress_json, row.steps_json);
      const names = launcherNames(row);
      const hasStarter = Boolean(names.launcherUserId || names.launcherAgentId);
      return {
        id: row.id,
        status: row.status,
        trigger: triggerLabel(names.trigger),
        launcher: launcherDetail(names),
        startedBy: hasStarter ? launcherLabel(names) : "",
        input: row.prompt,
        output: row.output ?? "",
        error: row.error,
        createdAt: row.created_at,
        finishedAt: row.finished_at,
        tools: facts.tools,
        turns: facts.turns,
        turnTools: facts.turnTools,
        provider: row.provider ?? "",
        model: row.model ?? "",
        promptTokens: row.prompt_tokens ?? null,
        completionTokens: row.completion_tokens ?? null,
        totalTokens: row.total_tokens ?? null,
        costUsd: row.cost_usd ?? null,
      };
    }),
  };
}
