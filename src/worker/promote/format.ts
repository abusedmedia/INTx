import { readAgentDbCallsInput, type AgentDbCall } from "../agents/agent-db-call.ts";
import { readAgentFileCallsInput, type AgentFileCall } from "../agents/agent-file-call.ts";
import { agentSharing, type AgentSharing } from "../agents/agent-sharing.ts";
import { normalizeEmail } from "../access/users.ts";
import { reservedIdent } from "../agents/agent-store.ts";
import { acceptedSchema } from "../import/format.ts";
import { isCron } from "../triggers/cron.ts";
import { webhookUrlError } from "../triggers/triggers.ts";
import { isPresetName } from "../tools/tool-preset.ts";
import { isToolKey } from "../../tools/select.ts";
import { CACHE_TTL_DEFAULT, normalizeCacheSettings } from "../tools/tool-cache.ts";

export const PROMOTE_FORMAT = "intx.promote";
export const PROMOTE_VERSION = 1;
export const MAX_PROMOTE_CHARS = 8_000_000;
export const MAX_PROMOTE_ITEMS = 500;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NAME = 80;
const MAX_TEXT = 20_000;
const MAX_SCHEMA_STATEMENTS = 40;
const MAX_GRANTS = 200;

export type PromoteTrigger = {
  scheduleEnabled: boolean;
  scheduleCron: string;
  scheduleInput: string;
  apiEnabled: boolean;
  webhookEnabled: boolean;
  webhookUrl: string;
  mcpEnabled: boolean;
  apiResponseSchema: string;
};

export type PromotePresetGrant = {
  toolKey: string;
  presets: string[];
};

export type PromoteAgentLink = {
  id: string;
  plainLanguage: boolean;
  calls: string[];
  fileCalls?: string[];
};

export type PromoteAgent = {
  id: string;
  ownerEmail: string;
  name: string;
  instructions: string;
  provider: string;
  model: string;
  folder: string;
  starred: boolean;
  archived: boolean;
  sharing: AgentSharing;
  toolsSet: boolean;
  agentsSet: boolean;
  toolKeys: string[];
  toolPresets: PromotePresetGrant[];
  agents: PromoteAgentLink[];
  workflowIds: string[];
  calls: AgentDbCall[];
  files?: AgentFileCall[];
  schema: string[];
  trigger: PromoteTrigger;
};

export type PromoteApp = {
  id: string;
  ownerEmail: string;
  name: string;
  source: string;
  inputSchema: string;
  provider: string;
  model: string;
  folder: string;
  starred: boolean;
  archived: boolean;
  editingLocked: boolean;
  toolsSet: boolean;
  agentsSet: boolean;
  toolKeys: string[];
  toolPresets: PromotePresetGrant[];
  agents: PromoteAgentLink[];
  workflowIds: string[];
};

export type PromoteWorkflow = {
  id: string;
  ownerEmail: string;
  name: string;
  description: string;
  inputSchema: string;
  outputMap: string;
  enabled: boolean;
  folder: string;
  starred: boolean;
  archived: boolean;
  testInput: string;
  steps: unknown[];
  trigger: PromoteTrigger;
};

export type PromoteToolPreset = {
  name: string;
  enabled: boolean;
  description: string;
  inputSchema: string;
  fixedPayload: string;
};

export type PromoteInstanceTool = {
  kind: "instance";
  key: string;
  pluginKey: string;
  name: string;
  description: string;
  settings: Record<string, unknown>;
  enabled: boolean;
  mcpEnabled: boolean;
  folder: string;
  starred: boolean;
  followup: string | null;
  presets: PromoteToolPreset[];
  trigger: PromoteTrigger;
  cacheEnabled?: boolean;
  cacheTtlSeconds?: number;
};

export type PromoteCodeTool = {
  kind: "code";
  key: string;
  name: string;
  description: string;
  parameters: unknown;
  code: string;
  secrets: string[];
  enabled: boolean;
  mcpEnabled: boolean;
  folder: string;
  starred: boolean;
  trigger: PromoteTrigger;
  cacheEnabled?: boolean;
  cacheTtlSeconds?: number;
};

export type PromoteTool = PromoteInstanceTool | PromoteCodeTool;

export type PromoteDocument = {
  format: typeof PROMOTE_FORMAT;
  version: typeof PROMOTE_VERSION;
  exportedAt: string;
  agents: PromoteAgent[];
  apps: PromoteApp[];
  workflows: PromoteWorkflow[];
  tools: PromoteTool[];
  warnings: string[];
};

export type PromoteAction = "create" | "replace" | "skip";

export type PromoteChange = {
  kind: "agent" | "app" | "workflow" | "tool";
  id: string;
  name: string;
  action: PromoteAction;
  warnings: string[];
};

export type OwnedRef = {
  ownerEmail: string;
};

export type PromoteTarget = {
  usersByEmail: ReadonlyMap<string, string>;
  agents: ReadonlyMap<string, OwnedRef>;
  apps: ReadonlyMap<string, OwnedRef>;
  workflows: ReadonlyMap<string, OwnedRef>;
  instances: ReadonlySet<string>;
  crafted: ReadonlySet<string>;
};

export function emptyPromoteTrigger(): PromoteTrigger {
  return {
    scheduleEnabled: false,
    scheduleCron: "",
    scheduleInput: "",
    apiEnabled: false,
    webhookEnabled: false,
    webhookUrl: "",
    mcpEnabled: false,
    apiResponseSchema: "",
  };
}

export function parsePromoteDocument(value: unknown): PromoteDocument | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Send an INTx promotion file." };
  const body = value as Record<string, unknown>;
  if (body.format !== PROMOTE_FORMAT) return { error: "This file is not an INTx promotion." };
  if (body.version !== PROMOTE_VERSION) return { error: "This promotion version is not supported." };
  const agents = readList(body.agents, "agents", readAgent);
  if ("error" in agents) return agents;
  const apps = readList(body.apps, "apps", readApp);
  if ("error" in apps) return apps;
  const workflows = readList(body.workflows, "workflows", readWorkflow);
  if ("error" in workflows) return workflows;
  const tools = readList(body.tools, "tools", readTool);
  if ("error" in tools) return tools;
  const warnings = readWarnings(body.warnings);
  if ("error" in warnings) return warnings;
  const ids = new Set<string>();
  for (const item of [...agents.items, ...apps.items, ...workflows.items]) {
    if (ids.has(item.id)) return { error: "Each agent, app, and workflow needs its own id." };
    ids.add(item.id);
  }
  const keys = new Set<string>();
  for (const tool of tools.items) {
    if (keys.has(tool.key)) return { error: "Each tool needs its own id." };
    keys.add(tool.key);
  }
  return {
    format: PROMOTE_FORMAT,
    version: PROMOTE_VERSION,
    exportedAt: typeof body.exportedAt === "string" ? body.exportedAt : "",
    agents: agents.items,
    apps: apps.items,
    workflows: workflows.items,
    tools: tools.items,
    warnings: warnings.warnings,
  };
}

/** Turns a bad cron or webhook off so the rest of the item can still be saved. */
export function settleTrigger(input: PromoteTrigger): { trigger: PromoteTrigger; warnings: string[] } {
  const trigger = { ...input, scheduleCron: input.scheduleCron.trim(), scheduleInput: input.scheduleInput.trim(), webhookUrl: input.webhookUrl.trim() };
  const warnings: string[] = [];
  if (trigger.scheduleEnabled && !isCron(trigger.scheduleCron)) {
    trigger.scheduleEnabled = false;
    warnings.push("The schedule was turned off because the cron expression is not five fields in UTC.");
  }
  if (trigger.scheduleInput) {
    try {
      const value = JSON.parse(trigger.scheduleInput) as unknown;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        trigger.scheduleInput = "";
        warnings.push("The schedule input was left empty because it is not a JSON object.");
      }
    } catch {
      trigger.scheduleInput = "";
      warnings.push("The schedule input was left empty because it is not a JSON object.");
    }
  }
  if (trigger.webhookEnabled) {
    const urlError = webhookUrlError(trigger.webhookUrl);
    if (urlError) {
      trigger.webhookEnabled = false;
      warnings.push("The webhook was turned off because the URL is not valid.");
    }
  }
  return { trigger, warnings };
}

const TRIGGER_NAME =
  /^\s*create\s+trigger\s+(?:if\s+not\s+exists\s+)?(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][\w]*))/i;

/** One CREATE TRIGGER, including the semicolons inside BEGIN … END. */
function acceptedTrigger(statement: string): string | null {
  const sql = statement.trim().replace(/;+\s*$/, "");
  const match = sql.match(TRIGGER_NAME);
  if (!match) return null;
  const name = match[1] || match[2] || match[3] || match[4] || "";
  if (!name || reservedIdent(name)) return null;
  if (!/\sbegin\b/i.test(sql) || !/\bend\s*$/i.test(sql)) return null;
  return sql;
}

export function schemaStatements(statements: readonly string[]): { schema: string[]; dropped: number } {
  const schema: string[] = [];
  let dropped = 0;
  for (const statement of statements) {
    const trigger = acceptedTrigger(statement);
    if (trigger) {
      schema.push(trigger);
      continue;
    }
    const accepted = acceptedSchema([statement]);
    if ("error" in accepted || accepted.length === 0) {
      dropped += 1;
      continue;
    }
    const sql = accepted[0];
    if (sql) schema.push(sql);
  }
  return { schema, dropped };
}

export function ownerIdForEmail(email: string, usersByEmail: ReadonlyMap<string, string>): string | null {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  return usersByEmail.get(normalized) ?? null;
}

function readList<T extends object>(
  value: unknown,
  label: string,
  read: (item: unknown) => T | { error: string },
): { items: T[] } | { error: string } {
  if (!Array.isArray(value)) return { error: `Send ${label} as a list.` };
  if (value.length > MAX_PROMOTE_ITEMS) return { error: `Promote at most ${MAX_PROMOTE_ITEMS} ${label}.` };
  const items: T[] = [];
  for (const item of value) {
    const parsed = read(item);
    if ("error" in parsed && typeof parsed.error === "string" && Object.keys(parsed).length === 1) return parsed;
    items.push(parsed as T);
  }
  return { items };
}

function readAgent(value: unknown): PromoteAgent | { error: string } {
  const body = record(value);
  if (!body) return { error: "Send each agent." };
  const id = readId(body.id);
  if (!id) return { error: "Each agent needs an id." };
  const ownerEmail = readEmail(body.ownerEmail);
  if (!ownerEmail) return { error: "Each agent needs the owner's Google email." };
  const name = readName(body.name);
  if (!name) return { error: "Name each agent." };
  const calls = readAgentDbCallsInput({ database: body.calls });
  if ("error" in calls) return { error: `${name}: ${calls.error}` };
  const files =
    body.files === undefined ? undefined : readAgentFileCallsInput({ files: body.files });
  if (files && "error" in files) return { error: `${name}: ${files.error}` };
  const schema = readStrings(body.schema, MAX_SCHEMA_STATEMENTS);
  if (!schema) return { error: `${name} schema must be a list of CREATE statements.` };
  const toolKeys = readToolKeys(body.toolKeys);
  if (!toolKeys) return { error: `${name} has a tool id that is not valid.` };
  const toolPresets = readPresetGrants(body.toolPresets);
  if (!toolPresets) return { error: `${name} has a preset grant that is not valid.` };
  const agents = readLinks(body.agents);
  if (!agents) return { error: `${name} has an agent link that is not valid.` };
  const workflowIds = readIds(body.workflowIds);
  if (!workflowIds) return { error: `${name} has a workflow id that is not valid.` };
  const trigger = readTrigger(body.trigger);
  if ("error" in trigger) return { error: `${name}: ${trigger.error}` };
  const instructions = readBounded(body.instructions, MAX_TEXT);
  if (instructions === null) return { error: `${name} instructions are too long.` };
  const folder = readFolder(body.folder);
  if (folder === null) return { error: `${name} has a folder name that is too long.` };
  return {
    id,
    ownerEmail,
    name,
    instructions,
    provider: readBounded(body.provider, 80) ?? "",
    model: readBounded(body.model, 200) ?? "",
    folder,
    starred: body.starred === true,
    archived: body.archived === true,
    sharing: agentSharing(body.sharing),
    toolsSet: body.toolsSet === true,
    agentsSet: body.agentsSet === true,
    toolKeys,
    toolPresets,
    agents,
    workflowIds,
    calls: calls.calls,
    ...(files ? { files: files.calls } : {}),
    schema,
    trigger,
  };
}

function readApp(value: unknown): PromoteApp | { error: string } {
  const body = record(value);
  if (!body) return { error: "Send each app." };
  const id = readId(body.id);
  if (!id) return { error: "Each app needs an id." };
  const ownerEmail = readEmail(body.ownerEmail);
  if (!ownerEmail) return { error: "Each app needs the owner's Google email." };
  const name = readName(body.name);
  if (!name) return { error: "Name each app." };
  const source = readBounded(body.source, MAX_TEXT * 5);
  if (source === null) return { error: `${name} is too large.` };
  const inputSchema = readBounded(body.inputSchema, MAX_TEXT);
  if (inputSchema === null) return { error: `${name} input is too large.` };
  const toolKeys = readToolKeys(body.toolKeys);
  if (!toolKeys) return { error: `${name} has a tool id that is not valid.` };
  const toolPresets = readPresetGrants(body.toolPresets);
  if (!toolPresets) return { error: `${name} has a preset grant that is not valid.` };
  const agents = readLinks(body.agents);
  if (!agents) return { error: `${name} has an agent link that is not valid.` };
  const workflowIds = readIds(body.workflowIds);
  if (!workflowIds) return { error: `${name} has a workflow id that is not valid.` };
  const folder = readFolder(body.folder);
  if (folder === null) return { error: `${name} has a folder name that is too long.` };
  return {
    id,
    ownerEmail,
    name,
    source,
    inputSchema,
    provider: readBounded(body.provider, 80) ?? "",
    model: readBounded(body.model, 200) ?? "",
    folder,
    starred: body.starred === true,
    archived: body.archived === true,
    editingLocked: body.editingLocked === true,
    toolsSet: body.toolsSet === true,
    agentsSet: body.agentsSet === true,
    toolKeys,
    toolPresets,
    agents,
    workflowIds,
  };
}

function readWorkflow(value: unknown): PromoteWorkflow | { error: string } {
  const body = record(value);
  if (!body) return { error: "Send each workflow." };
  const id = readId(body.id);
  if (!id) return { error: "Each workflow needs an id." };
  const ownerEmail = readEmail(body.ownerEmail);
  if (!ownerEmail) return { error: "Each workflow needs the owner's Google email." };
  const name = readName(body.name);
  if (!name) return { error: "Name each workflow." };
  if (!Array.isArray(body.steps) || body.steps.length > 40) return { error: `${name} steps are not valid.` };
  const trigger = readTrigger(body.trigger);
  if ("error" in trigger) return { error: `${name}: ${trigger.error}` };
  const description = readBounded(body.description, MAX_TEXT);
  if (description === null) return { error: `${name} description is too long.` };
  const folder = readFolder(body.folder);
  if (folder === null) return { error: `${name} has a folder name that is too long.` };
  const testInput = readBounded(body.testInput, 100_000);
  return {
    id,
    ownerEmail,
    name,
    description,
    inputSchema: readBounded(body.inputSchema, MAX_TEXT) ?? "{}",
    outputMap: readBounded(body.outputMap, MAX_TEXT) ?? "",
    enabled: body.enabled !== false,
    folder,
    starred: body.starred === true,
    archived: body.archived === true,
    testInput: testInput ?? "{}",
    steps: body.steps,
    trigger,
  };
}

function readTool(value: unknown): PromoteTool | { error: string } {
  const body = record(value);
  if (!body) return { error: "Send each tool." };
  const key = typeof body.key === "string" && isToolKey(body.key.trim()) ? body.key.trim() : "";
  if (!key) return { error: "Each tool needs an id." };
  const name = readName(body.name);
  if (!name) return { error: "Name each tool." };
  const trigger = readTrigger(body.trigger);
  if ("error" in trigger) return { error: `${name}: ${trigger.error}` };
  const description = readBounded(body.description, 2000);
  if (description === null) return { error: `${name} description is too long.` };
  const folder = readFolder(body.folder);
  if (folder === null) return { error: `${name} has a folder name that is too long.` };
  const cache = readPromoteCache(body);
  if (cache && "error" in cache) return { error: `${name}: ${cache.error}` };
  const shared = {
    key,
    name,
    description,
    enabled: body.enabled !== false,
    mcpEnabled: body.mcpEnabled === true,
    folder,
    starred: body.starred === true,
    trigger,
    ...(cache ?? {}),
  };
  if (body.kind === "code") {
    const code = readBounded(body.code, MAX_TEXT);
    if (code === null) return { error: `${name} code is too long.` };
    const secrets = readStrings(body.secrets, 16);
    if (!secrets) return { error: `${name} secrets must be a list of names.` };
    return { ...shared, kind: "code", parameters: body.parameters ?? {}, code, secrets };
  }
  if (body.kind !== "instance") return { error: `${name} must be an instance or a code tool.` };
  const pluginKey = typeof body.pluginKey === "string" ? body.pluginKey.trim() : "";
  if (!pluginKey || !isToolKey(pluginKey)) return { error: `${name} needs its tool kind.` };
  if (!body.settings || typeof body.settings !== "object" || Array.isArray(body.settings)) {
    return { error: `${name} needs its settings.` };
  }
  const followup = body.followup === null || body.followup === undefined ? null : readBounded(body.followup, MAX_TEXT);
  if (followup === null && body.followup !== null && body.followup !== undefined) return { error: `${name} follow-up is too long.` };
  const presets = readToolPresets(body.presets);
  if (!presets) return { error: `${name} has a preset that is not valid.` };
  return {
    ...shared,
    kind: "instance",
    pluginKey,
    settings: body.settings as Record<string, unknown>,
    followup,
    presets,
  };
}

function readPromoteCache(
  body: Record<string, unknown>,
): { cacheEnabled: boolean; cacheTtlSeconds: number } | { error: string } | undefined {
  if (body.cacheEnabled === undefined && body.cacheTtlSeconds === undefined) return undefined;
  const settings = normalizeCacheSettings(
    body.cacheEnabled === undefined ? false : body.cacheEnabled,
    body.cacheTtlSeconds === undefined ? CACHE_TTL_DEFAULT : body.cacheTtlSeconds,
  );
  if ("error" in settings) return settings;
  return { cacheEnabled: settings.enabled, cacheTtlSeconds: settings.ttlSeconds };
}

function readToolPresets(value: unknown): PromoteToolPreset[] | null {
  if (!Array.isArray(value) || value.length > 16) return null;
  const presets: PromoteToolPreset[] = [];
  for (const item of value) {
    const body = record(item);
    if (!body || typeof body.name !== "string" || !isPresetName(body.name.trim().toLowerCase())) return null;
    const inputSchema = readBounded(body.inputSchema, 8000);
    const fixedPayload = readBounded(body.fixedPayload, 8000);
    const description = readBounded(body.description, 300);
    if (inputSchema === null || fixedPayload === null || description === null) return null;
    presets.push({
      name: body.name.trim().toLowerCase(),
      enabled: body.enabled === true,
      description,
      inputSchema,
      fixedPayload,
    });
  }
  return presets;
}

function readTrigger(value: unknown): PromoteTrigger | { error: string } {
  const body = record(value);
  if (!body) return { error: "Send the trigger settings." };
  const scheduleCron = readBounded(body.scheduleCron, 80);
  const scheduleInput = readBounded(body.scheduleInput, 100_000);
  const webhookUrl = readBounded(body.webhookUrl, 2000);
  const apiResponseSchema = readBounded(body.apiResponseSchema, MAX_TEXT);
  if (scheduleCron === null || scheduleInput === null || webhookUrl === null || apiResponseSchema === null) {
    return { error: "The trigger settings are too long." };
  }
  return {
    scheduleEnabled: body.scheduleEnabled === true,
    scheduleCron,
    scheduleInput,
    apiEnabled: body.apiEnabled === true,
    webhookEnabled: body.webhookEnabled === true,
    webhookUrl,
    mcpEnabled: body.mcpEnabled === true,
    apiResponseSchema,
  };
}

function readLinks(value: unknown): PromoteAgentLink[] | null {
  if (!Array.isArray(value) || value.length > MAX_GRANTS) return null;
  const links: PromoteAgentLink[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const body = record(item);
    if (!body) return null;
    const id = readId(body.id);
    if (!id || seen.has(id)) return null;
    const calls = readStrings(body.calls, 16);
    if (!calls || calls.some((name) => !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name))) return null;
    const fileCalls = body.fileCalls === undefined ? undefined : readStrings(body.fileCalls, 16);
    if (fileCalls === null || (fileCalls && fileCalls.some((name) => !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)))) {
      return null;
    }
    seen.add(id);
    links.push({
      id,
      plainLanguage: body.plainLanguage === true,
      calls,
      ...(fileCalls ? { fileCalls } : {}),
    });
  }
  return links;
}

function readPresetGrants(value: unknown): PromotePresetGrant[] | null {
  if (!Array.isArray(value) || value.length > MAX_GRANTS) return null;
  const grants: PromotePresetGrant[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const body = record(item);
    if (!body || typeof body.toolKey !== "string" || !isToolKey(body.toolKey.trim())) return null;
    const toolKey = body.toolKey.trim();
    if (seen.has(toolKey)) return null;
    const presets = readStrings(body.presets, 16);
    if (!presets || presets.some((name) => !isPresetName(name))) return null;
    seen.add(toolKey);
    grants.push({ toolKey, presets });
  }
  return grants;
}

function readToolKeys(value: unknown): string[] | null {
  const keys = readStrings(value, MAX_GRANTS);
  if (!keys || keys.some((key) => !isToolKey(key))) return null;
  return [...new Set(keys)];
}

function readIds(value: unknown): string[] | null {
  const ids = readStrings(value, MAX_GRANTS);
  if (!ids || ids.some((id) => !ID.test(id))) return null;
  return [...new Set(ids.map((id) => id.toLowerCase()))];
}

function readStrings(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    items.push(item);
  }
  return items;
}

function readWarnings(value: unknown): { warnings: string[] } | { error: string } {
  if (value === undefined) return { warnings: [] };
  if (!Array.isArray(value) || value.length > 200) return { error: "The promotion warnings are not valid." };
  const warnings: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length > 500) return { error: "The promotion warnings are not valid." };
    warnings.push(item);
  }
  return { warnings };
}

function readId(value: unknown): string | null {
  if (typeof value !== "string" || !ID.test(value.trim())) return null;
  return value.trim().toLowerCase();
}

function readEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return normalizeEmail(value);
}

function readName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/[\r\n]+/g, " ");
  if (!name || name.length > MAX_NAME) return null;
  return name;
}

function readFolder(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.trim().length > 40) return null;
  return value.trim();
}

function readBounded(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > max) return null;
  return value;
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
