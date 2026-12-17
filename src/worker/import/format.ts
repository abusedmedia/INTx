import { normalizeProviderBaseUrl, normalizeProviderSecretName } from "../../llm-custom-provider.ts";
import {
  isLlmProviderId,
  normalizeAllowedModels,
  normalizeCustomModels,
  type LlmAllowedModel,
  type LlmAllowedModelInput,
  type LlmProviderId,
} from "../../llm-providers.ts";
import { readAgentDbCallsInput, type AgentDbCall } from "../agents/agent-db-call.ts";
import { readAgentFileCallsInput, type AgentFileCall } from "../agents/agent-file-call.ts";
import { agentSharing, type AgentSharing } from "../agents/agent-sharing.ts";
import { reservedIdent } from "../agents/agent-store.ts";
import { MAX_AGENT_INSTRUCTIONS } from "../agents/agents-defaults.ts";
import { normalizeInterfaceName } from "../apps/app-source.ts";
import { isToolKey } from "../../tools/select.ts";
import { MAX_CRAFTED_CODE, MAX_CRAFTED_DESCRIPTION, MAX_CRAFTED_NAME } from "../tools/crafted-source.ts";
import { isPresetName } from "../tools/tool-preset.ts";
import { CACHE_TTL_DEFAULT, normalizeCacheSettings } from "../tools/tool-cache.ts";
import { MAX_SIDEBAR_FOLDER } from "../shell/sidebar-placement.ts";
import { MAX_WORKFLOW_DESCRIPTION, MAX_WORKFLOW_NAME } from "../workflows/steps.ts";

export const EXPORT_FORMAT = "intx.export";
export const EXPORT_VERSION = 1;
/** Code tools have no instance plugin. Import matches them by this key and the tool name. */
export const CODE_PLUGIN_KEY = "code";
export const MAX_EXPORT_CHARS = 2_000_000;

export type ItemKind = "app" | "agent" | "workflow" | "tool" | "provider";

export type ToolRef = {
  pluginKey: string;
  name: string;
};

export type AgentPayload = {
  name: string;
  instructions: string;
  provider: string;
  model: string;
  sharing: AgentSharing;
  calls: AgentDbCall[];
  files?: AgentFileCall[];
  schema: string[];
};

export type AppPayload = {
  name: string;
  source: string;
  inputSchema: string;
  provider: string;
  model: string;
};

export type PortableStep = {
  id: string;
  name: string;
  args: unknown;
  retries: number;
  sleepMs?: string;
  foreachItems?: string;
  foreachSteps?: PortableStep[];
  tool?: ToolRef;
  agentRef?: string;
  callName?: string;
  callKind?: "files";
  workflowRef?: string;
};

export type WorkflowPayload = {
  name: string;
  description: string;
  inputSchema: string;
  outputMap: string;
  enabled: boolean;
  steps: PortableStep[];
};

export type ToolExportPreset = {
  name: string;
  enabled: boolean;
  description: string;
  inputSchema: string;
  fixedPayload: string;
};

export type ToolInstancePayload = {
  kind: "instance";
  name: string;
  description: string;
  pluginKey: string;
  settings: Record<string, unknown>;
  folder: string;
  starred: boolean;
  enabled: boolean;
  followup: string | null;
  presets: ToolExportPreset[];
  cacheEnabled?: boolean;
  cacheTtlSeconds?: number;
};

export type ToolCodePayload = {
  kind: "code";
  name: string;
  description: string;
  parameters: unknown;
  code: string;
  secrets: string[];
  folder: string;
  starred: boolean;
  enabled: boolean;
  cacheEnabled?: boolean;
  cacheTtlSeconds?: number;
};

export type ToolPayload = ToolInstancePayload | ToolCodePayload;

export type ProviderPayload = {
  name: string;
  builtinId: LlmProviderId | null;
  baseUrl: string;
  secretName: string;
  models: LlmAllowedModel[];
};

export type ExportItem =
  | { ref: string; kind: "agent"; payload: AgentPayload }
  | { ref: string; kind: "app"; payload: AppPayload }
  | { ref: string; kind: "workflow"; payload: WorkflowPayload }
  | { ref: string; kind: "tool"; payload: ToolPayload }
  | { ref: string; kind: "provider"; payload: ProviderPayload };

export type ExportEdge =
  | { from: string; rel: "tool"; tool: ToolRef }
  | {
      from: string;
      rel: "agent";
      to: string;
      plainLanguage: boolean;
      calls: string[];
      fileCalls?: string[];
      external?: boolean;
    }
  | { from: string; rel: "workflow"; to: string; external?: boolean };

export type ExportDocument = {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  primary: { kind: ItemKind; ref: string };
  items: ExportItem[];
  edges: ExportEdge[];
  warnings: string[];
  template?: unknown;
};

const CREATE_NAME =
  /^\s*create\s+(?:unique\s+)?(?:table|index)\s+(?:if\s+not\s+exists\s+)?(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][\w]*))/i;
const REF_TOKEN = /__INTX_REF_(agent|workflow):([a-z0-9]+(?:-[a-z0-9]+)*)__/g;

export function refToken(kind: "agent" | "workflow", ref: string): string {
  return `__INTX_REF_${kind}:${ref}__`;
}

export function slugFor(name: string, used: Set<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "item";
  let slug = base;
  let n = 2;
  while (used.has(slug)) {
    slug = `${base.slice(0, 40)}-${n}`;
    n += 1;
  }
  used.add(slug);
  return slug;
}

export function substituteRefTokens(
  text: string,
  lookup: (kind: "agent" | "workflow", ref: string) => string | null,
): string {
  return text.replace(REF_TOKEN, (full, kind: "agent" | "workflow", ref: string) => lookup(kind, ref) ?? full);
}

export function replaceIds(text: string, ids: ReadonlyMap<string, string>): string {
  let next = text;
  const ordered = [...ids.entries()].sort((left, right) => right[0].length - left[0].length);
  for (const [id, token] of ordered) {
    if (id && next.includes(id)) next = next.split(id).join(token);
  }
  return next;
}

/** CREATE TABLE and CREATE INDEX only. One statement each. Reserved names are refused. */
export function acceptedSchema(value: unknown): string[] | { error: string } {
  if (!Array.isArray(value)) return { error: "Send the database schema as a list." };
  if (value.length > 40) return { error: "Use at most 40 schema statements." };
  const statements: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return { error: "Each schema statement must be text." };
    const sql = item.trim().replace(/;+\s*$/, "");
    if (!sql) continue;
    if (sql.includes(";")) return { error: "Each schema statement is one CREATE." };
    const match = sql.match(CREATE_NAME);
    if (!match) return { error: "Schema must be CREATE TABLE or CREATE INDEX." };
    const name = match[1] || match[2] || match[3] || match[4] || "";
    if (!name || reservedIdent(name)) return { error: "That table name is reserved." };
    statements.push(sql);
  }
  return statements;
}

export function parseExportDocument(value: unknown): ExportDocument | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Send an INTx export file." };
  const body = value as Record<string, unknown>;
  if (body.format !== EXPORT_FORMAT) return { error: "This file is not an INTx export." };
  if (body.version !== EXPORT_VERSION) return { error: "This export version is not supported." };
  const primary = readPrimary(body.primary);
  if ("error" in primary) return primary;
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) {
    return { error: "The export needs its items." };
  }
  const items: ExportItem[] = [];
  const refs = new Set<string>();
  for (const item of body.items) {
    const read = readItem(item);
    if ("error" in read) return read;
    if (refs.has(read.item.ref)) return { error: "Each item needs its own name in the file." };
    refs.add(read.item.ref);
    items.push(read.item);
  }
  if (!items.some((item) => item.ref === primary.primary.ref && item.kind === primary.primary.kind)) {
    return { error: "The export is missing its main item." };
  }
  if (!Array.isArray(body.edges) || body.edges.length > 500) return { error: "The export links are not valid." };
  const edges: ExportEdge[] = [];
  for (const edge of body.edges) {
    const read = readEdge(edge, refs);
    if ("error" in read) return read;
    edges.push(read.edge);
  }
  const warnings = readWarnings(body.warnings);
  if ("error" in warnings) return warnings;
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: typeof body.exportedAt === "string" ? body.exportedAt : "",
    primary: primary.primary,
    items,
    edges,
    warnings: warnings.warnings,
    ...(body.template !== undefined ? { template: body.template } : {}),
  };
}

function readPrimary(value: unknown): { primary: { kind: ItemKind; ref: string } } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "The export is missing its main item." };
  const body = value as Record<string, unknown>;
  const kind = itemKind(body.kind);
  if (!kind) return { error: "The export is missing its main item." };
  const ref = refName(body.ref);
  if (!ref) return { error: "The export is missing its main item." };
  return { primary: { kind, ref } };
}

function readItem(value: unknown): { item: ExportItem } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "An item in the export is not valid." };
  const body = value as Record<string, unknown>;
  const kind = itemKind(body.kind);
  const ref = refName(body.ref);
  if (!kind || !ref) return { error: "An item in the export is not valid." };
  if (kind === "agent") {
    const payload = readAgentPayload(body.payload);
    if ("error" in payload) return payload;
    return { item: { ref, kind, payload: payload.payload } };
  }
  if (kind === "app") {
    const payload = readAppPayload(body.payload);
    if ("error" in payload) return payload;
    return { item: { ref, kind, payload: payload.payload } };
  }
  if (kind === "tool") {
    const payload = readToolPayload(body.payload);
    if ("error" in payload) return payload;
    return { item: { ref, kind, payload: payload.payload } };
  }
  if (kind === "provider") {
    const payload = readProviderPayload(body.payload);
    if ("error" in payload) return payload;
    return { item: { ref, kind, payload: payload.payload } };
  }
  const payload = readWorkflowPayload(body.payload);
  if ("error" in payload) return payload;
  return { item: { ref, kind, payload: payload.payload } };
}

function readAgentPayload(value: unknown): { payload: AgentPayload } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "An agent in the export is not valid." };
  const body = value as Record<string, unknown>;
  if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 80) {
    return { error: "Name each agent in 80 characters or fewer." };
  }
  if (typeof body.instructions !== "string" || body.instructions.length > MAX_AGENT_INSTRUCTIONS) {
    return { error: "An agent's instructions are missing or too long." };
  }
  const calls = readAgentDbCallsInput({ database: body.calls ?? [] });
  if ("error" in calls) return calls;
  const files = readAgentFileCallsInput({ files: body.files ?? [] });
  if ("error" in files) return files;
  const schema = acceptedSchema(body.schema ?? []);
  if ("error" in schema) return schema;
  return {
    payload: {
      name: body.name.trim(),
      instructions: body.instructions,
      provider: typeof body.provider === "string" ? body.provider.trim() : "",
      model: typeof body.model === "string" ? body.model.trim() : "",
      sharing: agentSharing(body.sharing),
      calls: calls.calls,
      ...(files.calls.length > 0 ? { files: files.calls } : {}),
      schema,
    },
  };
}

function readAppPayload(value: unknown): { payload: AppPayload } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "An app in the export is not valid." };
  const body = value as Record<string, unknown>;
  const name = normalizeInterfaceName(typeof body.name === "string" ? body.name : "");
  if ("error" in name) return name;
  if (typeof body.source !== "string") return { error: "The app source is missing." };
  if (typeof body.inputSchema !== "string") return { error: "The app input model is missing." };
  return {
    payload: {
      name: name.name,
      source: body.source,
      inputSchema: body.inputSchema,
      provider: typeof body.provider === "string" ? body.provider.trim() : "",
      model: typeof body.model === "string" ? body.model.trim() : "",
    },
  };
}

function readWorkflowPayload(value: unknown): { payload: WorkflowPayload } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "A workflow in the export is not valid." };
  const body = value as Record<string, unknown>;
  if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > MAX_WORKFLOW_NAME) {
    return { error: "Name each workflow." };
  }
  const description = typeof body.description === "string" ? body.description : "";
  if (description.length > MAX_WORKFLOW_DESCRIPTION) return { error: "A workflow description is too long." };
  const steps = readPortableSteps(body.steps);
  if ("error" in steps) return steps;
  return {
    payload: {
      name: body.name.trim(),
      description,
      inputSchema: typeof body.inputSchema === "string" ? body.inputSchema : "{}",
      outputMap: typeof body.outputMap === "string" ? body.outputMap : "",
      enabled: body.enabled !== false,
      steps: steps.steps,
    },
  };
}

function readPortableSteps(value: unknown): { steps: PortableStep[] } | { error: string } {
  if (!Array.isArray(value)) return { error: "Send the steps as a list." };
  if (value.length > 20) return { error: "Use at most 20 steps." };
  const steps: PortableStep[] = [];
  for (const item of value) {
    const step = readPortableStep(item, true);
    if ("error" in step) return step;
    steps.push(step.step);
  }
  return { steps };
}

function readPortableStep(value: unknown, allowForeach: boolean): { step: PortableStep } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "A workflow step is not valid." };
  const body = value as Record<string, unknown>;
  const id = typeof body.id === "string" ? body.id : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!id || !name) return { error: "Name each workflow step." };
  if (typeof body.foreachItems === "string") {
    if (!allowForeach) return { error: "For each cannot nest another for each." };
    const children = Array.isArray(body.foreachSteps) ? body.foreachSteps : [];
    if (children.length > 8) return { error: "Use at most 8 steps inside for each." };
    const foreachSteps: PortableStep[] = [];
    for (const child of children) {
      const step = readPortableStep(child, false);
      if ("error" in step) return step;
      foreachSteps.push(step.step);
    }
    return {
      step: { id, name, args: {}, retries: 0, foreachItems: body.foreachItems, foreachSteps },
    };
  }
  if (typeof body.sleepMs === "string") {
    return { step: { id, name, args: {}, retries: 0, sleepMs: body.sleepMs } };
  }
  const retries = body.retries === undefined ? 1 : body.retries;
  if (typeof retries !== "number" || !Number.isInteger(retries) || retries < 0 || retries > 5) {
    return { error: "Retries are a whole number from 0 to 5." };
  }
  const tool = readToolRef(body.tool);
  if (body.tool !== undefined && "error" in tool) return tool;
  return {
    step: {
      id,
      name,
      args: body.args ?? {},
      retries,
      ...(!("error" in tool) && tool.tool ? { tool: tool.tool } : {}),
      ...(typeof body.agentRef === "string" && body.agentRef ? { agentRef: body.agentRef } : {}),
      ...(typeof body.callName === "string" ? { callName: body.callName } : {}),
      ...(body.callKind === "files" ? { callKind: "files" as const } : {}),
      ...(typeof body.workflowRef === "string" && body.workflowRef ? { workflowRef: body.workflowRef } : {}),
    },
  };
}

function readEdge(value: unknown, refs: ReadonlySet<string>): { edge: ExportEdge } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "A link in the export is not valid." };
  const body = value as Record<string, unknown>;
  const from = refName(body.from);
  if (!from || !refs.has(from)) return { error: "A link in the export points at a missing item." };
  if (body.rel === "tool") {
    const tool = readToolRef(body.tool);
    if ("error" in tool || !tool.tool) return { error: "A tool link in the export is not valid." };
    return { edge: { from, rel: "tool", tool: tool.tool } };
  }
  const to = typeof body.to === "string" ? body.to.trim() : "";
  if (!to) return { error: "A link in the export is not valid." };
  const external = body.external === true;
  if (!external && !refs.has(to)) return { error: "A link in the export points at a missing item." };
  if (body.rel === "workflow") return { edge: { from, rel: "workflow", to, ...(external ? { external: true } : {}) } };
  if (body.rel !== "agent") return { error: "A link in the export is not valid." };
  const calls = Array.isArray(body.calls) ? body.calls.filter((call): call is string => typeof call === "string") : [];
  const fileCalls = Array.isArray(body.fileCalls)
    ? body.fileCalls.filter((call): call is string => typeof call === "string")
    : undefined;
  return {
    edge: {
      from,
      rel: "agent",
      to,
      plainLanguage: body.plainLanguage === true,
      calls,
      ...(fileCalls && fileCalls.length > 0 ? { fileCalls } : {}),
      ...(external ? { external: true } : {}),
    },
  };
}

function readToolRef(value: unknown): { tool: ToolRef | null } | { error: string } {
  if (value === undefined || value === null) return { tool: null };
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "A tool link in the export is not valid." };
  const body = value as Record<string, unknown>;
  if (typeof body.pluginKey !== "string" || !body.pluginKey.trim()) return { error: "A tool link in the export is not valid." };
  if (typeof body.name !== "string" || !body.name.trim()) return { error: "A tool link in the export is not valid." };
  return { tool: { pluginKey: body.pluginKey.trim(), name: body.name.trim() } };
}

function readWarnings(value: unknown): { warnings: string[] } | { error: string } {
  if (value === undefined) return { warnings: [] };
  if (!Array.isArray(value) || value.length > 100 || value.some((item) => typeof item !== "string")) {
    return { error: "The export warnings are not valid." };
  }
  return { warnings: value };
}

function readToolPayload(value: unknown): { payload: ToolPayload } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "A tool in the export is not valid." };
  const body = value as Record<string, unknown>;
  const folder = readExportFolder(body.folder);
  if (folder === null) return { error: "A tool folder name is too long." };
  const starred = body.starred === true;
  const enabled = body.enabled !== false;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_CRAFTED_NAME) return { error: "Name each tool." };
  const description = typeof body.description === "string" ? body.description : "";
  if (description.length > MAX_CRAFTED_DESCRIPTION) return { error: "A tool description is too long." };
  const cache = readExportCache(body);
  if ("error" in cache) return cache;
  if (body.kind === "code") {
    const code = typeof body.code === "string" ? body.code : "";
    if (code.length > MAX_CRAFTED_CODE) return { error: "A tool's source is too long." };
    const secrets = Array.isArray(body.secrets) ? body.secrets.filter((item): item is string => typeof item === "string") : [];
    if (secrets.length > 16) return { error: "A tool lists too many secret names." };
    return {
      payload: {
        kind: "code",
        name,
        description,
        parameters: body.parameters ?? {},
        code,
        secrets,
        folder,
        starred,
        enabled,
        cacheEnabled: cache.cacheEnabled,
        cacheTtlSeconds: cache.cacheTtlSeconds,
      },
    };
  }
  if (body.kind !== "instance") return { error: "A tool in the export is not valid." };
  const pluginKey = typeof body.pluginKey === "string" ? body.pluginKey.trim() : "";
  if (!pluginKey || !isToolKey(pluginKey)) return { error: "A tool in the export is not valid." };
  if (!body.settings || typeof body.settings !== "object" || Array.isArray(body.settings)) {
    return { error: "A tool in the export is not valid." };
  }
  const followup =
    body.followup === null || body.followup === undefined
      ? null
      : typeof body.followup === "string"
        ? body.followup
        : null;
  if (body.followup !== null && body.followup !== undefined && followup === null) {
    return { error: "A tool follow-up is too long." };
  }
  if (followup !== null && followup.length > MAX_CRAFTED_CODE) return { error: "A tool follow-up is too long." };
  const presets = readToolExportPresets(body.presets);
  if (!presets) return { error: "A tool preset in the export is not valid." };
  return {
    payload: {
      kind: "instance",
      name,
      description,
      pluginKey,
      settings: body.settings as Record<string, unknown>,
      folder,
      starred,
      enabled,
      followup,
      presets,
      cacheEnabled: cache.cacheEnabled,
      cacheTtlSeconds: cache.cacheTtlSeconds,
    },
  };
}

function readExportCache(body: Record<string, unknown>): { cacheEnabled: boolean; cacheTtlSeconds: number } | { error: string } {
  if (body.cacheEnabled === undefined && body.cacheTtlSeconds === undefined) {
    return { cacheEnabled: false, cacheTtlSeconds: CACHE_TTL_DEFAULT };
  }
  const settings = normalizeCacheSettings(
    body.cacheEnabled === undefined ? false : body.cacheEnabled,
    body.cacheTtlSeconds === undefined ? CACHE_TTL_DEFAULT : body.cacheTtlSeconds,
  );
  if ("error" in settings) return settings;
  return { cacheEnabled: settings.enabled, cacheTtlSeconds: settings.ttlSeconds };
}

function readToolExportPresets(value: unknown): ToolExportPreset[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 16) return null;
  const presets: ToolExportPreset[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const body = item as Record<string, unknown>;
    const name = typeof body.name === "string" ? body.name.trim().toLowerCase() : "";
    if (!isPresetName(name)) return null;
    if (typeof body.enabled !== "boolean") return null;
    const description = typeof body.description === "string" ? body.description : "";
    if (description.length > 300) return null;
    const inputSchema = typeof body.inputSchema === "string" ? body.inputSchema : "";
    const fixedPayload = typeof body.fixedPayload === "string" ? body.fixedPayload : "";
    if (inputSchema.length > 8000 || fixedPayload.length > 8000) return null;
    presets.push({ name, enabled: body.enabled, description, inputSchema, fixedPayload });
  }
  return presets;
}

function readExportFolder(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const folder = value.trim();
  if (folder.length > MAX_SIDEBAR_FOLDER) return null;
  return folder;
}

function readProviderPayload(value: unknown): { payload: ProviderPayload } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "A provider in the export is not valid." };
  const body = value as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 80) return { error: "Name the provider in 80 characters or fewer." };
  if (body.builtinId !== null && body.builtinId !== undefined && typeof body.builtinId !== "string") {
    return { error: "A provider in the export is not valid." };
  }
  const builtinId = typeof body.builtinId === "string" ? body.builtinId : null;
  if (builtinId !== null && !isLlmProviderId(builtinId)) return { error: "That provider is not on this deployment." };
  if (!Array.isArray(body.models)) return { error: "Send the provider's models." };
  const models = body.models.flatMap((item) =>
    typeof item === "string" || (item && typeof item === "object") ? [item as string | LlmAllowedModelInput] : [],
  );
  if (models.length !== body.models.length) return { error: "Name each model." };
  if (builtinId) {
    const normalized = normalizeAllowedModels(builtinId, models);
    if (!normalized.ok) return { error: normalized.error };
    return { payload: { name, builtinId, baseUrl: "", secretName: "", models: normalized.models } };
  }
  const baseUrl = normalizeProviderBaseUrl(typeof body.baseUrl === "string" ? body.baseUrl : "");
  if (!baseUrl.ok) return { error: baseUrl.error };
  const secretName = normalizeProviderSecretName(typeof body.secretName === "string" ? body.secretName : "");
  if (!secretName.ok) return { error: secretName.error };
  const normalized = normalizeCustomModels(models);
  if (!normalized.ok) return { error: normalized.error };
  return {
    payload: { name, builtinId: null, baseUrl: baseUrl.url, secretName: secretName.secretName, models: normalized.models },
  };
}

function itemKind(value: unknown): ItemKind | null {
  if (value === "app" || value === "agent" || value === "workflow" || value === "tool" || value === "provider") return value;
  return null;
}

function refName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ref = value.trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(ref)) return null;
  return ref;
}
