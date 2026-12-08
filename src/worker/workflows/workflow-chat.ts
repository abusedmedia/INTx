import { isToolEnabled, toolPickerClosed } from "../../tools/select.ts";
import { completeText } from "../llm/llm-complete.ts";
import { resolveStoredAppModel } from "../llm/llm-config.ts";
import { editedHistory } from "../chat/edit-message.ts";
import { loadToolCatalog } from "../tools/tools.ts";
import { listWorkflowDatabaseCalls, workflowStepsError } from "./database-steps.ts";
import { workflowSavePlan } from "./workflow-builder-plan.ts";
import {
  mergeWorkflowTestNotes,
  readWorkflowTestNote,
  workflowChatPrompt,
  workflowChatReply,
  workflowChatView,
  workflowTestFromJob,
  type WorkflowChatDraft,
  type WorkflowTestNote,
} from "./workflow-chat-prompt.ts";
import {
  commitWorkflowChat,
  listJobs,
  listWorkflowMessages,
  listWorkflowsForOwner,
  readOwnedWorkflow,
  updateWorkflow,
  type WorkflowChatMessage,
  type WorkflowRecord,
} from "./store.ts";

const MAX_HISTORY = 24;
const MAX_CONTENT = 8000;
const MAX_REPLY = 8000;

export async function replyWorkflowChat(
  env: Env,
  userId: string,
  workflowId: string,
  content: string,
  messageId: string | undefined,
  testValue: unknown,
  signal?: AbortSignal,
): Promise<{ workflow: WorkflowRecord; messages: WorkflowChatMessage[]; stepsChanged: boolean } | { error: string }> {
  const current = await readOwnedWorkflow(env, userId, workflowId);
  if (!current) return { error: "Workflow not found." };
  const listed = await listWorkflowMessages(env, workflowId);
  const history = editedHistory(listed, messageId);
  if ("error" in history) return history;

  const model = await resolveStoredAppModel(env);
  if (!model.model.trim()) return { error: "Add a model in Settings." };
  const [catalog, test] = await Promise.all([
    workflowChatCatalog(env, userId),
    testForPrompt(env, workflowId, testValue),
  ]);
  const system = workflowChatPrompt({
    workflow: workflowChatView(current),
    tools: catalog.tools,
    databaseCalls: catalog.databaseCalls,
    workflows: catalog.workflows.filter((workflow) => workflow.id !== workflowId),
    test,
  });

  let text = "";
  try {
    text = await completeText(
      env,
      [
        { role: "system", content: system },
        ...history.history.slice(-MAX_HISTORY).map((message) => ({
          role: message.role,
          content: message.content.slice(0, MAX_CONTENT),
        })),
        { role: "user", content: content.slice(0, MAX_CONTENT) },
      ],
      model,
      {
        maxTokens: 4096,
        signal,
        spend: { consumerKind: "build", consumerId: workflowId, personId: userId, trigger: "build" },
      },
    );
  } catch (error) {
    if (signal?.aborted) return { error: "Stopped." };
    return { error: error instanceof Error ? error.message : "The workflow could not be written." };
  }
  if (signal?.aborted) return { error: "Stopped." };

  const turned = workflowChatReply(text);
  const applied = await applyChatDraft(env, userId, current, turned.draft);
  if ("error" in applied) return applied;
  const assistant = [turned.reply, turned.error, applied.note].filter((part) => part && part.trim()).join(" ").trim();
  if (!assistant) return { error: "The model did not return a workflow." };
  await commitWorkflowChat(env, workflowId, {
    userContent: content,
    assistantContent: assistant.slice(0, MAX_REPLY),
    dropIds: history.dropIds,
  });
  const saved = applied.workflow ?? current;
  return {
    workflow: saved,
    messages: await listWorkflowMessages(env, workflowId),
    stepsChanged: applied.stepsChanged,
  };
}

async function applyChatDraft(
  env: Env,
  userId: string,
  current: WorkflowRecord,
  draft: WorkflowChatDraft | null,
): Promise<{ workflow: WorkflowRecord | null; stepsChanged: boolean; note: string | null } | { error: string }> {
  if (!draft) return { workflow: null, stepsChanged: false, note: null };
  const plan = workflowSavePlan(current, draftArgs(draft));
  if ("error" in plan) {
    return { workflow: null, stepsChanged: false, note: `${plan.error} The previous workflow was kept.` };
  }
  if (plan.stepsSent) {
    const invalid = await workflowStepsError(env, userId, plan.definition.steps, await callableToolKeys(env), current.id);
    if (invalid) return { workflow: null, stepsChanged: false, note: `${invalid} The previous workflow was kept.` };
  }
  const stepsChanged = JSON.stringify(current.steps) !== JSON.stringify(plan.definition.steps);
  const changed =
    stepsChanged ||
    current.name !== plan.definition.name ||
    current.description !== plan.definition.description ||
    current.inputSchema !== plan.definition.inputSchema ||
    current.outputMap !== plan.definition.outputMap;
  if (!changed) return { workflow: current, stepsChanged: false, note: null };
  const saved = await updateWorkflow(env, userId, current.id, plan.definition);
  if (!saved) return { error: "Workflow not found." };
  if ("error" in saved) return { workflow: null, stepsChanged: false, note: `${saved.error} The previous workflow was kept.` };
  return { workflow: saved, stepsChanged, note: null };
}

async function testForPrompt(env: Env, workflowId: string, testValue: unknown): Promise<WorkflowTestNote | null> {
  const latest = (await listJobs(env, workflowId, 1))[0];
  const stored = latest ? workflowTestFromJob(latest) : null;
  return mergeWorkflowTestNotes(stored, readWorkflowTestNote(testValue));
}

async function workflowChatCatalog(env: Env, ownerId: string): Promise<{
  tools: { key: string; name: string; description: string; parameters: string[] }[];
  databaseCalls: Awaited<ReturnType<typeof listWorkflowDatabaseCalls>>;
  workflows: { id: string; name: string; description: string }[];
}> {
  const [catalog, databaseCalls, owned] = await Promise.all([
    loadToolCatalog(env),
    listWorkflowDatabaseCalls(env, ownerId),
    listWorkflowsForOwner(env, ownerId),
  ]);
  const tools = catalog.tools
    .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
    .map((plugin) => ({
      key: plugin.key,
      name: plugin.name,
      description: plugin.description,
      parameters: Object.keys(plugin.parameters.properties).slice(0, 24),
    }));
  const workflows = owned
    .filter((workflow) => workflow.enabled)
    .map((workflow) => ({ id: workflow.id, name: workflow.name, description: workflow.description }));
  return { tools, databaseCalls, workflows };
}

function draftArgs(draft: WorkflowChatDraft): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  if (draft.name !== undefined) args.name = draft.name;
  if (draft.description !== undefined) args.description = draft.description;
  if (draft.inputSchema !== undefined) args.inputSchema = draft.inputSchema;
  if (draft.steps !== undefined) args.steps = draft.steps;
  if (draft.outputMap !== undefined) args.outputMap = draft.outputMap;
  return args;
}

async function callableToolKeys(env: Env): Promise<Set<string>> {
  const catalog = await loadToolCatalog(env);
  return new Set(
    catalog.tools
      .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
      .map((plugin) => plugin.key),
  );
}
