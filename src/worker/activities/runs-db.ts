import { rollupRunCost } from "../cost/spend.ts";
import { parseRunProgress, serializeRunProgress, type RunProgress } from "./run-progress";
import { agentHasChat } from "../agents/agent-stub";
import { agentSharing, interactionUserId, runMatchesStore } from "../agents/agent-sharing.ts";

export type RunStatus = "running" | "done" | "error";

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
  },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO runs (
       id, agent_id, trigger, prompt, status, output, visited_json, created_at,
       launcher_user_id, launcher_agent_id
     )
     VALUES (?, ?, ?, ?, 'running', '', ?, ?, ?, ?)`,
  )
    .bind(
      run.id,
      run.agentId,
      run.trigger,
      run.input,
      JSON.stringify(run.visited),
      new Date().toISOString(),
      run.launcherUserId ?? "",
      run.launcherAgentId ?? "",
    )
    .run();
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
};

export async function listOpenRuns(env: Env, agentId: string): Promise<OpenRun[]> {
  const result = await env.DB.prepare(
    `SELECT id, trigger, launcher_user_id, progress_json
     FROM runs
     WHERE agent_id = ? AND status = 'running'
     ORDER BY created_at DESC`,
  )
    .bind(agentId)
    .all<{ id: string; trigger: string; launcher_user_id: string | null; progress_json: string | null }>();
  return result.results.map((row) => ({
    id: row.id,
    trigger: row.trigger,
    launcherUserId: row.launcher_user_id ?? "",
    progressJson: row.progress_json ?? "",
  }));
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
