import { findOffer, type LlmModelRef } from "../../llm-providers.ts";
import { editingForUser, sectionsForUser } from "../access/groups-db.ts";
import { writeAgentDbCalls } from "../agents/agent-db-call-db.ts";
import { writeAgentFileCalls } from "../agents/agent-file-call-db.ts";
import { saveAgentCallableChoices } from "../agents/agent-callables.ts";
import { readAgentPrompt, resolveStoredAgentModel } from "../agents/agent-settings.ts";
import { agentStub, deleteOwnedAgent, ensureAgentChat } from "../agents/agent-stub.ts";
import { createAgent, updateAgentForOwner } from "../agents/agents-db.ts";
import { userIsAdmin } from "../auth/auth.ts";
import { compileInterfaceSource } from "../apps/app-compile.ts";
import { saveInterfaceAgentChoices, saveInterfaceToolChoices } from "../apps/app-focus.ts";
import { planVersionTurn } from "../apps/app-versions.ts";
import { commitInterfaceTurn, deleteApp, insertInterface, listAppVersions } from "../apps/apps-db.ts";
import { readAppModel, readLlmOffers } from "../llm/llm-config.ts";
import { callableToolKeysForUser, loadToolCatalog, saveAgentTools } from "../tools/tools.ts";
import { workflowStepsError } from "../workflows/database-steps.ts";
import { saveAgentWorkflowChoices, saveAppWorkflowChoices } from "../workflows/grants.ts";
import { readSteps } from "../workflows/steps.ts";
import { materializeSteps } from "./portable-steps.ts";
import { deleteWorkflow, insertWorkflow, updateWorkflow } from "../workflows/store.ts";
import { orderWorkflowRefs } from "./bundle.ts";
import {
  substituteRefTokens,
  type ExportDocument,
  type ExportItem,
  type ItemKind,
  type PortableStep,
  type ToolRef,
} from "./format.ts";
import { importProvider } from "../llm/provider-import.ts";
import { createImportedTool, rollbackImportedTool, toolExportItem } from "./create-imported-tool.ts";
import { resolveToolRef, toolCandidates, type ToolCandidate } from "./tool-resolve.ts";

export type ImportedItem = {
  kind: ItemKind;
  id: string;
  name: string;
  ref: string;
};

export type ImportResult = {
  primary: ImportedItem;
  created: ImportedItem[];
  warnings: string[];
};

type Created = { kind: ItemKind; id: string };

export async function importBundle(
  env: Env,
  user: { id: string; email: string },
  doc: ExportDocument,
  options: { dryRun?: boolean } = {},
): Promise<ImportResult | { error: string }> {
  if (doc.primary.kind === "provider" || doc.items.some((item) => item.kind === "provider")) {
    return importProvider(env, user, doc, options);
  }
  if (doc.primary.kind === "tool") {
    return importToolBundle(env, user, doc, options);
  }
  if (doc.items.filter((item) => item.kind === "app").length > 1) return { error: "Import one app at a time." };
  const closed = await editingError(env, user, new Set(doc.items.map((item) => item.kind)));
  if (closed) return { error: closed };
  const warnings = [...doc.warnings];
  const tools = toolCandidates(await loadToolCatalog(env));
  const toolKeys = resolveTools(doc, tools, warnings);
  const order = orderWorkflowRefs(doc.items);
  if ("error" in order) return order;
  if (options.dryRun) {
    const created = doc.items.map((item) => ({
      kind: item.kind,
      id: "",
      name: item.payload.name,
      ref: item.ref,
    }));
    const primary = created.find((item) => item.ref === doc.primary.ref && item.kind === doc.primary.kind);
    if (!primary) return { error: "The export is missing its main item." };
    return { primary, created, warnings };
  }

  const created: Created[] = [];
  try {
    const agentIds = new Map<string, string>();
    const workflowIds = new Map<string, string>();
    const names = new Map<string, string>();
    const failed = await createAgents(env, user.id, doc, warnings, created, agentIds, names);
    if (failed) {
      await rollback(env, user.id, created);
      return failed;
    }
    const allowed = await callableToolKeysForUser(env, user.id);
    const workflowsFailed = await createWorkflows(
      env,
      user.id,
      doc,
      order,
      agentIds,
      workflowIds,
      toolKeys,
      allowed,
      warnings,
      created,
      names,
    );
    if (workflowsFailed) {
      await rollback(env, user.id, created);
      return workflowsFailed;
    }
    const app = await createApp(env, user.id, doc, agentIds, workflowIds, warnings, created, names);
    if (app && "error" in app) {
      await rollback(env, user.id, created);
      return app;
    }
    await wireGrants(env, user.id, doc, agentIds, workflowIds, toolKeys, app?.id ?? "", app?.ref ?? "", warnings);
    for (const item of doc.items) {
      if (item.kind !== "workflow" || item.payload.enabled) continue;
      const id = workflowIds.get(item.ref);
      if (!id) continue;
      const updated = await updateWorkflow(env, user.id, id, { enabled: false });
      if (!updated || "error" in updated) {
        await rollback(env, user.id, created);
        return { error: updated && "error" in updated ? updated.error : "The workflow could not be saved." };
      }
    }
    const listed = doc.items.map((item) => ({
      kind: item.kind,
      id: storedId(item, agentIds, workflowIds, app?.ref ?? "", app?.id ?? ""),
      name: names.get(item.ref) ?? item.payload.name,
      ref: item.ref,
    }));
    const primary = listed.find((item) => item.ref === doc.primary.ref && item.kind === doc.primary.kind);
    if (!primary?.id) {
      await rollback(env, user.id, created);
      return { error: "The export is missing its main item." };
    }
    return { primary, created: listed, warnings };
  } catch {
    await rollback(env, user.id, created);
    return { error: "The import could not be finished." };
  }
}

async function createAgents(
  env: Env,
  userId: string,
  doc: ExportDocument,
  warnings: string[],
  created: Created[],
  agentIds: Map<string, string>,
  names: Map<string, string>,
): Promise<{ error: string } | null> {
  for (const item of doc.items) {
    if (item.kind !== "agent") continue;
    const model = await chooseModel(env, item.payload.provider, item.payload.model, "agent", item.payload.name, warnings);
    const instructions = item.payload.instructions.trim() || (await readAgentPrompt(env));
    const agent = await createAgent(env, userId, item.payload.name, instructions, model.provider, model.model);
    created.push({ kind: "agent", id: agent.id });
    await ensureAgentChat(env, userId, agent.id);
    if (item.payload.schema.length > 0) {
      await (await agentStub(env, userId, agent.id)).applyMissingSchema(item.payload.schema);
    }
    await writeAgentDbCalls(env, agent.id, item.payload.calls);
    if (item.payload.files && item.payload.files.length > 0) {
      await writeAgentFileCalls(env, agent.id, item.payload.files);
    }
    if (item.payload.sharing === "personal") {
      const updated = await updateAgentForOwner(env, userId, agent.id, { sharing: "personal" });
      if (!updated || "error" in updated) {
        return { error: updated && "error" in updated ? updated.error : "The agent could not be created." };
      }
    }
    agentIds.set(item.ref, agent.id);
    names.set(item.ref, agent.name);
  }
  return null;
}

async function createWorkflows(
  env: Env,
  userId: string,
  doc: ExportDocument,
  order: string[],
  agentIds: ReadonlyMap<string, string>,
  workflowIds: Map<string, string>,
  toolKeys: ReadonlyMap<string, string>,
  allowed: Set<string>,
  warnings: string[],
  created: Created[],
  names: Map<string, string>,
): Promise<{ error: string } | null> {
  for (const ref of order) {
    const item = doc.items.find((entry) => entry.kind === "workflow" && entry.ref === ref);
    if (!item || item.kind !== "workflow") continue;
    const steps = materializeSteps(item.payload.steps, agentIds, workflowIds, toolKeys, warnings);
    const read = readSteps(steps);
    if ("error" in read) return read;
    const invalid = await workflowStepsError(env, userId, read, allowed, null);
    if (invalid) return { error: invalid };
    const workflow = await insertWorkflow(env, userId, {
      name: item.payload.name,
      description: item.payload.description,
      inputSchema: item.payload.inputSchema || "{}",
      outputMap: item.payload.outputMap,
      steps: read,
    });
    created.push({ kind: "workflow", id: workflow.id });
    workflowIds.set(item.ref, workflow.id);
    names.set(item.ref, workflow.name);
  }
  return null;
}

async function createApp(
  env: Env,
  userId: string,
  doc: ExportDocument,
  agentIds: ReadonlyMap<string, string>,
  workflowIds: ReadonlyMap<string, string>,
  warnings: string[],
  created: Created[],
  names: Map<string, string>,
): Promise<{ id: string; ref: string } | { error: string } | null> {
  const item = doc.items.find((entry) => entry.kind === "app");
  if (!item || item.kind !== "app") return null;
  const model = await chooseModel(env, item.payload.provider, item.payload.model, "app", item.payload.name, warnings);
  const source = substituteRefTokens(item.payload.source, (kind, ref) => {
    if (kind === "agent") return agentIds.get(ref) ?? null;
    return workflowIds.get(ref) ?? null;
  });
  const app = await insertInterface(env, userId, {
    name: item.payload.name,
    prompt: "",
    html: "",
    css: "",
    js: "",
    provider: model.provider,
    model: model.model,
  });
  created.push({ kind: "app", id: app.id });
  if (source.trim()) {
    const compiled = compileInterfaceSource(source);
    if ("error" in compiled) return compiled;
    const versions = await listAppVersions(env, app.id);
    const plan = planVersionTurn(versions, app.headVersionId, app.source, true);
    const committed = await commitInterfaceTurn(env, userId, app, {
      userContent: "Imported.",
      assistantContent: "Saved.",
      changed: true,
      source,
      compiled: compiled.compiled,
      provider: model.provider,
      model: model.model,
      priorSource: app.source,
      inputSchema: item.payload.inputSchema,
      versions,
      dropFromMessageId: plan.dropFromMessageId,
      dropVersionIds: plan.dropVersionIds,
      snapshotPriorSource: plan.snapshotPriorSource,
      rewind: null,
    });
    if (!committed) return { error: "The app could not be created." };
  }
  names.set(item.ref, app.name);
  return { id: app.id, ref: item.ref };
}

async function wireGrants(
  env: Env,
  userId: string,
  doc: ExportDocument,
  agentIds: ReadonlyMap<string, string>,
  workflowIds: ReadonlyMap<string, string>,
  toolKeys: ReadonlyMap<string, string>,
  appId: string,
  appRef: string,
  warnings: string[],
): Promise<void> {
  for (const item of doc.items) {
    if (item.kind !== "agent") continue;
    const agentId = agentIds.get(item.ref);
    if (!agentId) continue;
    const toolSelection = keysFor(doc, item.ref, toolKeys);
    if (toolSelection.length > 0) await saveAgentTools(env, agentId, toolSelection, userId);
    const grants = agentGrantsFor(doc, item.ref, agentIds, warnings);
    if (grants.length > 0) await saveAgentCallableChoices(env, userId, agentId, grants);
    const flows = workflowGrantsFor(doc, item.ref, workflowIds, warnings);
    if (flows.length > 0) await saveAgentWorkflowChoices(env, userId, agentId, flows);
  }
  if (!appId) return;
  const toolSelection = keysFor(doc, appRef, toolKeys);
  if (toolSelection.length > 0) await saveInterfaceToolChoices(env, userId, appId, toolSelection);
  const grants = agentGrantsFor(doc, appRef, agentIds, warnings);
  if (grants.length > 0) await saveInterfaceAgentChoices(env, userId, appId, grants);
  const flows = workflowGrantsFor(doc, appRef, workflowIds, warnings);
  if (flows.length > 0) await saveAppWorkflowChoices(env, userId, appId, flows);
}

function storedId(
  item: ExportItem,
  agentIds: ReadonlyMap<string, string>,
  workflowIds: ReadonlyMap<string, string>,
  appRef: string,
  appId: string,
): string {
  if (item.kind === "agent") return agentIds.get(item.ref) ?? "";
  if (item.kind === "workflow") return workflowIds.get(item.ref) ?? "";
  return item.ref === appRef ? appId : "";
}

async function rollback(env: Env, userId: string, created: readonly Created[]): Promise<void> {
  for (const item of [...created].reverse()) {
    try {
      if (item.kind === "app") await deleteApp(env, userId, item.id);
      else if (item.kind === "workflow") await deleteWorkflow(env, userId, item.id);
      else if (item.kind === "tool") await rollbackImportedTool(env, item.id);
      else if (item.kind === "agent") await deleteOwnedAgent(env, userId, item.id);
    } catch {
      // Keep removing the rest of this import.
    }
  }
}

async function importToolBundle(
  env: Env,
  user: { id: string; email: string },
  doc: ExportDocument,
  options: { dryRun?: boolean } = {},
): Promise<ImportResult | { error: string }> {
  const closed = await editingError(env, user, new Set(["tool"]));
  if (closed) return { error: closed };
  const payload = toolExportItem(doc);
  if ("error" in payload) return payload;
  const ref = doc.primary.ref;
  const warnings = [...doc.warnings];
  if (options.dryRun) {
    return {
      primary: { kind: "tool", id: "", name: payload.name, ref },
      created: [{ kind: "tool", id: "", name: payload.name, ref }],
      warnings,
    };
  }
  const created = await createImportedTool(env, payload);
  if ("error" in created) return created;
  if (created.name !== payload.name.trim()) {
    warnings.push(`Saved as ${created.name} because a tool with that name already exists here.`);
  }
  return {
    primary: { kind: "tool", id: created.key, name: created.name, ref },
    created: [{ kind: "tool", id: created.key, name: created.name, ref }],
    warnings,
  };
}

function resolveTools(doc: ExportDocument, tools: readonly ToolCandidate[], warnings: string[]): Map<string, string> {
  const resolved = new Map<string, string>();
  for (const ref of toolRefsIn(doc)) {
    const id = toolIdentity(ref);
    if (resolved.has(id)) continue;
    const match = resolveToolRef(ref, tools);
    if ("key" in match) {
      resolved.set(id, match.key);
      continue;
    }
    warnings.push(
      "ambiguous" in match
        ? `${ref.name} matches more than one enabled tool, so it was left off.`
        : `${ref.name} is not an enabled tool here, so it was left off.`,
    );
  }
  return resolved;
}

function toolRefsIn(doc: ExportDocument): ToolRef[] {
  const refs: ToolRef[] = [];
  for (const edge of doc.edges) {
    if (edge.rel === "tool") refs.push(edge.tool);
  }
  for (const item of doc.items) {
    if (item.kind === "workflow") refs.push(...toolsInSteps(item.payload.steps));
  }
  return refs;
}

function toolsInSteps(steps: readonly PortableStep[]): ToolRef[] {
  const refs: ToolRef[] = [];
  for (const step of steps) {
    if (step.tool) refs.push(step.tool);
    if (step.foreachSteps) refs.push(...toolsInSteps(step.foreachSteps));
  }
  return refs;
}

function toolIdentity(ref: ToolRef): string {
  return `${ref.pluginKey}\n${ref.name}`;
}

function keysFor(doc: ExportDocument, ref: string, toolKeys: ReadonlyMap<string, string>): string[] {
  const keys: string[] = [];
  for (const edge of doc.edges) {
    if (edge.from !== ref || edge.rel !== "tool") continue;
    const key = toolKeys.get(toolIdentity(edge.tool));
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

function agentGrantsFor(
  doc: ExportDocument,
  ref: string,
  agentIds: ReadonlyMap<string, string>,
  warnings: string[],
): { id: string; plainLanguage: boolean; calls: string[]; fileCalls?: string[] }[] {
  const grants: { id: string; plainLanguage: boolean; calls: string[]; fileCalls?: string[] }[] = [];
  for (const edge of doc.edges) {
    if (edge.from !== ref || edge.rel !== "agent") continue;
    if (edge.external) {
      warnings.push("An agent link was left off because that agent is not in this file.");
      continue;
    }
    const id = agentIds.get(edge.to);
    if (!id) {
      warnings.push("An agent link was left off because that agent is not in this file.");
      continue;
    }
    const target = doc.items.find((item) => item.kind === "agent" && item.ref === edge.to);
    const enabled = new Set(
      target && target.kind === "agent" ? target.payload.calls.filter((call) => call.enabled).map((call) => call.name) : [],
    );
    const enabledFiles = new Set(
      target && target.kind === "agent"
        ? (target.payload.files ?? []).filter((call) => call.enabled).map((call) => call.name)
        : [],
    );
    const calls = edge.calls.filter((name) => {
      if (enabled.has(name)) return true;
      warnings.push(`${name} was left off because that database call is not on.`);
      return false;
    });
    const fileCalls = (edge.fileCalls ?? []).filter((name) => {
      if (enabledFiles.has(name)) return true;
      warnings.push(`${name} was left off because that file call is not on.`);
      return false;
    });
    if (!edge.plainLanguage && calls.length === 0 && fileCalls.length === 0) continue;
    grants.push({ id, plainLanguage: edge.plainLanguage, calls, ...(fileCalls.length > 0 ? { fileCalls } : {}) });
  }
  return grants;
}

function workflowGrantsFor(
  doc: ExportDocument,
  ref: string,
  workflowIds: ReadonlyMap<string, string>,
  warnings: string[],
): string[] {
  const ids: string[] = [];
  for (const edge of doc.edges) {
    if (edge.from !== ref || edge.rel !== "workflow") continue;
    if (edge.external) {
      warnings.push("A workflow link was left off because that workflow is not in this file.");
      continue;
    }
    const id = workflowIds.get(edge.to);
    if (!id) {
      warnings.push("A workflow link was left off because that workflow is not in this file.");
      continue;
    }
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

async function chooseModel(
  env: Env,
  provider: string,
  model: string,
  kind: "app" | "agent",
  label: string,
  warnings: string[],
): Promise<LlmModelRef> {
  const offers = await readLlmOffers(env);
  if (provider && model) {
    const found = findOffer(offers, provider, model);
    if (found) return found;
    warnings.push(`${label} uses the default model because ${provider} / ${model} is not offered here.`);
  }
  if (kind === "app") {
    const saved = await readAppModel(env);
    if (saved && findOffer(offers, saved.provider, saved.model)) return saved;
  }
  return resolveStoredAgentModel(env);
}

async function editingError(
  env: Env,
  user: { id: string; email: string },
  kinds: ReadonlySet<ItemKind>,
): Promise<string | null> {
  const admin = userIsAdmin(env, user.email);
  const [sections, editing] = await Promise.all([
    sectionsForUser(env, user.id, admin),
    editingForUser(env, user.id, admin),
  ]);
  for (const kind of kinds) {
    const section =
      kind === "app"
        ? "apps"
        : kind === "agent"
          ? "agents"
          : kind === "tool"
            ? "tools"
            : kind === "provider"
              ? "models"
              : "workflows";
    if (!sections.includes(section)) return "This section is not open to you.";
    if (!editing.includes(section)) return "Editing is not open for this section.";
  }
  return null;
}
