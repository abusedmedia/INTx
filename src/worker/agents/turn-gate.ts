export const TURN_QUEUE_LIMIT = 100;

export type GateState = {
  active: string[];
  queue: string[];
};

export type AdmitResult =
  | { kind: "granted" }
  | { kind: "queued"; position: number }
  | { kind: "refused" };

export type GateStep = {
  state: GateState;
  nextRunId: string | null;
};

export type RunPhase = "running" | "queued" | "finished" | "missing";

const TOP_LEVEL = new Set(["chat", "schedule", "api", "mcp", "app"]);

export function emptyGate(): GateState {
  return { active: [], queue: [] };
}

/** Chat, schedule, API, MCP, and app. A function call does not take a slot. */
export function isTopLevelTurn(trigger: string): boolean {
  return TOP_LEVEL.has(trigger);
}

export function admit(state: GateState, runId: string, limit: number): { state: GateState; result: AdmitResult } {
  const id = runId.trim();
  if (!id) return { state, result: { kind: "refused" } };
  const cap = normalizeLimit(limit);
  const activeIndex = state.active.indexOf(id);
  if (activeIndex >= 0) return { state, result: { kind: "granted" } };
  const queuedIndex = state.queue.indexOf(id);
  if (queuedIndex >= 0) return { state, result: { kind: "queued", position: queuedIndex + 1 } };
  if (state.active.length < cap) {
    return { state: { active: [...state.active, id], queue: state.queue }, result: { kind: "granted" } };
  }
  if (state.queue.length >= TURN_QUEUE_LIMIT) return { state, result: { kind: "refused" } };
  const queue = [...state.queue, id];
  return { state: { active: state.active, queue }, result: { kind: "queued", position: queue.length } };
}

/** Drops a finished active id and promotes the oldest waiter when a slot is free. */
export function release(state: GateState, runId: string, limit: number): GateStep {
  return drop(state, runId, normalizeLimit(limit));
}

/** Drops a stopped or failed id. An active id promotes the next waiter. A queued id does not. */
export function cancel(state: GateState, runId: string, limit: number): GateStep {
  return drop(state, runId, normalizeLimit(limit));
}

/**
 * Drops active ids that are no longer running or waiting, then fills free slots.
 * Ids still queued in D1 are returned so the caller can start them.
 */
export function reconcile(
  state: GateState,
  phases: ReadonlyMap<string, RunPhase>,
  limit: number,
): { state: GateState; resume: string[] } {
  const cap = normalizeLimit(limit);
  const active = state.active.filter((id) => {
    const phase = phases.get(id) ?? "missing";
    return phase === "running" || phase === "queued";
  });
  const activeSet = new Set(active);
  let queue = state.queue.filter((id) => {
    if (activeSet.has(id)) return false;
    const phase = phases.get(id);
    if (phase === undefined) return true;
    return phase === "queued";
  });
  const resume: string[] = [];
  for (const id of active) {
    if ((phases.get(id) ?? "missing") === "queued") resume.push(id);
  }
  while (active.length < cap && queue.length > 0) {
    const next = queue[0];
    if (!next) break;
    queue = queue.slice(1);
    active.push(next);
    resume.push(next);
  }
  return { state: { active, queue }, resume };
}

function drop(state: GateState, runId: string, cap: number): GateStep {
  const id = runId.trim();
  const wasActive = id.length > 0 && state.active.includes(id);
  const active = state.active.filter((item) => item !== id);
  let queue = state.queue.filter((item) => item !== id);
  let nextRunId: string | null = null;
  if (wasActive && active.length < cap && queue.length > 0) {
    nextRunId = queue[0] ?? null;
    queue = queue.slice(1);
    if (nextRunId) active.push(nextRunId);
  }
  return { state: { active, queue }, nextRunId };
}

function normalizeLimit(limit: number): number {
  if (!Number.isFinite(limit) || limit < 1) return 0;
  return Math.min(Math.floor(limit), Number.MAX_SAFE_INTEGER);
}
