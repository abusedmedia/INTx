import { choiceWidgetPrompt } from "../../widgets/registry.ts";
import { choiceWidgetReply, withoutChoiceWidget } from "../../widgets/choice.ts";

export const MAX_WORKFLOW_MESSAGE = 4000;
export const MAX_WORKFLOW_TEST_JSON = 8000;

const MAX_CATALOG = 40;
const MAX_TEST_STEPS = 28;
const STEP_ID = /^s_[a-z0-9]{8}$/;
const DRAFT_FIELDS = ["name", "description", "inputSchema", "steps", "outputMap"] as const;

export type WorkflowChatDraft = {
  name?: string;
  description?: string;
  inputSchema?: unknown;
  steps?: unknown;
  outputMap?: unknown;
};

export type WorkflowTestStep = {
  id: string;
  name?: string;
  status?: string;
  input?: unknown;
  output?: unknown;
  error?: string | null;
};

/** A job, or a step test still on the page. Passed to the model, not stored on the message. */
export type WorkflowTestNote = {
  input?: unknown;
  status?: string;
  error?: string | null;
  output?: unknown;
  steps?: WorkflowTestStep[];
};

export type WorkflowChatCatalogTool = {
  key: string;
  name: string;
  description: string;
  parameters: string[];
};

export type WorkflowChatCatalogCall = {
  agentId: string;
  callName: string;
  label: string;
};

export type WorkflowChatCatalogWorkflow = {
  id: string;
  name: string;
  description: string;
};

export function workflowChatPrompt(input: {
  workflow: Record<string, unknown>;
  tools: readonly WorkflowChatCatalogTool[];
  databaseCalls: readonly WorkflowChatCatalogCall[];
  fileCalls?: readonly WorkflowChatCatalogCall[];
  workflows: readonly WorkflowChatCatalogWorkflow[];
  test: WorkflowTestNote | null;
}): string {
  return [
    workflowChatInstructions(),
    "The current workflow follows. Change only what the person asks for, and return the whole workflow.",
    "```json",
    JSON.stringify(input.workflow),
    "```",
    "Tools a step may call:",
    catalogLines(
      input.tools.map((tool) => {
        const inputs = tool.parameters.slice(0, 12);
        const text = tool.description.replace(/\s+/g, " ").trim().slice(0, 240);
        return `${tool.key} (${tool.name}): ${text}${inputs.length ? ` Inputs: ${inputs.join(", ")}.` : ""}`;
      }),
      "No enabled tools are available.",
      "More tools are enabled. Use one of those keys.",
    ),
    "Database calls a step may use:",
    catalogLines(
      input.databaseCalls.map((call) => `${call.agentId} ${call.callName} (${call.label})`),
      "No enabled database calls are available.",
      "More database calls are enabled. Use one of those agent ids and call names.",
    ),
    "File calls a step may use. Set callKind to files and leave toolKey empty:",
    catalogLines(
      (input.fileCalls ?? []).map((call) => `${call.agentId} ${call.callName} (${call.label})`),
      "No enabled file calls are available.",
      "More file calls are enabled. Use one of those agent ids and call names.",
    ),
    "Workflows a step may call:",
    catalogLines(
      input.workflows.map((workflow) => {
        const text = workflow.description.replace(/\s+/g, " ").trim().slice(0, 240);
        return `${workflow.id} (${workflow.name})${text ? `: ${text}` : ""}`;
      }),
      "No other enabled workflows are available.",
      "More workflows are enabled. Use one of those ids.",
    ),
    testSection(input.test),
  ].join("\n");
}

export function workflowChatReply(text: string): {
  draft: WorkflowChatDraft | null;
  reply: string;
  error: string | null;
} {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const choice = choiceWidgetReply(text);
  if (fenced) {
    const draft = acceptWorkflowDraft(fenced[1] ?? "");
    if (draft && !("error" in draft)) {
      const reply = text.replace(/```(?:json)?\s*[\s\S]*?```/gi, "").trim();
      const cleaned = choiceWidgetReply(reply) ? withoutChoiceWidget(reply) : reply;
      return { draft, reply: cleaned || "Updated the workflow.", error: null };
    }
    if (draft && "error" in draft) {
      const reply = text.replace(/```(?:json)?\s*[\s\S]*?```/gi, "").trim();
      if (choice && !reply) return { draft: null, reply: choice, error: null };
      return { draft: null, reply, error: draft.error };
    }
  }
  if (choice) return { draft: null, reply: choice, error: null };
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    const draft = acceptWorkflowDraft(trimmed);
    if (draft && !("error" in draft)) return { draft, reply: "Updated the workflow.", error: null };
    if (draft && "error" in draft) return { draft: null, reply: "", error: draft.error };
  }
  return { draft: null, reply: trimmed, error: null };
}

/** Keep a test note small enough to put in the prompt. A bad shape is ignored. */
export function readWorkflowTestNote(value: unknown): WorkflowTestNote | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const note: WorkflowTestNote = {};
  if ("input" in body) note.input = clipJson(body.input, 2000);
  if (typeof body.status === "string" && body.status.trim()) note.status = body.status.trim().slice(0, 20);
  if (typeof body.error === "string") note.error = body.error.slice(0, 500);
  else if (body.error === null) note.error = null;
  if ("output" in body) note.output = clipJson(body.output, 3000);
  if (Array.isArray(body.steps)) {
    const steps: WorkflowTestStep[] = [];
    for (const item of body.steps) {
      if (steps.length >= MAX_TEST_STEPS) break;
      const step = readTestStep(item);
      if (step) steps.push(step);
    }
    if (steps.length > 0) note.steps = steps;
  }
  if (!hasTest(note)) return null;
  return fitTestNote(note);
}

/**
 * A page job replaces the stored run. A step test still on the page overlays that run,
 * so the model sees the step output and the rest of the latest job.
 */
export function mergeWorkflowTestNotes(
  stored: WorkflowTestNote | null,
  sent: WorkflowTestNote | null,
): WorkflowTestNote | null {
  if (!sent) return stored;
  if (sent.status || !stored) return sent;
  const byId = new Map<string, WorkflowTestStep>();
  for (const step of stored.steps ?? []) byId.set(step.id, step);
  for (const step of sent.steps ?? []) {
    const prior = byId.get(step.id);
    byId.set(step.id, prior ? { ...prior, ...step } : step);
  }
  return readWorkflowTestNote({
    ...stored,
    ...("input" in sent ? { input: sent.input } : {}),
    steps: [...byId.values()],
  });
}

export function workflowTestFromJob(job: {
  status: string;
  input: unknown;
  output: unknown;
  error: string | null;
  steps: readonly {
    id: string;
    name: string;
    status: string;
    input: unknown;
    output: unknown;
    error: string | null;
  }[];
}): WorkflowTestNote | null {
  return readWorkflowTestNote({
    input: job.input,
    status: job.status,
    error: job.error,
    output: job.output,
    steps: job.steps.map((step) => ({
      id: step.id,
      name: step.name,
      status: step.status,
      input: step.input,
      output: step.output,
      error: step.error,
    })),
  });
}

export function workflowChatView(workflow: {
  name: string;
  description: string;
  inputSchema: string;
  steps: unknown;
  outputMap: string;
}): Record<string, unknown> {
  return {
    name: workflow.name,
    description: workflow.description,
    inputSchema: parseOrRaw(workflow.inputSchema),
    steps: workflow.steps,
    outputMap: workflow.outputMap.trim() ? parseOrRaw(workflow.outputMap) : "",
  };
}

function workflowChatInstructions(): string {
  return [
    "You help the person write one INTx workflow. A workflow runs enabled tools, database calls, and workflows in order. It does not call a model.",
    "Answer in plain sentences. Settings and Triggers are edited in the sidebar, and you cannot change them. Do not change enabled, folder, or preferred.",
    "Only when creating or changing the workflow, also return the whole workflow as one JSON object in a json fence.",
    "When you are only answering or guiding, do not return a json fence.",
    "When the person asks for a change, return the whole workflow again and keep what they did not mention.",
    "The object has name, description, inputSchema, steps, and outputMap.",
    "name is a short label. description says what the workflow does.",
    'inputSchema is a JSON object schema with type "object", or that schema as text.',
    "outputMap is a JSON object of templates, that object as text, or an empty string to return the last step. An empty step list with an empty outputMap returns the input.",
    "steps is the full list, at most 20. Keep the id of a step you keep, so {{steps.stepId}} still points at it. A new step may omit id. When you set an id, use s_ and 8 hex characters.",
    "A step is a tool, a database call, a workflow, a sleep, or a for each.",
    "Tool step: id, name, toolKey from the tools list, args object, retries as a whole number from 0 to 5.",
    "Database step: id, name, agentId, callName from the database calls list, args object, retries. callName is an empty string when that agent has one unnamed call. Do not set toolKey on a database step.",
    "Workflow step: id, name, workflowId from the workflows list, args object, retries. Do not set toolKey, agentId, or callName. The step starts that workflow and waits until it finishes. The step stops after 30 minutes, and a retry starts a new job. The output is an object with jobId, status, output, and error. A workflow cannot call itself, including through another workflow. A call chain can include at most 3 workflows.",
    "Sleep step: id, name, sleepMs. sleepMs is a template that resolves to a whole number of milliseconds from 0 to 86400000, such as 5000 or {{input.delayMs}}. Do not set toolKey, agentId, callName, workflowId, args, or retries. The output is { sleptMs }.",
    "For each: id, name, foreachItems, foreachSteps. foreachItems is a template that resolves to an array, such as {{input.rows}} or {{steps.s_abcd1234}}. foreachSteps holds 1 to 8 tool, database, workflow, or sleep steps. For each cannot nest another for each. For each runs one item at a time. At most 200 items.",
    "Templates: {{input.path}}, {{steps.stepId.path}}, and inside for each {{item}}, {{item.path}}, and {{index}}. A string that is only a reference keeps the value's type.",
    "Each tool must be one of the tools listed below. Each database call must be one of the database calls listed below. Each workflow must be one of the workflows listed below.",
    'Example: {"name":"Sync","description":"Copies a row.","inputSchema":{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]},"steps":[{"id":"s_abcd1234","name":"Fetch","toolKey":"sheets_read","args":{"q":"{{input.city}}"},"retries":1}],"outputMap":""}',
    "When the person must choose before you can continue, the reply is a widget and nothing else.",
    choiceWidgetPrompt(),
    "Use that widget reply only for the choice.",
  ].join("\n");
}

function catalogLines(lines: string[], empty: string, overflow: string): string {
  if (lines.length === 0) return empty;
  const shown = lines.slice(0, MAX_CATALOG);
  if (lines.length > MAX_CATALOG) shown.push(overflow);
  return shown.join("\n");
}

function testSection(test: WorkflowTestNote | null): string {
  if (!test) return "No test has been run for this workflow yet.";
  return [
    "The latest test follows. Use it when the person asks about a result, an error, or a change based on what ran.",
    "A full run has status, output, and error. Each step has its id, status, input, output, and error.",
    "A for-each step output is { items: [{ index, item, steps }] }. A step test that did not start a job is a step entry with output.",
    "Do not copy the test into the workflow JSON.",
    "```json",
    JSON.stringify(test),
    "```",
  ].join("\n");
}

function acceptWorkflowDraft(text: string): WorkflowChatDraft | { error: string } | null {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const present = DRAFT_FIELDS.filter((key) => key in body);
  if (present.length === 0) return null;
  if ("name" in body && typeof body.name !== "string") return { error: "Name the workflow." };
  if ("description" in body && typeof body.description !== "string") return { error: "Keep the description as text." };
  if ("steps" in body && !Array.isArray(body.steps)) return { error: "Send the steps as a list." };
  const draft: WorkflowChatDraft = {};
  if (typeof body.name === "string") draft.name = body.name;
  if (typeof body.description === "string") draft.description = body.description;
  if ("inputSchema" in body) draft.inputSchema = body.inputSchema;
  if (Array.isArray(body.steps)) draft.steps = body.steps;
  if ("outputMap" in body) draft.outputMap = body.outputMap;
  return draft;
}

function readTestStep(value: unknown): WorkflowTestStep | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.id !== "string" || !STEP_ID.test(body.id)) return null;
  const step: WorkflowTestStep = { id: body.id };
  if (typeof body.name === "string" && body.name.trim()) step.name = body.name.trim().slice(0, 80);
  if (typeof body.status === "string" && body.status.trim()) step.status = body.status.trim().slice(0, 20);
  if ("input" in body) step.input = clipJson(body.input, 1000);
  if ("output" in body) step.output = clipJson(body.output, 1500);
  if (typeof body.error === "string") step.error = body.error.slice(0, 500);
  else if (body.error === null) step.error = null;
  return step;
}

function hasTest(note: WorkflowTestNote): boolean {
  return "input" in note || "status" in note || "error" in note || "output" in note || Boolean(note.steps?.length);
}

function fitTestNote(note: WorkflowTestNote): WorkflowTestNote {
  if (jsonLength(note) <= MAX_WORKFLOW_TEST_JSON) return note;
  const smaller: WorkflowTestNote = {
    ...note,
    ...("input" in note ? { input: clipJson(note.input, 400) } : {}),
    ...("output" in note ? { output: clipJson(note.output, 800) } : {}),
    ...(note.steps
      ? {
          steps: note.steps.map((step) => ({
            ...step,
            ...("input" in step ? { input: clipJson(step.input, 200) } : {}),
            ...("output" in step ? { output: clipJson(step.output, 400) } : {}),
          })),
        }
      : {}),
  };
  if (jsonLength(smaller) <= MAX_WORKFLOW_TEST_JSON) return smaller;
  return {
    ...("status" in smaller ? { status: smaller.status } : {}),
    ...("error" in smaller ? { error: smaller.error } : {}),
    ...("output" in smaller ? { output: clipJson(smaller.output, 500) } : {}),
    ...(smaller.steps
      ? {
          steps: smaller.steps.map((step) => ({
            id: step.id,
            ...(step.name ? { name: step.name } : {}),
            ...(step.status ? { status: step.status } : {}),
            ...(step.error !== undefined ? { error: step.error } : {}),
          })),
        }
      : {}),
  };
}

function clipJson(value: unknown, limit: number): unknown {
  let text = "";
  try {
    text = JSON.stringify(value) ?? "";
  } catch {
    return null;
  }
  if (text.length <= limit) return value;
  if (typeof value === "string") return value.slice(0, limit);
  return { preview: text.slice(0, limit) };
}

function jsonLength(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return MAX_WORKFLOW_TEST_JSON + 1;
  }
}

function parseOrRaw(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
