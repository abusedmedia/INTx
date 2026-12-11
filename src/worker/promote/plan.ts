import type { ToolParameters } from "../../tools/types.ts";
import { compileInterfaceSource } from "../apps/app-compile.ts";
import { acceptCraftedCode, acceptParameters } from "../tools/crafted-source.ts";
import { acceptFollowupCode } from "../tools/followup-source.ts";
import { readCodeSecretNames } from "../../tools/instance-settings.ts";
import { readToolPresetInput } from "../tools/tool-preset.ts";
import { readSteps } from "../workflows/steps.ts";
import {
  ownerIdForEmail,
  schemaStatements,
  settleTrigger,
  type PromoteChange,
  type PromoteDocument,
  type PromoteTarget,
} from "./format.ts";

export type PromoteInstancePlugin = {
  parameters: ToolParameters;
  normalize(settings: unknown): { values: Record<string, unknown> } | { error: string };
};

/** Create, replace, or skip each item. Does not write. */
export function decidePromotion(
  doc: PromoteDocument,
  target: PromoteTarget,
  plugins?: { instance(pluginKey: string): PromoteInstancePlugin | null },
): PromoteChange[] {
  const changes: PromoteChange[] = [];
  for (const tool of doc.tools) {
    const clash =
      tool.kind === "instance" ? target.crafted.has(tool.key) : target.instances.has(tool.key);
    if (clash) {
      changes.push({
        kind: "tool",
        id: tool.key,
        name: tool.name,
        action: "skip",
        warnings: [`${tool.name} was left off because that id is already another kind of tool.`],
      });
      continue;
    }
    const warnings = [...settleTrigger(tool.trigger).warnings];
    if (tool.kind === "code") {
      const parameters = acceptParameters(tool.parameters);
      const secrets = readCodeSecretNames(tool.secrets);
      const code = tool.code.trim() ? acceptCraftedCode(tool.code) : { code: "" };
      if ("error" in code || "error" in parameters || "error" in secrets) {
        const reason = "error" in code ? code.error : "error" in parameters ? parameters.error : "error" in secrets ? secrets.error : "";
        changes.push({ kind: "tool", id: tool.key, name: tool.name, action: "skip", warnings: [`${tool.name} was left off. ${reason}`] });
        continue;
      }
    } else {
      const plugin = plugins?.instance(tool.pluginKey) ?? null;
      if (!plugin) {
        changes.push({
          kind: "tool",
          id: tool.key,
          name: tool.name,
          action: "skip",
          warnings: [`${tool.name} was left off because that tool kind is not on this deployment.`],
        });
        continue;
      }
      const settings = plugin.normalize(tool.settings);
      if ("error" in settings) {
        changes.push({ kind: "tool", id: tool.key, name: tool.name, action: "skip", warnings: [`${tool.name} was left off. ${settings.error}`] });
        continue;
      }
      for (const preset of tool.presets) {
        const read = readToolPresetInput(preset, plugin.parameters);
        if ("error" in read) warnings.push(`${tool.name}: ${read.error}`);
      }
      if (tool.followup !== null) {
        const followup = acceptFollowupCode(tool.followup);
        if ("error" in followup) warnings.push(`${tool.name}: ${followup.error}`);
      }
    }
    const exists = tool.kind === "instance" ? target.instances.has(tool.key) : target.crafted.has(tool.key);
    changes.push({ kind: "tool", id: tool.key, name: tool.name, action: exists ? "replace" : "create", warnings });
  }
  for (const agent of doc.agents) {
    const ownerId = ownerIdForEmail(agent.ownerEmail, target.usersByEmail);
    if (!ownerId) {
      changes.push(skipped("agent", agent.id, agent.name, agent.ownerEmail));
      continue;
    }
    const warnings: string[] = [];
    const settled = settleTrigger(agent.trigger);
    warnings.push(...settled.warnings.map((warning) => `${agent.name}: ${warning}`));
    const schema = schemaStatements(agent.schema);
    if (schema.dropped > 0) warnings.push(`${agent.name} left out schema this file cannot recreate.`);
    const current = target.agents.get(agent.id);
    if (current?.ownerEmail && current.ownerEmail !== agent.ownerEmail) {
      warnings.push(
        `${agent.name} now belongs to ${agent.ownerEmail}. The private database stays with the previous owner. This owner starts with empty tables.`,
      );
    }
    changes.push({
      kind: "agent",
      id: agent.id,
      name: agent.name,
      action: current ? "replace" : "create",
      warnings,
    });
  }
  for (const workflow of doc.workflows) {
    const ownerId = ownerIdForEmail(workflow.ownerEmail, target.usersByEmail);
    if (!ownerId) {
      changes.push(skipped("workflow", workflow.id, workflow.name, workflow.ownerEmail));
      continue;
    }
    const steps = readSteps(workflow.steps);
    if ("error" in steps) {
      changes.push({
        kind: "workflow",
        id: workflow.id,
        name: workflow.name,
        action: "skip",
        warnings: [`${workflow.name} was left off. ${steps.error}`],
      });
      continue;
    }
    const warnings = settleTrigger(workflow.trigger).warnings.map((warning) => `${workflow.name}: ${warning}`);
    const current = target.workflows.get(workflow.id);
    changes.push({
      kind: "workflow",
      id: workflow.id,
      name: workflow.name,
      action: current ? "replace" : "create",
      warnings,
    });
  }
  for (const app of doc.apps) {
    const ownerId = ownerIdForEmail(app.ownerEmail, target.usersByEmail);
    if (!ownerId) {
      changes.push(skipped("app", app.id, app.name, app.ownerEmail));
      continue;
    }
    if (app.source.trim()) {
      const compiled = compileInterfaceSource(app.source);
      if ("error" in compiled) {
        changes.push({
          kind: "app",
          id: app.id,
          name: app.name,
          action: "skip",
          warnings: [`${app.name} was left off. ${compiled.error}`],
        });
        continue;
      }
    }
    const current = target.apps.get(app.id);
    changes.push({
      kind: "app",
      id: app.id,
      name: app.name,
      action: current ? "replace" : "create",
      warnings: [],
    });
  }
  return changes;
}

function skipped(kind: PromoteChange["kind"], id: string, name: string, email: string): PromoteChange {
  return {
    kind,
    id,
    name,
    action: "skip",
    warnings: [`${name} was left off because ${email} is not on the user list.`],
  };
}
