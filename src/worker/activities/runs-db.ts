import { rollupRunCost } from "../cost/spend.ts";
import { parseRunProgress, serializeRunProgress, type RunProgress } from "./run-progress";
import { agentHasChat } from "../agents/agent-stub";
import { agentSharing, interactionUserId, runMatchesStore } from "../agents/agent-sharing.ts";

export type RunStatus = "queued" | "running" | "done" | "error";

export type RunRecord = {
  id: string;
  agentId: string;
  trigger: string;
  input: string;
  status: string;
  output: string;
  error: string | null;
  visited: string[];
  launcherUserId: string;
};

type RunRow = {
  id: string;
  agent_id: string;
  trigger: string;
  prompt: string;
  status: string;
  output: string;
  error: string | null;
  visited_json: string;
  launcher_user_id: string;
};

export async function insertRun(
  env: Env,
  run: {
    id: string;
    agentId: string;
    trigger: string;
    input: string;
    visited: string[];
    launcherUserId?: string;
    launcherAgentId?: string;
    status?: "queued" | "running";
  },
): Promise<void> {
  const status = run.status === "queued" ? "queued" : "running";
  await env.DB.prepare(
    `INSERT INTO runs (
       id, agent_id, trigger, prompt, status, output, visited_json, created_at,
       launcher_user_id, launcher_agent_id
     )
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
  )
    .bind(
      run.id,
      run.agentId,
      run.trigger,
      run.input,
      status,
      JSON.stringify(run.visited),
      new Date().toISOString(),
      run.launcherUserId ?? "",
      run.launcherAgentId ?? "",
    )
    .run();
}

/** Moves a queued run into the running set. False when it was not queued. */
export async function claimQueuedRun(env: Env, runId: string): Promise<boolean> {
  const result = await env.DB.prepare("UPDATE runs SET status = 'running' WHERE id = ? AND status = 'queued'")
    .bind(runId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function readRun(env: Env, runId: string): Promise<RunRecord | null> {
  const row = await env.DB.prepare(
    `SELECT id, agent_id, trigger, prompt, status, output, error, visited_json, launcher_user_id
     FROM runs WHERE id = ?`,
  )
    .bind(runId)
    .first<RunRow>();
  if (!row) return null;
  return {
    id: row.id,
    agentId: row.agent_id,
    trigger: row.trigger,
    input: row.prompt,
    status: row.status,
    output: row.output ?? "",
    error: row.error,
    visited: parseVisited(row.visited_json, row.agent_id),
    launcherUserId: row.launcher_user_id ?? "",
  };
}

export async function agentIsRunning(env: Env, agentId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT id FROM runs WHERE agent_id = ? AND status = 'running' LIMIT 1",
  )
    .bind(agentId)
    .first<{ id: string }>();
  return row !== null;
}

export async function readRunningRunId(env: Env, agentId: string): Promise<string | null> {
  const row = await env.DB.prepare(
    `SELECT id FROM runs
     WHERE agent_id = ? AND status = 'running'
     ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(agentId)
    .first<{ id: string }>();
  return row?.id ?? null;
}

export type RunEconomics = {
  provider: string;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
};

export async function finishRun(
  env: Env,
  runId: string,
  status: "done" | "error",
  error: string | null,
  output: string,
  economics?: RunEconomics | null,
): Promise<boolean> {
  const usage = economics ?? {
    provider: "",
    model: "",
    promptTokens: null,
    completionTokens: null,
    totalTokens: null,
    costUsd: null,
  };
  const result = await env.DB.prepare(
    `UPDATE runs
     SET status = ?, error = ?, output = ?, finished_at = ?,
         provider = ?, model = ?,
         prompt_tokens = ?, completion_tokens = ?, total_tokens = ?, cost_usd = ?
     WHERE id = ? AND status = 'running'`,
  )
    .bind(
      status,
      error,
      output,
      new Date().toISOString(),
      usage.provider,
      usage.model,
      usage.promptTokens,
      usage.completionTokens,
      usage.totalTokens,
      usage.costUsd,
      runId,
    )
    .run();
  if ((result.meta.changes ?? 0) > 0) {
    try {
      await rollupRunCost(env, runId);
    } catch {
      // The run is finished even when the cost rollup cannot be written.
    }
  }
  return (result.meta.changes ?? 0) > 0;
}

/** Closes a run that is executing or still waiting for a slot. */
export async function closeOpenRun(
  env: Env,
  runId: string,
  status: "done" | "error",
  error: string | null,
  output: string,
  economics?: RunEconomics | null,
): Promise<boolean> {
  const usage = economics ?? {
    provider: "",
    model: "",
    promptTokens: null,
    completionTokens: null,
    totalTokens: null,
    costUsd: null,
  };
  const result = await env.DB.prepare(
    `UPDATE runs
     SET status = ?, error = ?, output = ?, finished_at = ?,
         provider = ?, model = ?,
         prompt_tokens = ?, completion_tokens = ?, total_tokens = ?, cost_usd = ?
     WHERE id = ? AND status IN ('running', 'queued')`,
  )
    .bind(
      status,
      error,
      output,
      new Date().toISOString(),
      usage.provider,
      usage.model,
      usage.promptTokens,
      usage.completionTokens,
      usage.totalTokens,
      usage.costUsd,
      runId,
    )
    .run();
  if ((result.meta.changes ?? 0) > 0) {
    try {
      await rollupRunCost(env, runId);
    } catch {
      // The run is finished even when the cost rollup cannot be written.
    }
  }
  return (result.meta.changes ?? 0) > 0;
}

export async function writeRunProgress(env: Env, runId: string, progress: RunProgress): Promise<void> {
  await env.DB.prepare("UPDATE runs SET progress_json = ? WHERE id = ? AND status = 'running'")
    .bind(serializeRunProgress(progress), runId)
    .run();
}

export type OpenRun = {
  id: string;
  trigger: string;
  launcherUserId: string;
  progressJson: string;
  status: string;
};

export async function listOpenRuns(env: Env, agentId: string): Promise<OpenRun[]> {
  const result = await env.DB.prepare(
    `SELECT id, trigger, launcher_user_id, progress_json, status
     FROM runs
     WHERE agent_id = ? AND status IN ('running', 'queued')
     ORDER BY created_at DESC`,
  )
    .bind(agentId)
    .all<{
      id: string;
      trigger: string;
      launcher_user_id: string | null;
      progress_json: string | null;
      status: string;
    }>();
  return result.results.map((row) => ({
    id: row.id,
    trigger: row.trigger,
    launcherUserId: row.launcher_user_id ?? "",
    progressJson: row.progress_json ?? "",
    status: row.status,
  }));
}

/** 1-based place in the deployment wait list. Null when this run is not queued. */
export async function readQueuePosition(env: Env, runId: string): Promise<number | null> {
  const row = await env.DB.prepare(
    `SELECT (
       SELECT COUNT(*) FROM runs q
       WHERE q.status = 'queued'
         AND (
           q.created_at < r.created_at
           OR (q.created_at = r.created_at AND q.id < r.id)
         )
     ) + 1 AS position
     FROM runs r
     WHERE r.id = ? AND r.status = 'queued'`,
  )
    .bind(runId)
    .first<{ position: number }>();
  if (!row) return null;
  const position = Number(row.position);
  return Number.isFinite(position) ? position : null;
}

export async function readRunPhases(
  env: Env,
  runIds: readonly string[],
): Promise<Map<string, "running" | "queued" | "finished" | "missing">> {
  const phases = new Map<string, "running" | "queued" | "finished" | "missing">();
  for (const id of runIds) phases.set(id, "missing");
  if (runIds.length === 0) return phases;
  const placeholders = runIds.map(() => "?").join(", ");
  const result = await env.DB.prepare(`SELECT id, status FROM runs WHERE id IN (${placeholders})`)
    .bind(...runIds)
    .all<{ id: string; status: string }>();
  for (const row of result.results) {
    phases.set(row.id, row.status === "running" || row.status === "queued" ? row.status : "finished");
  }
  return phases;
}

export async function readViewerTurn(
  env: Env,
  agentId: string,
  viewerId: string,
): Promise<{ running: boolean; queued: boolean; queuePosition: number | null }> {
  const agent = await agentShare(env, agentId);
  if (!agent) return { running: false, queued: false, queuePosition: null };
  const storeUserId = interactionUserId(agent.sharing, agent.ownerId, viewerId);
  const runs = await listOpenRuns(env, agentId);
  const match = runs.find((run) => runMatchesStore(agent.sharing, agent.ownerId, storeUserId, run));
  if (!match) return { running: false, queued: false, queuePosition: null };
  const queued = match.status === "queued";
  return {
    running: true,
    queued,
    queuePosition: queued ? await readQueuePosition(env, match.id) : null,
  };
}

export async function agentStoreIsRunning(env: Env, agentId: string, viewerId: string): Promise<boolean> {
  const agent = await agentShare(env, agentId);
  if (!agent) return false;
  const storeUserId = interactionUserId(agent.sharing, agent.ownerId, viewerId);
  const runs = await listOpenRuns(env, agentId);
  return runs.some((run) => runMatchesStore(agent.sharing, agent.ownerId, storeUserId, run));
}

export async function readChatActivity(env: Env, agentId: string, viewerId: string): Promise<RunProgress | null> {
  const agent = await agentShare(env, agentId);
  if (!agent) return null;
  const storeUserId = interactionUserId(agent.sharing, agent.ownerId, viewerId);
  const runs = await listOpenRuns(env, agentId);
  const row = runs.find(
    (run) =>
      (run.trigger === "chat" || run.trigger === "schedule") &&
      runMatchesStore(agent.sharing, agent.ownerId, storeUserId, run),
  );
  if (!row?.progressJson) return null;
  if (await agentHasChat(env, agent.ownerId, agentId, row.id, storeUserId)) return null;
  return parseRunProgress(row.progressJson);
}

async function agentShare(
  env: Env,
  agentId: string,
): Promise<{ ownerId: string; sharing: ReturnType<typeof agentSharing> } | null> {
  const row = await env.DB.prepare("SELECT owner_id, sharing FROM agents WHERE id = ?")
    .bind(agentId)
    .first<{ owner_id: string; sharing: string | null }>();
  if (!row) return null;
  return { ownerId: row.owner_id, sharing: agentSharing(row.sharing) };
}

function parseVisited(raw: string, agentId: string): string[] {
  let visited: string[] = [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (Array.isArray(value)) {
      visited = value.filter((item): item is string => typeof item === "string");
    }
  } catch {
    visited = [];
  }
  if (!visited.includes(agentId)) visited.push(agentId);
  return visited;
}
