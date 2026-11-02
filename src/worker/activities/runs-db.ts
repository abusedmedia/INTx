import { parseRunProgress, serializeRunProgress, type RunProgress } from "./run-progress";
import { agentHasChat } from "../agents/agent-stub";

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
  skillUserId: string;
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
  skill_user_id: string;
};

export async function insertRun(
  env: Env,
  run: {
    id: string;
    agentId: string;
    trigger: string;
    input: string;
    visited: string[];
    skillUserId?: string;
    launcherUserId?: string;
    launcherAgentId?: string;
  },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO runs (
       id, agent_id, trigger, prompt, connector_id, status, output, visited_json, created_at, skill_user_id,
       launcher_user_id, launcher_agent_id
     )
     VALUES (?, ?, ?, ?, '', 'running', '', ?, ?, ?, ?, ?)`,
  )
    .bind(
      run.id,
      run.agentId,
      run.trigger,
      run.input,
      JSON.stringify(run.visited),
      new Date().toISOString(),
      run.skillUserId ?? "",
      run.launcherUserId ?? "",
      run.launcherAgentId ?? "",
    )
    .run();
}

export async function readRun(env: Env, runId: string): Promise<RunRecord | null> {
  const row = await env.DB.prepare(
    `SELECT id, agent_id, trigger, prompt, status, output, error, visited_json, skill_user_id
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
    skillUserId: row.skill_user_id ?? "",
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

export async function finishRun(
  env: Env,
  runId: string,
  status: "done" | "error",
  error: string | null,
  output: string,
): Promise<boolean> {
  const result = await env.DB.prepare(
    `UPDATE runs
     SET status = ?, error = ?, output = ?, finished_at = ?
     WHERE id = ? AND status = 'running'`,
  )
    .bind(status, error, output, new Date().toISOString(), runId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function writeRunProgress(env: Env, runId: string, progress: RunProgress): Promise<void> {
  await env.DB.prepare("UPDATE runs SET progress_json = ? WHERE id = ? AND status = 'running'")
    .bind(serializeRunProgress(progress), runId)
    .run();
}

export async function readChatActivity(env: Env, agentId: string): Promise<RunProgress | null> {
  const row = await env.DB.prepare(
    `SELECT id, progress_json FROM runs
     WHERE agent_id = ? AND status = 'running' AND trigger IN ('chat', 'schedule')
     ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(agentId)
    .first<{ id: string; progress_json: string }>();
  if (!row?.progress_json) return null;
  const owner = await env.DB.prepare("SELECT owner_id FROM agents WHERE id = ?")
    .bind(agentId)
    .first<{ owner_id: string }>();
  if (!owner) return null;
  if (await agentHasChat(env, owner.owner_id, agentId, row.id)) return null;
  return parseRunProgress(row.progress_json);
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
