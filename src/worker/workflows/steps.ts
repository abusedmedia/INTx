import type { FunctionParameters } from "../triggers/triggers.ts";

export const MAX_WORKFLOW_STEPS = 20;
export const MAX_FOREACH_STEPS = 8;
export const MAX_FOREACH_ITEMS = 200;
export const MAX_WORKFLOW_NAME = 80;
export const MAX_WORKFLOW_DESCRIPTION = 2000;
export const MAX_STEP_JSON = 8000;
export const MAX_JOB_JSON = 100_000;
export const MAX_STEP_RETRIES = 5;
/** Longest sleep a job step may wait. */
export const MAX_SLEEP_MS = 86_400_000;
/** Longest sleep when testing one step from the page. */
export const MAX_PREVIEW_SLEEP_MS = 30_000;
/** A call chain can include this many workflows, counting the one that is running. */
export const MAX_WORKFLOW_NEST_DEPTH = 3;

const STEP_ID = /^s_[a-z0-9]{8}$/;
const WORKFLOW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /\{\{\s*(?:(input|steps|item)(?:\.([A-Za-z0-9_.-]+))?|(index))\s*\}\}/g;
const EXACT_REF = /^\{\{\s*(?:(input|steps|item)(?:\.([A-Za-z0-9_.-]+))?|(index))\s*\}\}$/;

export type WorkflowStepDef = {
  id: string;
  name: string;
  /** Enabled tool key. Empty when the step is a database call, a workflow call, or a for-each. */
  toolKey: string;
  /** Agent this person owns. Set with callName for a database or file call. */
  agentId?: string;
  /** Enabled database or file call on that agent. Empty when that agent has one unnamed database call. */
  callName?: string;
  /** Omitted means a database call. "files" is a file call. */
  callKind?: "database" | "files";
  /** Enabled workflow this person owns. The step starts that workflow and waits until it finishes. */
  workflowId?: string;
  /**
   * Template that resolves to an array. When set, this step is a for-each:
   * foreachSteps run once per item. Child args may use {{item}}, {{item.path}}, and {{index}}.
   */
  foreachItems?: string;
  /** Leaf steps inside a for-each. Not nested further. */
  foreachSteps?: WorkflowStepDef[];
  /** Template that resolves to milliseconds. When set, the step waits and returns { sleptMs }. */
  sleepMs?: string;
  args: unknown;
  retries: number;
};

const TOOL_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const AGENT_ID = /^[A-Za-z0-9-]{1,80}$/;
const CALL_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export type WorkflowDefinition = {
  name: string;
  description: string;
  inputSchema: string;
  steps: WorkflowStepDef[];
  outputMap: string;
};

export type StepContext = {
  input: unknown;
  steps: Record<string, unknown>;
  item?: unknown;
  index?: number;
};

export function newStepId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `s_${hex}`;
}

export function isForeachStep(step: Pick<WorkflowStepDef, "foreachItems">): boolean {
  return typeof step.foreachItems === "string";
}

export function isSleepStep(step: Pick<WorkflowStepDef, "sleepMs" | "foreachItems">): boolean {
  return typeof step.sleepMs === "string" && !isForeachStep(step);
}

export function workflowStepToolKeys(steps: readonly WorkflowStepDef[]): string[] {
  const keys: string[] = [];
  function walk(list: readonly WorkflowStepDef[]) {
    for (const step of list) {
      if (isForeachStep(step)) {
        walk(step.foreachSteps ?? []);
        continue;
      }
      if (step.toolKey) keys.push(step.toolKey);
    }
  }
  walk(steps);
  return keys;
}

/** Resolve a sleep template to milliseconds, or an error. */
export function resolveSleepMs(
  sleepMs: string,
  context: StepContext,
  capMs = MAX_SLEEP_MS,
): { ms: number } | { error: string } {
  const mapped = mapTemplate(sleepMs.trim(), context);
  let ms: number;
  if (typeof mapped === "number" && Number.isFinite(mapped)) {
    ms = mapped;
  } else if (typeof mapped === "string" && mapped.trim() !== "") {
    const parsed = Number(mapped);
    if (!Number.isFinite(parsed)) return { error: "Sleep needs a number of milliseconds." };
    ms = parsed;
  } else {
    return { error: "Sleep needs a number of milliseconds." };
  }
  if (!Number.isInteger(ms) || ms < 0) {
    return { error: "Sleep needs a whole number of milliseconds at or above zero." };
  }
  if (ms > capMs) {
    return {
      error:
        capMs < MAX_SLEEP_MS
          ? `Sleep is capped at ${capMs} ms when testing.`
          : `Sleep can last at most ${capMs} ms.`,
    };
  }
  return { ms };
}

export function findWorkflowStep(steps: readonly WorkflowStepDef[], id: string): WorkflowStepDef | null {
  for (const step of steps) {
    if (step.id === id) return step;
    const nested = step.foreachSteps ? findWorkflowStep(step.foreachSteps, id) : null;
    if (nested) return nested;
  }
  return null;
}

export function readWorkflowDefinition(value: {
  name: unknown;
  description: unknown;
  inputSchema: unknown;
  steps: unknown;
  outputMap: unknown;
}): WorkflowDefinition | { error: string } {
  if (typeof value.name !== "string") return { error: "Name the workflow." };
  const name = value.name.trim();
  if (!name) return { error: "Name the workflow." };
  if (name.length > MAX_WORKFLOW_NAME) {
    return { error: `Name the workflow in ${MAX_WORKFLOW_NAME} characters or fewer.` };
  }
  const description = typeof value.description === "string" ? value.description.trim() : "";
  if (description.length > MAX_WORKFLOW_DESCRIPTION) {
    return { error: `Keep the description within ${MAX_WORKFLOW_DESCRIPTION} characters.` };
  }
  const inputSchema = typeof value.inputSchema === "string" ? value.inputSchema.trim() : "";
  const schemaError = inputSchemaError(inputSchema || "{}");
  if (schemaError) return { error: schemaError };
  const outputMap = typeof value.outputMap === "string" ? value.outputMap.trim() : "";
  if (outputMap) {
    const mapped = parseJson(outputMap);
    if ("error" in mapped) return { error: "The output mapping must be JSON." };
    if (outputMap.length > MAX_STEP_JSON) return { error: "The output mapping is too long." };
  }
  const steps = readSteps(value.steps);
  if ("error" in steps) return steps;
  return {
    name,
    description,
    inputSchema: inputSchema || "{}",
    steps,
    outputMap,
  };
}

export function readSteps(value: unknown): WorkflowStepDef[] | { error: string } {
  return readStepList(value, { allowForeach: true, max: MAX_WORKFLOW_STEPS, seen: new Set() });
}

export function inputObjectError(schemaText: string, input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return "Send the input as a JSON object.";
  }
  let encoded = "";
  try {
    encoded = JSON.stringify(input);
  } catch {
    return "Send the input as a JSON object.";
  }
  if (encoded.length > MAX_JOB_JSON) return "The input is too long.";
  const schema = readSchema(schemaText);
  if (!schema) return null;
  const record = input as Record<string, unknown>;
  for (const name of schema.required) {
    if (record[name] === undefined) return `The input needs ${name}.`;
  }
  for (const [name, field] of Object.entries(schema.properties)) {
    if (record[name] === undefined) continue;
    if (!valueMatches(record[name], field.type)) return `${name} must be ${field.type}.`;
  }
  return null;
}

export function parametersFromSchema(schemaText: string): FunctionParameters {
  const schema = readSchema(schemaText);
  if (!schema) return { type: "object", properties: {}, required: [] };
  const properties: FunctionParameters["properties"] = {};
  for (const [name, field] of Object.entries(schema.properties)) {
    properties[name] = {
      type: field.type,
      ...(field.description ? { description: field.description } : {}),
    };
  }
  return {
    type: "object",
    properties,
    required: schema.required.filter((name) => name in properties),
  };
}

/** Replace {{input.path}}, {{steps.stepId.path}}, {{item.path}}, and {{index}}. A string that is only a reference keeps the value's type. */
export function mapTemplate(value: unknown, context: StepContext): unknown {
  if (typeof value === "string") return mapString(value, context);
  if (Array.isArray(value)) return value.map((item) => mapTemplate(item, context));
  if (value && typeof value === "object") {
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) next[key] = mapTemplate(item, context);
    return next;
  }
  return value;
}

/** Resolve a for-each items template to an array, or an error. */
export function resolveForeachItems(
  itemsTemplate: string,
  context: StepContext,
): { items: unknown[] } | { error: string } {
  const mapped = mapTemplate(itemsTemplate, context);
  if (!Array.isArray(mapped)) return { error: "For each needs an array. Use {{steps.stepId}} or {{input.field}} that is a list." };
  if (mapped.length > MAX_FOREACH_ITEMS) {
    return { error: `For each can run at most ${MAX_FOREACH_ITEMS} items.` };
  }
  const encoded = jsonText(mapped);
  if (typeof encoded !== "string") return { error: encoded.error };
  return { items: mapped };
}

/**
 * Run nested steps once per item for a for-each step test.
 * `runChild` returns that child's output, or an error that stops the loop.
 */
export async function previewForeachIterations(
  items: unknown[],
  children: readonly WorkflowStepDef[],
  context: StepContext,
  runChild: (
    child: WorkflowStepDef,
    context: StepContext,
  ) => Promise<{ output: unknown } | { error: string }>,
): Promise<{ items: { index: number; item: unknown; steps: Record<string, unknown> }[] } | { error: string }> {
  const iterations: { index: number; item: unknown; steps: Record<string, unknown> }[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const childOutputs: Record<string, unknown> = {};
    for (const child of children) {
      const result = await runChild(child, {
        input: context.input,
        steps: { ...context.steps, ...childOutputs },
        item,
        index,
      });
      if ("error" in result) return result;
      childOutputs[child.id] = result.output;
    }
    iterations.push({ index, item, steps: childOutputs });
  }
  return { items: iterations };
}

/** The test field is stored as text. A run still checks that it is a JSON object. */
export function workflowTestInputError(value: unknown): string | null {
  if (typeof value !== "string") return "Send the test input as text.";
  if (value.length > MAX_JOB_JSON) return "The input is too long.";
  return null;
}

export function jsonText(value: unknown, limit = MAX_JOB_JSON): string | { error: string } {
  let text = "";
  try {
    text = JSON.stringify(value);
  } catch {
    return { error: "The value could not be stored." };
  }
  if (text.length > limit) return { error: "The value is too long." };
  return text;
}

/** Select value for a tool step, an agent database-call step, or a workflow step. */
export function stepTargetValue(
  step: Pick<WorkflowStepDef, "toolKey" | "agentId" | "callName" | "workflowId" | "callKind">,
): string {
  if (step.workflowId) return `workflow:${step.workflowId}`;
  if (step.agentId && step.callKind === "files") return `agentfile:${step.agentId}:${step.callName ?? ""}`;
  if (step.agentId) return `agentdb:${step.agentId}:${step.callName ?? ""}`;
  return step.toolKey;
}

export function readStepTarget(
  value: string,
): { toolKey: string } | { agentId: string; callName: string; callKind?: "files" } | { workflowId: string } | { error: string } {
  if (value.startsWith("workflow:")) {
    const workflowId = value.slice("workflow:".length);
    if (!WORKFLOW_ID.test(workflowId)) return { error: "Each workflow step needs a workflow you own." };
    return { workflowId };
  }
  if (value.startsWith("agentfile:")) {
    const parsed = readAgentTarget(value.slice("agentfile:".length), "file");
    if ("error" in parsed) return parsed;
    return { ...parsed, callKind: "files" };
  }
  if (value.startsWith("agentdb:")) {
    return readAgentTarget(value.slice("agentdb:".length), "database");
  }
  if (!TOOL_KEY.test(value)) return { error: "Each step needs an enabled tool, a database call, a file call, or a workflow." };
  return { toolKey: value };
}

function readAgentTarget(
  rest: string,
  kind: "database" | "file",
): { agentId: string; callName: string } | { error: string } {
  const split = rest.indexOf(":");
  const label = kind === "file" ? "file" : "database";
  if (split < 0) return { error: `Each ${label} step needs an agent you own.` };
  const agentId = rest.slice(0, split);
  const callName = rest.slice(split + 1);
  if (!AGENT_ID.test(agentId)) return { error: `Each ${label} step needs an agent you own.` };
  if (callName && !CALL_NAME.test(callName)) {
    return { error: `Name each ${label} call with letters, numbers, and underscores.` };
  }
  if (kind === "file" && !callName) return { error: "Name the file call." };
  return { agentId, callName };
}

export type WorkflowNestNode = {
  steps: readonly WorkflowStepDef[];
  ownerId: string;
  enabled: boolean;
};

/** Workflow ids named by these steps, including steps inside for each. */
export function workflowCallIds(steps: readonly WorkflowStepDef[]): string[] {
  const ids: string[] = [];
  for (const step of steps) {
    if (step.workflowId) ids.push(step.workflowId);
    if (step.foreachSteps) ids.push(...workflowCallIds(step.foreachSteps));
  }
  return ids;
}

/**
 * Refuse a self-call, a cycle, a call deeper than {@link MAX_WORKFLOW_NEST_DEPTH},
 * or a call to a workflow this owner does not have turned on.
 * `nodes` includes the workflow being saved, with the steps being saved.
 */
export function workflowNestError(
  rootId: string,
  ownerId: string,
  nodes: ReadonlyMap<string, WorkflowNestNode>,
): string | null {
  const walk = (id: string, stack: string[], depth: number): string | null => {
    if (depth > MAX_WORKFLOW_NEST_DEPTH) {
      return `A workflow call can nest at most ${MAX_WORKFLOW_NEST_DEPTH} workflows.`;
    }
    const nextStack = [...stack, id];
    for (const childId of workflowCallIds(nodes.get(id)?.steps ?? [])) {
      if (nextStack.includes(childId)) {
        return "A workflow cannot call itself, including through another workflow.";
      }
      const child = nodes.get(childId);
      if (!child || child.ownerId !== ownerId) return "Each workflow step needs a workflow you own.";
      if (!child.enabled) return "Turn that workflow on before this step can use it.";
      const error = walk(childId, nextStack, depth + 1);
      if (error) return error;
    }
    return null;
  };
  return walk(rootId, [], 1);
}

function readStepList(
  value: unknown,
  options: { allowForeach: boolean; max: number; seen: Set<string> },
): WorkflowStepDef[] | { error: string } {
  if (!Array.isArray(value)) return { error: "Send the steps as a list." };
  if (value.length > options.max) {
    return {
      error: options.allowForeach
        ? `Use at most ${options.max} steps.`
        : `Use at most ${options.max} steps inside for each.`,
    };
  }
  const steps: WorkflowStepDef[] = [];
  for (const item of value) {
    const step = readStep(item, options.allowForeach, options.seen);
    if ("error" in step) return step;
    steps.push(step);
  }
  return steps;
}

function readStep(
  value: unknown,
  allowForeach: boolean,
  seen: Set<string>,
): WorkflowStepDef | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "Each step needs an enabled tool, a database call, a workflow, a sleep, or a for each." };
  }
  const body = value as Record<string, unknown>;
  const id = typeof body.id === "string" && STEP_ID.test(body.id) ? body.id : newStepId();
  if (seen.has(id)) return { error: "Each step needs its own id." };
  seen.add(id);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_WORKFLOW_NAME) return { error: "Name each step." };

  const hasForeach =
    body.foreachItems !== undefined || (Array.isArray(body.foreachSteps) && body.foreachSteps.length > 0);
  const workflowId = typeof body.workflowId === "string" ? body.workflowId.trim() : "";
  const toolKey = typeof body.toolKey === "string" ? body.toolKey.trim() : "";
  const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
  const callName = typeof body.callName === "string" ? body.callName.trim() : "";
  const callKind = body.callKind === "files" ? "files" : body.callKind === "database" || body.callKind === undefined ? "database" : null;
  if (callKind === null) return { error: "Each step needs an enabled tool, a database call, a file call, a workflow, a sleep, or a for each." };
  if (hasForeach) {
    if (!allowForeach) return { error: "For each cannot nest another for each." };
    if (workflowId) return { error: "A for each step does not name a workflow." };
    return readForeachStep(body, id, name, seen);
  }

  const sleepMs = readSleepMs(body.sleepMs);
  if (sleepMs) {
    if (toolKey) return { error: "A sleep step does not name a tool." };
    if (agentId || callName || callKind === "files") return { error: "A sleep step does not name a database call." };
    if (workflowId) return { error: "A sleep step does not name a workflow." };
    if (sleepMs.length > MAX_STEP_JSON) return { error: "The sleep duration is too long." };
    const retries = body.retries === undefined ? 0 : body.retries;
    if (typeof retries !== "number" || !Number.isInteger(retries) || retries !== 0) {
      return { error: "Sleep does not use retries." };
    }
    return { id, name, toolKey: "", sleepMs, args: {}, retries: 0 };
  }

  if (body.args === undefined) return { error: "Each step needs an arguments object." };
  const argsText = jsonText(body.args, MAX_STEP_JSON);
  if (typeof argsText !== "string") return { error: "Each step's arguments must be JSON." };
  const retries = body.retries === undefined ? 1 : body.retries;
  if (typeof retries !== "number" || !Number.isInteger(retries) || retries < 0 || retries > MAX_STEP_RETRIES) {
    return { error: `Retries are a whole number from 0 to ${MAX_STEP_RETRIES}.` };
  }
  if (workflowId) {
    if (!WORKFLOW_ID.test(workflowId)) return { error: "Each workflow step needs a workflow you own." };
    if (toolKey) return { error: "A workflow step does not name a tool." };
    if (agentId || callName || callKind === "files") return { error: "A workflow step does not name a database call." };
    return { id, name, toolKey: "", workflowId, args: body.args, retries };
  }
  if (agentId) {
    const label = callKind === "files" ? "file" : "database";
    if (!AGENT_ID.test(agentId)) return { error: `Each ${label} step needs an agent you own.` };
    if (callName && !CALL_NAME.test(callName)) {
      return { error: `Name each ${label} call with letters, numbers, and underscores.` };
    }
    if (callKind === "files" && !callName) return { error: "Name the file call." };
    if (toolKey) return { error: `A ${label} step does not name a tool.` };
    return {
      id,
      name,
      toolKey: "",
      agentId,
      callName,
      ...(callKind === "files" ? { callKind: "files" as const } : {}),
      args: body.args,
      retries,
    };
  }
  if (!TOOL_KEY.test(toolKey)) {
    return { error: "Each step needs an enabled tool, a database call, a workflow, a sleep, or a for each." };
  }
  if (callName) return { error: "A tool step does not name a database call." };
  return { id, name, toolKey, args: body.args, retries };
}

function readSleepMs(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(value));
  return "";
}

function readForeachStep(
  body: Record<string, unknown>,
  id: string,
  name: string,
  seen: Set<string>,
): WorkflowStepDef | { error: string } {
  const foreachItems = typeof body.foreachItems === "string" ? body.foreachItems.trim() : "";
  if (!foreachItems) {
    return { error: "For each needs an items expression, for example {{steps.list}}." };
  }
  if (foreachItems.length > MAX_STEP_JSON) return { error: "The for each items expression is too long." };
  const children = readStepList(body.foreachSteps ?? [], {
    allowForeach: false,
    max: MAX_FOREACH_STEPS,
    seen,
  });
  if ("error" in children) return children;
  if (children.length === 0) return { error: "For each needs at least one step inside it." };
  if (typeof body.toolKey === "string" && body.toolKey.trim()) {
    return { error: "A for each step does not name a tool." };
  }
  if (typeof body.agentId === "string" && body.agentId.trim()) {
    return { error: "A for each step does not name a database call." };
  }
  if (typeof body.workflowId === "string" && body.workflowId.trim()) {
    return { error: "A for each step does not name a workflow." };
  }
  if (readSleepMs(body.sleepMs)) {
    return { error: "A for each step does not sleep." };
  }
  return {
    id,
    name,
    toolKey: "",
    foreachItems,
    foreachSteps: children,
    args: {},
    retries: 0,
  };
}

function inputSchemaError(text: string): string | null {
  if (text.length > MAX_STEP_JSON) return "The input schema is too long.";
  const parsed = parseJson(text);
  if ("error" in parsed) return "The input schema must be a JSON object.";
  if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return "The input schema must be a JSON object.";
  }
  const body = parsed.value as { type?: unknown };
  if (body.type !== undefined && body.type !== "object") return "The input schema must describe an object.";
  return readSchema(text) ? null : "The input schema must describe an object.";
}

function readSchema(text: string): {
  properties: Record<string, { type: string; description?: string }>;
  required: string[];
} | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed === "{}") return { properties: {}, required: [] };
  const parsed = parseJson(trimmed);
  if ("error" in parsed || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return null;
  }
  const body = parsed.value as {
    type?: unknown;
    properties?: unknown;
    required?: unknown;
  };
  if (body.type !== undefined && body.type !== "object") return null;
  const properties: Record<string, { type: string; description?: string }> = {};
  if (body.properties !== undefined) {
    if (!body.properties || typeof body.properties !== "object" || Array.isArray(body.properties)) return null;
    for (const [name, field] of Object.entries(body.properties)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) return null;
      const type = field && typeof field === "object" && typeof (field as { type?: unknown }).type === "string"
        ? (field as { type: string }).type
        : "string";
      const description =
        field && typeof field === "object" && typeof (field as { description?: unknown }).description === "string"
          ? (field as { description: string }).description
          : undefined;
      properties[name] = { type, ...(description ? { description } : {}) };
    }
  }
  const required = Array.isArray(body.required)
    ? body.required.filter((item): item is string => typeof item === "string" && item in properties)
    : [];
  return { properties, required };
}

function valueMatches(value: unknown, type: string): boolean {
  if (type === "string") return typeof value === "string";
  if (type === "number" || type === "integer") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "object") return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  if (type === "array") return Array.isArray(value);
  return true;
}

function mapString(text: string, context: StepContext): unknown {
  const exact = EXACT_REF.exec(text);
  if (exact) {
    if (exact[3] === "index") return context.index;
    return lookup(exact[1] ?? "", exact[2] ?? "", context);
  }
  if (!text.includes("{{")) return text;
  return text.replace(REF, (_full, root: string | undefined, path: string | undefined, indexToken: string | undefined) => {
    if (indexToken === "index") {
      return context.index === undefined ? "" : String(context.index);
    }
    const value = lookup(root ?? "", path ?? "", context);
    if (value === undefined || value === null) return "";
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  });
}

function lookup(root: string, path: string, context: StepContext): unknown {
  if (root === "index") return context.index;
  const base = root === "input" ? context.input : root === "item" ? context.item : context.steps;
  if (!path) return base;
  return dig(base, path.split(".").filter(Boolean));
}

function dig(value: unknown, path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (Array.isArray(current)) {
      const index = Number(key);
      if (!Number.isInteger(index) || String(index) !== key || index < 0 || index >= current.length) {
        return undefined;
      }
      current = current[index];
      continue;
    }
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function parseJson(text: string): { value: unknown } | { error: string } {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return { error: "Invalid JSON." };
  }
}
