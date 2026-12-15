import { claimQueuedRun, closeOpenRun, readRun } from "../activities/runs-db";
import { readAgentTurnConcurrency } from "../settings/deployment";
import { getAgentById } from "./agents-db";
import { agentStub, openAgentStore } from "./agent-stub";
import { interactionUserId } from "./agent-sharing";
import type { AgentTurnGate } from "./agent-turn-gate";
import { isTopLevelTurn, type AdmitResult } from "./turn-gate";

const OPEN_LIMIT = Number.MAX_SAFE_INTEGER;

export function turnGate(env: Env): DurableObjectStub<AgentTurnGate> | null {
  const namespace = env.AGENT_TURN_GATE;
  if (!namespace) return null;
  return namespace.get(namespace.idFromName("global"));
}

/** Null when this turn is not capped. Otherwise granted, queued, or refused. */
export async function admitTurn(env: Env, runId: string, trigger: string): Promise<AdmitResult | null> {
  const limit = readAgentTurnConcurrency(env);
  if (limit === null || !isTopLevelTurn(trigger)) return null;
  const gate = turnGate(env);
  if (!gate) return null;
  return gate.admit(runId, limit);
}

export async function drainAgentTurnQueue(env: Env, finishedRunId: string): Promise<void> {
  const nextRunId = await releaseTurn(env, finishedRunId);
  if (!nextRunId) return;
  try {
    await resumeQueuedRun(env, nextRunId);
  } catch {
    await releaseTurn(env, nextRunId);
  }
}

/** Frees a slot after Stop or a start that failed, then starts the next waiter. */
export async function cancelTurnSeat(env: Env, runId: string): Promise<void> {
  const nextRunId = await cancelTurn(env, runId);
  if (!nextRunId) return;
  try {
    await resumeQueuedRun(env, nextRunId);
  } catch {
    await releaseTurn(env, nextRunId);
  }
}

export async function resumeQueuedRun(env: Env, runId: string): Promise<void> {
  const run = await readRun(env, runId);
  if (!run) return;
  const agent = await getAgentById(env, run.agentId);
  if (!agent) {
    await closeOpenRun(env, runId, "error", "Agent not found.", "");
    throw new Error("Agent not found.");
  }
  const person = run.trigger === "schedule" || run.trigger === "api" ? "" : run.launcherUserId;
  const userId = interactionUserId(agent.sharing, agent.owner_id, person);
  const stub =
    userId === agent.owner_id
      ? await agentStub(env, agent.owner_id, agent.id)
      : await openAgentStore(env, agent.owner_id, agent.id, userId);
  const started = await stub.resumeQueuedTurn(runId);
  if (started.started) return;
  const current = await readRun(env, runId);
  if (current && (current.status === "queued" || current.status === "running")) {
    await claimQueuedRun(env, runId);
    await closeOpenRun(env, runId, "error", started.reason ?? "The run could not start.", "");
  }
  try {
    await stub.markRunFinished(runId);
  } catch {
    // The next open clears a finished run id.
  }
  throw new Error(started.reason ?? "The run could not start.");
}

function gateLimit(env: Env): number {
  return readAgentTurnConcurrency(env) ?? OPEN_LIMIT;
}

async function releaseTurn(env: Env, runId: string): Promise<string | null> {
  const gate = turnGate(env);
  if (!gate) return null;
  const released = await gate.release(runId, gateLimit(env));
  return released.nextRunId;
}

async function cancelTurn(env: Env, runId: string): Promise<string | null> {
  const gate = turnGate(env);
  if (!gate) return null;
  const cancelled = await gate.cancel(runId, gateLimit(env));
  return cancelled.nextRunId;
}
