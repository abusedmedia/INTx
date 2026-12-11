import {
  EMPTY_AGENT_TRIGGERS,
  enabledAgentTriggers,
  type AgentTriggerFlags,
} from "../agent-triggers.ts";

export function activeTriggerLabels(flags: AgentTriggerFlags | undefined): string[] {
  return enabledAgentTriggers(flags ?? EMPTY_AGENT_TRIGGERS).map((mark) => mark.label);
}

export function hasActiveTriggers(flags: AgentTriggerFlags | undefined): boolean {
  return activeTriggerLabels(flags).length > 0;
}

export function archiveTriggersPrompt(labels: readonly string[]): string {
  const list = labels.join(", ");
  return `Triggers are on (${list}). Archiving turns all of them off. Continue?`;
}