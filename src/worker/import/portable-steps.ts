import { readSteps, type WorkflowStepDef } from "../workflows/steps.ts";
import { substituteRefTokens, type PortableStep, type ToolRef } from "./format.ts";

export function stepsFromPortable(
  steps: readonly PortableStep[],
  agentIds: ReadonlyMap<string, string>,
  workflowIds: ReadonlyMap<string, string>,
  toolKeys: ReadonlyMap<string, string>,
  warnings: string[],
): WorkflowStepDef[] | { error: string } {
  return readSteps(materializeSteps(steps, agentIds, workflowIds, toolKeys, warnings));
}

export function materializeSteps(
  steps: readonly PortableStep[],
  agentIds: ReadonlyMap<string, string>,
  workflowIds: ReadonlyMap<string, string>,
  toolKeys: ReadonlyMap<string, string>,
  warnings: string[],
): unknown[] {
  const out: unknown[] = [];
  for (const step of steps) {
    const raw = materializeStep(step, agentIds, workflowIds, toolKeys, warnings);
    if (raw) out.push(raw);
  }
  return out;
}

function materializeStep(
  step: PortableStep,
  agentIds: ReadonlyMap<string, string>,
  workflowIds: ReadonlyMap<string, string>,
  toolKeys: ReadonlyMap<string, string>,
  warnings: string[],
): Record<string, unknown> | null {
  if (typeof step.foreachItems === "string") {
    const foreachSteps = materializeSteps(step.foreachSteps ?? [], agentIds, workflowIds, toolKeys, warnings);
    if (foreachSteps.length === 0) {
      warnings.push(`Omitted ${step.name} because its steps could not be imported.`);
      return null;
    }
    return { id: step.id, name: step.name, foreachItems: step.foreachItems, foreachSteps, args: {}, retries: 0 };
  }
  if (typeof step.sleepMs === "string") {
    return { id: step.id, name: step.name, sleepMs: step.sleepMs, args: {}, retries: 0 };
  }
  const args = substituteValue(step.args, agentIds, workflowIds);
  if (step.workflowRef) {
    const workflowId = workflowIds.get(step.workflowRef);
    if (!workflowId) {
      warnings.push(`Omitted ${step.name} because that workflow is not in this file.`);
      return null;
    }
    return { id: step.id, name: step.name, workflowId, args, retries: step.retries };
  }
  if (step.agentRef) {
    const agentId = agentIds.get(step.agentRef);
    if (!agentId) {
      warnings.push(`Omitted ${step.name} because that agent is not in this file.`);
      return null;
    }
    return {
      id: step.id,
      name: step.name,
      agentId,
      callName: step.callName ?? "",
      ...(step.callKind === "files" ? { callKind: "files" as const } : {}),
      args,
      retries: step.retries,
    };
  }
  if (step.tool) {
    const toolKey = toolKeys.get(toolIdentity(step.tool));
    if (!toolKey) {
      warnings.push(`Omitted ${step.name} because ${step.tool.name} is not an enabled tool here.`);
      return null;
    }
    return { id: step.id, name: step.name, toolKey, args, retries: step.retries };
  }
  warnings.push(`Omitted ${step.name}.`);
  return null;
}

function substituteValue(
  value: unknown,
  agentIds: ReadonlyMap<string, string>,
  workflowIds: ReadonlyMap<string, string>,
): unknown {
  const lookup = (kind: "agent" | "workflow", ref: string) =>
    kind === "agent" ? (agentIds.get(ref) ?? null) : (workflowIds.get(ref) ?? null);
  if (typeof value === "string") return substituteRefTokens(value, lookup);
  if (Array.isArray(value)) return value.map((item) => substituteValue(item, agentIds, workflowIds));
  if (value && typeof value === "object") {
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) next[key] = substituteValue(item, agentIds, workflowIds);
    return next;
  }
  return value;
}

function toolIdentity(ref: ToolRef): string {
  return `${ref.pluginKey}\n${ref.name}`;
}
