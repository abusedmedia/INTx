import { launcherLabel } from "./activities.ts";

export type AgentActivityRun = {
  id: string;
  agentId: string;
  agentName: string;
  trigger: string;
  status: string;
  launcher: string;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  provider: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
};

type RunRow = {
  id: string;
  agent_id: string;
  agent_name: string;
  trigger: string;
  status: string;
  error: string | null;
  created_at: string;
  finished_at: string | null;
  launcher_user_id: string;
  launcher_email: string;
  launcher_agent_id: string;
  launcher_agent_name: string;
  provider: string;
  model: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  cost_usd: number | null;
};

/** Recent runs for agents this person owns. Omits input and output. */
export async function listOwnedAgentActivity(
  env: Env,
  ownerId: string,
  filter: { id: string; limit: number; since: string },
): Promise<{ runs: AgentActivityRun[]; total: number }> {
  const agentClause = filter.id ? "AND r.agent_id = ?" : "";
  const sinceClause = filter.since ? "AND r.created_at >= ?" : "";
  const extra = [...(filter.id ? [filter.id] : []), ...(filter.since ? [filter.since] : [])];
  const where = `a.owner_id = ? ${agentClause} ${sinceClause}`;
  const total = await env.DB.prepare(
    `SELECT COUNT(*) AS n
     FROM runs r
     JOIN agents a ON a.id = r.agent_id
     WHERE ${where}`,
  )
    .bind(ownerId, ...extra)
    .first<{ n: number }>();
  const rows = await env.DB.prepare(
    `SELECT
       r.id AS id,
       r.agent_id AS agent_id,
       a.name AS agent_name,
       r.trigger AS trigger,
       r.status AS status,
       r.error AS error,
       r.created_at AS created_at,
       r.finished_at AS finished_at,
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
     LEFT JOIN users lu ON lu.id = r.launcher_user_id
     LEFT JOIN agents la ON la.id = r.launcher_agent_id
     WHERE ${where}
     ORDER BY r.created_at DESC
     LIMIT ?`,
  )
    .bind(ownerId, ...extra, filter.limit)
    .all<RunRow>();
  return {
    total: Number(total?.n ?? 0),
    runs: rows.results.map((row) => ({
      id: row.id,
      agentId: row.agent_id,
      agentName: row.agent_name,
      trigger: row.trigger,
      status: row.status,
      launcher: launcherLabel({
        trigger: row.trigger,
        launcherUserId: row.launcher_user_id,
        launcherEmail: row.launcher_email,
        launcherAgentId: row.launcher_agent_id,
        launcherAgentName: row.launcher_agent_name,
      }),
      error: row.error ? row.error.slice(0, 500) : null,
      createdAt: row.created_at,
      finishedAt: row.finished_at,
      provider: row.provider ?? "",
      model: row.model ?? "",
      promptTokens: row.prompt_tokens ?? null,
      completionTokens: row.completion_tokens ?? null,
      totalTokens: row.total_tokens ?? null,
      costUsd: row.cost_usd ?? null,
    })),
  };
}
