import type { AgentDbCall } from "../agents/agent-db-call.ts";
import type { AgentFileCall } from "../agents/agent-file-call.ts";
import type { AgentSharing } from "../agents/agent-sharing.ts";
import type { WorkflowStepDef } from "../workflows/steps.ts";
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  acceptedSchema,
  refToken,
  replaceIds,
  slugFor,
  type ExportDocument,
  type ExportEdge,
  type ExportItem,
  type ItemKind,
  type PortableStep,
  type ToolPayload,
  type ToolRef,
} from "./format.ts";

export type AgentGrantSource = {
  id: string;
  plainLanguage: boolean;
  calls: string[];
  fileCalls?: string[];
};

export type AgentExportSource = {
  id: string;
  name: string;
  instructions: string;
  provider: string;
  model: string;
  sharing: AgentSharing;
  calls: AgentDbCall[];
  files?: AgentFileCall[];
  schema: string[];
  toolKeys: string[];
  agents: AgentGrantSource[];
  workflowIds: string[];
};

export type AppExportSource = {
  id: string;
  name: string;
  source: string;
  inputSchema: string;
  provider: string;
  model: string;
  toolKeys: string[];
  agents: AgentGrantSource[];
  workflowIds: string[];
};

export type WorkflowExportSource = {
  id: string;
  name: string;
  description: string;
  inputSchema: string;
  outputMap: string;
  enabled: boolean;
  steps: WorkflowStepDef[];
};

export type ExportSources = {
  agents: AgentExportSource[];
  apps: AppExportSource[];
  workflows: WorkflowExportSource[];
  tools: Map<string, ToolRef>;
};

export function assembleToolExport(payload: ToolPayload): ExportDocument {
  const used = new Set<string>();
  const ref = slugFor(payload.name, used);
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    primary: { kind: "tool", ref },
    items: [{ ref, kind: "tool", payload }],
    edges: [],
    warnings: [],
  };
}

/** One file. `bundle` keeps owned dependencies that were passed in. Others become external links. */
export function assembleBundle(
  sources: ExportSources,
  primary: { kind: ItemKind; id: string },
  bundle: boolean,
): ExportDocument | { error: string } {
  const included = includedIds(sources, primary, bundle);
  if ("error" in included) return included;
  const used = new Set<string>();
  const agentRefs = new Map<string, string>();
  const appRefs = new Map<string, string>();
  const workflowRefs = new Map<string, string>();
  for (const agent of sources.agents) {
    if (included.agents.has(agent.id)) agentRefs.set(agent.id, slugFor(agent.name, used));
  }
  for (const app of sources.apps) {
    if (included.apps.has(app.id)) appRefs.set(app.id, slugFor(app.name, used));
  }
  for (const workflow of sources.workflows) {
    if (included.workflows.has(workflow.id)) workflowRefs.set(workflow.id, slugFor(workflow.name, used));
  }
  const warnings: string[] = [];
  const idTokens = new Map<string, string>();
  for (const [id, ref] of agentRefs) idTokens.set(id, refToken("agent", ref));
  for (const [id, ref] of workflowRefs) idTokens.set(id, refToken("workflow", ref));

  const items: ExportItem[] = [];
  for (const agent of sources.agents) {
    const ref = agentRefs.get(agent.id);
    if (!ref) continue;
    items.push({
      ref,
      kind: "agent",
      payload: {
        name: agent.name,
        instructions: agent.instructions,
        provider: agent.provider,
        model: agent.model,
        sharing: agent.sharing,
        calls: agent.calls,
        ...(agent.files && agent.files.length > 0 ? { files: agent.files } : {}),
        schema: schemaForExport(agent.name, agent.schema, warnings),
      },
    });
  }
  for (const app of sources.apps) {
    const ref = appRefs.get(app.id);
    if (!ref) continue;
    items.push({
      ref,
      kind: "app",
      payload: {
        name: app.name,
        source: replaceIds(app.source, idTokens),
        inputSchema: app.inputSchema,
        provider: app.provider,
        model: app.model,
      },
    });
  }
  const stepCtx: PortableContext = { agentRefs, workflowRefs, tools: sources.tools, warnings };
  for (const workflow of sources.workflows) {
    const ref = workflowRefs.get(workflow.id);
    if (!ref) continue;
    items.push({
      ref,
      kind: "workflow",
      payload: {
        name: workflow.name,
        description: workflow.description,
        inputSchema: workflow.inputSchema,
        outputMap: workflow.outputMap,
        enabled: workflow.enabled,
        steps: portableSteps(workflow.steps, stepCtx),
      },
    });
  }

  const edges: ExportEdge[] = [];
  for (const agent of sources.agents) {
    const from = agentRefs.get(agent.id);
    if (!from) continue;
    pushGrants(edges, warnings, from, agent.name, agent.toolKeys, agent.agents, agent.workflowIds, sources.tools, agentRefs, workflowRefs);
  }
  for (const app of sources.apps) {
    const from = appRefs.get(app.id);
    if (!from) continue;
    pushGrants(edges, warnings, from, app.name, app.toolKeys, app.agents, app.workflowIds, sources.tools, agentRefs, workflowRefs);
  }

  const primaryRef =
    primary.kind === "agent"
      ? agentRefs.get(primary.id)
      : primary.kind === "app"
        ? appRefs.get(primary.id)
        : primary.kind === "workflow"
          ? workflowRefs.get(primary.id)
          : undefined;
  if (!primaryRef) return { error: "That item was not found." };
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    primary: { kind: primary.kind, ref: primaryRef },
    items,
    edges,
    warnings,
  };
}

type PortableContext = {
  agentRefs: ReadonlyMap<string, string>;
  workflowRefs: ReadonlyMap<string, string>;
  tools: ReadonlyMap<string, ToolRef>;
  warnings: string[];
};

export function portableSteps(steps: readonly WorkflowStepDef[], ctx: PortableContext): PortableStep[] {
  const out: PortableStep[] = [];
  for (const step of steps) {
    if (typeof step.foreachItems === "string") {
      const foreachSteps = portableSteps(step.foreachSteps ?? [], ctx);
      if (foreachSteps.length === 0) {
        ctx.warnings.push(`Left out ${step.name} because its steps could not be exported.`);
        continue;
      }
      out.push({ id: step.id, name: step.name, args: {}, retries: 0, foreachItems: step.foreachItems, foreachSteps });
      continue;
    }
    if (typeof step.sleepMs === "string") {
      out.push({ id: step.id, name: step.name, args: {}, retries: 0, sleepMs: step.sleepMs });
      continue;
    }
    const args = substituteIds(step.args, tokenMap(ctx));
    if (step.workflowId) {
      const ref = ctx.workflowRefs.get(step.workflowId);
      if (!ref) {
        ctx.warnings.push(`Left out ${step.name} because that workflow is not in this file.`);
        continue;
      }
      out.push({ id: step.id, name: step.name, args, retries: step.retries, workflowRef: ref });
      continue;
    }
    if (step.agentId) {
      const ref = ctx.agentRefs.get(step.agentId);
      if (!ref) {
        ctx.warnings.push(`Left out ${step.name} because that agent is not in this file.`);
        continue;
      }
      out.push({
        id: step.id,
        name: step.name,
        args,
        retries: step.retries,
        agentRef: ref,
        callName: step.callName ?? "",
        ...(step.callKind === "files" ? { callKind: "files" as const } : {}),
      });
      continue;
    }
    const tool = ctx.tools.get(step.toolKey);
    if (!tool) {
      ctx.warnings.push(`Left out ${step.name} because its tool could not be named.`);
      continue;
    }
    out.push({ id: step.id, name: step.name, args, retries: step.retries, tool });
  }
  return out;
}

function schemaForExport(name: string, statements: readonly string[], warnings: string[]): string[] {
  const schema: string[] = [];
  let dropped = 0;
  for (const statement of statements) {
    const accepted = acceptedSchema([statement]);
    if ("error" in accepted) {
      dropped += 1;
      continue;
    }
    if (accepted.length === 0) continue;
    if (schema.length >= 40) {
      dropped += 1;
      continue;
    }
    const sql = accepted[0];
    if (sql) schema.push(sql);
  }
  if (dropped > 0) warnings.push(`${name} left out schema this file cannot recreate.`);
  return schema;
}

function tokenMap(ctx: PortableContext): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const [id, ref] of ctx.agentRefs) tokens.set(id, refToken("agent", ref));
  for (const [id, ref] of ctx.workflowRefs) tokens.set(id, refToken("workflow", ref));
  return tokens;
}

function substituteIds(value: unknown, tokens: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") return replaceIds(value, tokens);
  if (Array.isArray(value)) return value.map((item) => substituteIds(item, tokens));
  if (value && typeof value === "object") {
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) next[key] = substituteIds(item, tokens);
    return next;
  }
  return value;
}

function pushGrants(
  edges: ExportEdge[],
  warnings: string[],
  from: string,
  label: string,
  toolKeys: readonly string[],
  agents: readonly AgentGrantSource[],
  workflowIds: readonly string[],
  tools: ReadonlyMap<string, ToolRef>,
  agentRefs: ReadonlyMap<string, string>,
  workflowRefs: ReadonlyMap<string, string>,
): void {
  for (const key of toolKeys) {
    const tool = tools.get(key);
    if (!tool) {
      warnings.push(`${label} uses a tool that could not be named.`);
      continue;
    }
    edges.push({ from, rel: "tool", tool });
  }
  for (const agent of agents) {
    if (!agent.plainLanguage && agent.calls.length === 0) continue;
    const to = agentRefs.get(agent.id);
    if (!to) {
      warnings.push(`${label} calls an agent that is not in this file.`);
      edges.push({
        from,
        rel: "agent",
        to: agent.id,
        plainLanguage: agent.plainLanguage,
        calls: agent.calls,
        external: true,
      });
      continue;
    }
    edges.push({
      from,
      rel: "agent",
      to,
      plainLanguage: agent.plainLanguage,
      calls: agent.calls,
      ...(agent.fileCalls && agent.fileCalls.length > 0 ? { fileCalls: agent.fileCalls } : {}),
    });
  }
  for (const id of workflowIds) {
    const to = workflowRefs.get(id);
    if (!to) {
      warnings.push(`${label} calls a workflow that is not in this file.`);
      edges.push({ from, rel: "workflow", to: id, external: true });
      continue;
    }
    edges.push({ from, rel: "workflow", to });
  }
}

function includedIds(
  sources: ExportSources,
  primary: { kind: ItemKind; id: string },
  bundle: boolean,
): { agents: Set<string>; apps: Set<string>; workflows: Set<string> } | { error: string } {
  const agents = new Map(sources.agents.map((agent) => [agent.id, agent]));
  const apps = new Map(sources.apps.map((app) => [app.id, app]));
  const workflows = new Map(sources.workflows.map((workflow) => [workflow.id, workflow]));
  const present =
    primary.kind === "agent"
      ? agents.has(primary.id)
      : primary.kind === "app"
        ? apps.has(primary.id)
        : primary.kind === "workflow"
          ? workflows.has(primary.id)
          : false;
  if (!present) return { error: "That item was not found." };
  const keep = { agents: new Set<string>(), apps: new Set<string>(), workflows: new Set<string>() };
  const queue: { kind: ItemKind; id: string }[] = [primary];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const next = queue.shift()!;
    const key = `${next.kind}:${next.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (next.kind === "agent") {
      const agent = agents.get(next.id);
      if (!agent) continue;
      keep.agents.add(agent.id);
      if (!bundle) continue;
      for (const grant of agent.agents) queue.push({ kind: "agent", id: grant.id });
      for (const id of agent.workflowIds) queue.push({ kind: "workflow", id });
      continue;
    }
    if (next.kind === "app") {
      const app = apps.get(next.id);
      if (!app) continue;
      keep.apps.add(app.id);
      if (!bundle) continue;
      for (const grant of app.agents) queue.push({ kind: "agent", id: grant.id });
      for (const id of app.workflowIds) queue.push({ kind: "workflow", id });
      continue;
    }
    const workflow = workflows.get(next.id);
    if (!workflow) continue;
    keep.workflows.add(workflow.id);
    if (!bundle) continue;
    for (const id of workflowAgentIds(workflow.steps)) queue.push({ kind: "agent", id });
    for (const id of workflowCallIdsLocal(workflow.steps)) queue.push({ kind: "workflow", id });
  }
  return keep;
}

function workflowAgentIds(steps: readonly WorkflowStepDef[]): string[] {
  const ids: string[] = [];
  for (const step of steps) {
    if (step.agentId) ids.push(step.agentId);
    if (step.foreachSteps) ids.push(...workflowAgentIds(step.foreachSteps));
  }
  return ids;
}

function workflowCallIdsLocal(steps: readonly WorkflowStepDef[]): string[] {
  const ids: string[] = [];
  for (const step of steps) {
    if (step.workflowId) ids.push(step.workflowId);
    if (step.foreachSteps) ids.push(...workflowCallIdsLocal(step.foreachSteps));
  }
  return ids;
}

/** Callees first. A cycle is refused. */
export function orderWorkflowRefs(items: readonly ExportItem[]): string[] | { error: string } {
  const workflows = items.filter((item): item is Extract<ExportItem, { kind: "workflow" }> => item.kind === "workflow");
  const refs = new Set(workflows.map((item) => item.ref));
  const dependents = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const ref of refs) {
    dependents.set(ref, []);
    indegree.set(ref, 0);
  }
  for (const item of workflows) {
    const callees = new Set(portableWorkflowRefs(item.payload.steps).filter((ref) => refs.has(ref) && ref !== item.ref));
    if (portableWorkflowRefs(item.payload.steps).includes(item.ref)) {
      return { error: "A workflow cannot call itself, including through another workflow." };
    }
    indegree.set(item.ref, callees.size);
    for (const callee of callees) dependents.get(callee)?.push(item.ref);
  }
  const queue = [...refs].filter((ref) => indegree.get(ref) === 0);
  const ordered: string[] = [];
  while (queue.length > 0) {
    const ref = queue.shift()!;
    ordered.push(ref);
    for (const caller of dependents.get(ref) ?? []) {
      const next = (indegree.get(caller) ?? 1) - 1;
      indegree.set(caller, next);
      if (next === 0) queue.push(caller);
    }
  }
  if (ordered.length !== refs.size) {
    return { error: "A workflow cannot call itself, including through another workflow." };
  }
  return ordered;
}

export function portableWorkflowRefs(steps: readonly PortableStep[]): string[] {
  const refs: string[] = [];
  for (const step of steps) {
    if (step.workflowRef) refs.push(step.workflowRef);
    if (step.foreachSteps) refs.push(...portableWorkflowRefs(step.foreachSteps));
  }
  return refs;
}
