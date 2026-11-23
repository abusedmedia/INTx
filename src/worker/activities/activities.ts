import { parseChatSteps } from "../chat/chat-steps.ts";
import { parseRunProgress, type RunTurnLog, type RunTurnUsage } from "./run-progress.ts";

const TRIGGERS = ["chat", "schedule", "api", "function", "app", "mcp"] as const;

export type ActivityTrigger = (typeof TRIGGERS)[number];

const ID = /^[A-Za-z0-9_-]{1,255}$/;

export type LauncherFilter =
  | { kind: "all" }
  | { kind: "user"; id: string }
  | { kind: "agent"; id: string }
  | { kind: "trigger"; trigger: ActivityTrigger };

export type LauncherNames = {
  trigger: string;
  launcherUserId: string;
  launcherEmail: string;
  launcherAgentId: string;
  launcherAgentName: string;
};

export function triggerLabel(trigger: string): string {
  if (trigger === "chat") return "Chat";
  if (trigger === "schedule") return "Schedule";
  if (trigger === "api") return "API";
  if (trigger === "function") return "Function";
  if (trigger === "app") return "App";
  if (trigger === "mcp") return "MCP";
  return "Run";
}

export function isActivityTrigger(value: string): value is ActivityTrigger {
  return (TRIGGERS as readonly string[]).includes(value);
}

export function parseOwnerFilter(value: string | undefined): string {
  if (!value || !ID.test(value)) return "";
  return value;
}

export function parseLauncherFilter(value: string | undefined): LauncherFilter {
  if (!value || value === "all") return { kind: "all" };
  if (value.startsWith("user:")) {
    const id = value.slice("user:".length);
    return ID.test(id) ? { kind: "user", id } : { kind: "all" };
  }
  if (value.startsWith("agent:")) {
    const id = value.slice("agent:".length);
    return ID.test(id) ? { kind: "agent", id } : { kind: "all" };
  }
  if (isActivityTrigger(value)) return { kind: "trigger", trigger: value };
  return { kind: "all" };
}

export function parseActivityQuery(owner: string | undefined, launcher: string | undefined): {
  ownerId: string;
  launcher: LauncherFilter;
} {
  return { ownerId: parseOwnerFilter(owner), launcher: parseLauncherFilter(launcher) };
}

/** The filter value for the person, agent, or trigger that started a run. */
export function launcherKey(run: {
  trigger: string;
  launcherUserId: string;
  launcherAgentId: string;
}): string {
  if (run.launcherUserId) return `user:${run.launcherUserId}`;
  if (run.launcherAgentId) return `agent:${run.launcherAgentId}`;
  return isActivityTrigger(run.trigger) ? run.trigger : "chat";
}

export function launcherLabel(run: LauncherNames): string {
  if (run.launcherUserId) return run.launcherEmail || "Removed account";
  if (run.launcherAgentId) return run.launcherAgentName || "Removed agent";
  return triggerLabel(run.trigger);
}

/** How the run started, including the person or agent when one did. */
export function launcherDetail(run: LauncherNames): string {
  const kind = triggerLabel(run.trigger);
  if (!run.launcherUserId && !run.launcherAgentId) return kind;
  return `${kind} · ${launcherLabel(run)}`;
}

export type ActivityToolCall = {
  name: string;
  /** JSON arguments the model passed to the tool. */
  input: string;
  /** Value the tool returned. */
  output: string;
};

export type ActivityTurnUsage = {
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number | null;
};

export type ActivityTurn = {
  /** 1-based model turn. 0 groups tool calls from a run that did not record turns. */
  turn: number;
  /** Model reasoning for this turn. */
  thought: string;
  /** Model text for this turn (preface before tools, or draft before the final reply). */
  text: string;
  /** Final reply when this turn ended the run. */
  reply: string;
  tools: ActivityToolCall[];
  usage: ActivityTurnUsage | null;
};

/** Tools and model turns saved for one run. Tools stay null when neither source recorded them. */
export function activityRunFacts(
  progressJson: string | null | undefined,
  savedStepsJson: string | null | undefined,
): { tools: string[] | null; turns: number | null; turnTools: ActivityTurn[] | null } {
  const progress = parseRunProgress(progressJson);
  if (progress) {
    return {
      tools: toolNames(progress.steps),
      turns: progress.turns,
      turnTools: groupTurnTools(progress.steps, progress.turns, progress.turnLog),
    };
  }
  if (savedStepsJson == null) return { tools: null, turns: null, turnTools: null };
  const steps = parseChatSteps(savedStepsJson);
  return { tools: toolNames(steps), turns: null, turnTools: groupTurnTools(steps, null, []) };
}

function toolNames(steps: { name: string }[]): string[] {
  return steps.map((step) => step.name).filter((name) => name.length > 0);
}

function toolCall(step: { name: string; arguments: string; result: string }): ActivityToolCall {
  return { name: step.name, input: step.arguments, output: step.result };
}

type TurnStep = { name: string; arguments: string; result: string; turn: number; note?: string };

/** Groups tool calls and turn log entries by the model turn that made them. */
export function groupTurnTools(
  steps: TurnStep[],
  turnCount: number | null,
  turnLog: RunTurnLog[] = [],
): ActivityTurn[] {
  const calls = steps.filter((step) => step.name.length > 0);
  const logByTurn = new Map(turnLog.map((entry) => [entry.turn, entry]));
  const recorded = calls.some((step) => step.turn > 0) || turnLog.length > 0;
  if (recorded) {
    const maxTurn = Math.max(
      turnCount ?? 0,
      ...calls.map((step) => step.turn),
      ...turnLog.map((entry) => entry.turn),
    );
    return fillTurns(maxTurn, (turn) => calls.filter((step) => step.turn === turn).map(toolCall), logByTurn);
  }
  if (turnCount !== null && turnCount >= 1) {
    const batches = splitToolBatches(calls);
    return fillTurns(turnCount, (turn) => (batches[turn - 1] ?? []).map(toolCall), logByTurn);
  }
  if (calls.length === 0) return [];
  const batches = splitToolBatches(calls);
  if (batches.length <= 1) {
    return [{ turn: 0, thought: "", text: "", reply: "", tools: calls.map(toolCall), usage: null }];
  }
  return batches.map((batch, index) => ({
    turn: index + 1,
    thought: "",
    text: "",
    reply: "",
    tools: batch.map(toolCall),
    usage: null,
  }));
}

function turnUsage(usage: RunTurnUsage | undefined): ActivityTurnUsage | null {
  if (!usage) return null;
  return {
    provider: usage.provider,
    model: usage.model,
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
    costUsd: usage.costUsd,
  };
}

function fillTurns(
  count: number,
  toolsFor: (turn: number) => ActivityToolCall[],
  logByTurn: Map<number, RunTurnLog>,
): ActivityTurn[] {
  if (count < 1) return [];
  return Array.from({ length: count }, (_, index) => {
    const turn = index + 1;
    const log = logByTurn.get(turn);
    return {
      turn,
      thought: log?.thought ?? "",
      text: log?.text ?? "",
      reply: log?.reply ?? "",
      tools: toolsFor(turn),
      usage: turnUsage(log?.usage),
    };
  });
}

/** Splits a flat step list into batches. A non-empty note starts a new model turn's tools. */
function splitToolBatches(calls: TurnStep[]): TurnStep[][] {
  const batches: TurnStep[][] = [];
  let current: TurnStep[] = [];
  for (const call of calls) {
    if (current.length > 0 && (call.note ?? "").length > 0) {
      batches.push(current);
      current = [call];
    } else {
      current.push(call);
    }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export function activityFilterSql(ownerId: string, launcher: LauncherFilter): { clause: string; binds: string[] } {
  const parts: string[] = [];
  const binds: string[] = [];
  if (ownerId) {
    parts.push("a.owner_id = ?");
    binds.push(ownerId);
  }
  if (launcher.kind === "user") {
    parts.push("r.launcher_user_id = ?");
    binds.push(launcher.id);
  } else if (launcher.kind === "agent") {
    parts.push("r.launcher_agent_id = ?");
    binds.push(launcher.id);
  } else if (launcher.kind === "trigger") {
    parts.push("r.trigger = ? AND r.launcher_user_id = '' AND r.launcher_agent_id = ''");
    binds.push(launcher.trigger);
  }
  if (parts.length === 0) return { clause: "1 = 1", binds };
  return { clause: parts.join(" AND "), binds };
}
