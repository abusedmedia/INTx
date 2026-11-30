import { selectAgentDbCall } from "../agents/agent-db-call.ts";
import { readAgentDbCalls } from "../agents/agent-db-call-db.ts";
import { getAgentForOwner, listAgentsForOwner } from "../agents/agents-db.ts";
import type { WorkflowStepDef } from "./steps.ts";

export type WorkflowDatabaseChoice = {
  agentId: string;
  agentName: string;
  callName: string;
  label: string;
};

/** Enabled database calls on agents this person owns, for workflow step picks. */
export async function listWorkflowDatabaseCalls(env: Env, ownerId: string): Promise<WorkflowDatabaseChoice[]> {
  const agents = await listAgentsForOwner(env, ownerId);
  const calls = await Promise.all(agents.map((agent) => readAgentDbCalls(env, agent.id)));
  const choices: WorkflowDatabaseChoice[] = [];
  for (let index = 0; index < agents.length; index += 1) {
    const agent = agents[index]!;
    for (const call of calls[index] ?? []) {
      if (!call.enabled) continue;
      choices.push({
        agentId: agent.id,
        agentName: agent.name,
        callName: call.name,
        label: call.name ? `${agent.name} · ${call.name}` : `${agent.name} · database`,
      });
    }
  }
  return choices;
}

/** Refuse steps that name a tool or database call this owner cannot use. */
export async function workflowStepsError(
  env: Env,
  ownerId: string,
  steps: readonly WorkflowStepDef[],
  allowedTools: Set<string>,
): Promise<string | null> {
  const dbAllowed = await listWorkflowDatabaseCalls(env, ownerId);
  const dbKeys = new Set(dbAllowed.map((item) => `${item.agentId}:${item.callName}`));
  for (const step of steps) {
    if (typeof step.foreachItems === "string") {
      const nested = await workflowStepsError(env, ownerId, step.foreachSteps ?? [], allowedTools);
      if (nested) return nested;
      continue;
    }
    if (step.agentId) {
      const key = `${step.agentId}:${step.callName ?? ""}`;
      if (!dbKeys.has(key)) {
        const agent = await getAgentForOwner(env, ownerId, step.agentId);
        if (!agent) return "Each database step needs an agent you own.";
        const contract = selectAgentDbCall(await readAgentDbCalls(env, step.agentId), step.callName ?? "");
        if ("error" in contract) return contract.error;
        return "Turn that database call on before this step can use it.";
      }
      continue;
    }
    if (!allowedTools.has(step.toolKey)) return "Each step needs an enabled tool or a database call.";
  }
  return null;
}
