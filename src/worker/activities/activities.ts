import { parseChatSteps } from "../chat/chat-steps.ts";
import { parseRunProgress } from "./run-progress.ts";

const TRIGGERS = ["chat", "schedule", "api", "function", "interface", "mcp"] as const;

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
  if (trigger === "interface") return "App";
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

/** Tools and model turns saved for one run. Tools stay null when neither source recorded them. */
export function activityRunFacts(
  progressJson: string | null | undefined,
  savedStepsJson: string | null | undefined,
): { tools: string[] | null; turns: number | null } {
  const progress = parseRunProgress(progressJson);
  if (progress) return { tools: toolNames(progress.steps), turns: progress.turns };
  if (savedStepsJson == null) return { tools: null, turns: null };
  return { tools: toolNames(parseChatSteps(savedStepsJson)), turns: null };
}

function toolNames(steps: { name: string }[]): string[] {
  return steps.map((step) => step.name).filter((name) => name.length > 0);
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
