import { selectAgentDbCall } from "../agents/agent-db-call.ts";
import { readAgentDbCalls } from "../agents/agent-db-call-db.ts";
import { selectAgentFileCall } from "../agents/agent-file-call.ts";
import { readAgentFileCalls } from "../agents/agent-file-call-db.ts";
import { artifactsEnabled } from "../../tools/artifacts/binding.ts";
import { getAgentForOwner, listAgentsForOwner } from "../agents/agents-db.ts";
import { listWorkflowsForOwner } from "./store.ts";
import { callableToolKeysForUser } from "../tools/tools.ts";
import {
  isSleepStep,
  workflowCallIds,
  workflowNestError,
  workflowStepToolKeys,
  type WorkflowNestNode,
  type WorkflowStepDef,
} from "./steps.ts";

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

export async function listWorkflowFileCalls(env: Env, ownerId: string): Promise<WorkflowDatabaseChoice[]> {
  if (!artifactsEnabled(env)) return [];
  const agents = await listAgentsForOwner(env, ownerId);
  const calls = await Promise.all(agents.map((agent) => readAgentFileCalls(env, agent.id)));
  const choices: WorkflowDatabaseChoice[] = [];
  for (let index = 0; index < agents.length; index += 1) {
    const agent = agents[index]!;
    for (const call of calls[index] ?? []) {
      if (!call.enabled) continue;
      choices.push({
        agentId: agent.id,
        agentName: agent.name,
        callName: call.name,
        label: `${agent.name} · ${call.name}`,
      });
    }
  }
  return choices;
}

/** Group-filtered tool keys, plus any tool keys already on these steps so a workflow can be edited without breaking. */
export async function workflowPickerToolKeys(
  env: Env,
  userId: string,
  preserveFromSteps: readonly WorkflowStepDef[] | null,
): Promise<Set<string>> {
  const extra = preserveFromSteps ? workflowStepToolKeys(preserveFromSteps) : undefined;
  return callableToolKeysForUser(env, userId, extra);
}

/** Refuse steps that name a tool, database call, or workflow this owner cannot use. */
export async function workflowStepsError(
  env: Env,
  ownerId: string,
  steps: readonly WorkflowStepDef[],
  allowedTools: Set<string>,
  workflowId: string | null = null,
): Promise<string | null> {
  const invalid = await rejectUnusableSteps(env, ownerId, steps, allowedTools);
  if (invalid) return invalid;
  if (workflowCallIds(steps).length === 0) return null;
  const owned = await listWorkflowsForOwner(env, ownerId);
  const nodes = new Map<string, WorkflowNestNode>();
  for (const workflow of owned) {
    nodes.set(workflow.id, { steps: workflow.steps, ownerId: workflow.ownerId, enabled: workflow.enabled });
  }
  const rootId = workflowId ?? `new:${ownerId}`;
  nodes.set(rootId, { steps, ownerId, enabled: true });
  return workflowNestError(rootId, ownerId, nodes);
}

async function rejectUnusableSteps(
  env: Env,
  ownerId: string,
  steps: readonly WorkflowStepDef[],
  allowedTools: Set<string>,
): Promise<string | null> {
  const dbAllowed = await listWorkflowDatabaseCalls(env, ownerId);
  const fileAllowed = await listWorkflowFileCalls(env, ownerId);
  const dbKeys = new Set(dbAllowed.map((item) => `${item.agentId}:${item.callName}`));
  const fileKeys = new Set(fileAllowed.map((item) => `${item.agentId}:${item.callName}`));
  for (const step of steps) {
    if (typeof step.foreachItems === "string") {
      const nested = await rejectUnusableSteps(env, ownerId, step.foreachSteps ?? [], allowedTools);
      if (nested) return nested;
      continue;
    }
    if (step.workflowId) continue;
    if (isSleepStep(step)) continue;
    if (step.agentId) {
      const key = `${step.agentId}:${step.callName ?? ""}`;
      if (step.callKind === "files") {
        if (!fileKeys.has(key)) {
          const agent = await getAgentForOwner(env, ownerId, step.agentId);
          if (!agent) return "Each file step needs an agent you own.";
          const contract = selectAgentFileCall(await readAgentFileCalls(env, step.agentId), step.callName ?? "");
          if ("error" in contract) return contract.error;
          return "Turn that file call on before this step can use it.";
        }
        continue;
      }
      if (!dbKeys.has(key)) {
        const agent = await getAgentForOwner(env, ownerId, step.agentId);
        if (!agent) return "Each database step needs an agent you own.";
        const contract = selectAgentDbCall(await readAgentDbCalls(env, step.agentId), step.callName ?? "");
        if ("error" in contract) return contract.error;
        return "Turn that database call on before this step can use it.";
      }
      continue;
    }
    if (!allowedTools.has(step.toolKey)) return "Each step needs an enabled tool, a database call, or a file call.";
  }
  return null;
}
