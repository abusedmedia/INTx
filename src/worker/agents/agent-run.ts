import {
  acceptFreeReply,
  ResponseModelError,
  type ResponseField,
  type ResponseSchema,
} from "../../response-model.ts";
import { INTERFACE_WIDGET } from "../../widgets/interface/widget.ts";
import { acceptWidgetReply, readWidgetReply, textWidgetReply } from "../../widgets/registry.ts";
import { allowedWidgetTypes } from "../../widgets/access.ts";
import {
  DOCUMENT_READ,
  DOCUMENT_READ_LABEL,
  DOCUMENT_READ_TOOL,
} from "./agent-documents.ts";
import { readAgentStoreSchema, runAgentDocumentRead, runAgentStore, startAgentTurn } from "./agent-stub";
import { AGENT_FILES, AGENT_FILES_LABEL, AGENT_FILES_TOOL, runAgentFiles } from "./agent-files";
import { AGENT_STORE_LABELS, AGENT_STORE_TOOLS } from "./agent-store";
import { artifactsEnabled } from "../../tools/artifacts/binding";
import { buildAgentSystemPrompt, type AgentReplyMode } from "../chat/chat-prompt";
import { databaseProposalCorrection, databaseProposalReply } from "../apps/app-database-proposal.ts";
import { asksForEntityConfig, withEntityConfig } from "../chat/entity-config";
import { loadAgentEntityConfig } from "../chat/entity-config-load";
import { interfacePromptForMessages } from "../apps/apps-db";
import { selectAgentDbCall } from "./agent-db-call";
import { readAgentDbCalls } from "./agent-db-call-db";
import { runAgentDbContract } from "./agent-db-run";
import { selectAgentFileCall } from "./agent-file-call";
import { readAgentFileCalls } from "./agent-file-call-db";
import { runAgentFileContract } from "./agent-file-run";
import { listSelectedAgentTools } from "./agent-callables";
import { listSelectedWorkflowTools, agentMayRunWorkflow } from "../workflows/grants";
import { startWorkflowJob, waitForWorkflowJob } from "../workflows/execute";
import { getAgentById } from "./agents-db";
import type { ChatStep } from "../chat/chat-steps";
import { findAllowedModel, ratesForModel } from "../../llm-providers";
import { chargeFromPricing } from "../../cost.ts";
import { sumCostUsd, sumUsage, type LlmUsage } from "../../llm-usage.ts";
import { completeLlm, type LlmCompletion, type LlmTool, type LlmToolCall, type LlmTurnMessage } from "../llm/llm-complete";
import { readLlmPublic, readLlmRuntime } from "../llm/llm-config";
import type { RunProgress, RunTurnUsage } from "../activities/run-progress";
import { preparePluginCall } from "../tools/tool-preset.ts";
import { noteToolResult } from "../tools/tool-trigger-run";
import { listToolsForAgent, pluginToLlmTool, runPlugin } from "../tools/tools";
import { readTriggers, type FunctionTool } from "../triggers/triggers-db";
import { readRun, type RunEconomics } from "../activities/runs-db";
import { nextRunWait, TURN_WAIT_MS, type WaitClock } from "./turn-wait";
import { widgetTypesForUser } from "../access/widget-access";
import { inputFromToolArguments, webhookUrlError } from "../triggers/triggers";

const MAX_TOOL_STEPS = 5;
const MAX_OUTPUT = 8000;

export type AgentRunTrigger = "chat" | "schedule" | "api" | "function";

export type WebhookPayload = {
  agentId: string;
  runId: string;
  trigger: AgentRunTrigger;
  input: string;
  output: string;
  status: "done" | "error";
  error: string | null;
};

export type TurnResult = {
  text: string;
  steps: ChatStep[];
  thought: string;
  economics: RunEconomics;
};

export type InvokeResult = {
  ran: boolean;
  ok: boolean;
  runId: string;
  input: string;
  output: string;
  error: string | null;
};

type ConversationMessage = { role: "user" | "assistant"; content: string };

export async function runTurn(
  env: Env,
  options: {
    ownerId: string;
    agentId: string;
    name: string;
    instructions: string;
    provider: string;
    model: string;
    jsonSchema?: ResponseSchema | null;
    replyMode?: AgentReplyMode;
    messages: ConversationMessage[];
    visited: string[];
    chatUserId?: string;
    /** Signed-in person who started the turn, when there is one. */
    callUserId?: string;
    /** Person whose private database and documents this turn uses. */
    storeUserId?: string;
    onProgress?: (progress: RunProgress) => void;
    signal?: AbortSignal;
    runId?: string;
  },
): Promise<TurnResult> {
  const plugins = await listToolsForAgent(env, options.agentId, options.callUserId ?? "");
  const functions = await listSelectedAgentTools(env, options.ownerId, options.agentId, options.visited);
  const filesOn = artifactsEnabled(env);
  const taken = new Set<string>([
    ...AGENT_STORE_TOOLS.map((tool) => tool.name),
    DOCUMENT_READ,
    ...(filesOn ? [AGENT_FILES] : []),
    ...plugins.map((plugin) => plugin.key),
    ...functions.map((fn) => fn.name),
  ]);
  const workflowTools = await listSelectedWorkflowTools(env, options.ownerId, options.agentId, taken);
  const callables = [...functions, ...workflowTools];
  const tools = [
    ...AGENT_STORE_TOOLS,
    DOCUMENT_READ_TOOL,
    ...(filesOn ? [AGENT_FILES_TOOL] : []),
    ...plugins.map(pluginToLlmTool),
    ...callables.map((fn) => ({
      name: fn.name,
      description: fn.description,
      parameters: fn.parameters,
    })),
  ];
  const displayNames = new Map<string, string>([
    ...plugins.map((plugin) => [plugin.key, plugin.name] as const),
    ...callables.map((fn) =>
      [fn.name, fn.workflowId ? fn.agentName : fn.dbCallName ? `${fn.agentName} · ${fn.dbCallName}` : fn.agentName] as const,
    ),
    ...AGENT_STORE_LABELS,
    [DOCUMENT_READ, DOCUMENT_READ_LABEL],
    ...(filesOn ? [[AGENT_FILES, AGENT_FILES_LABEL] as const] : []),
  ]);

  const jsonSchema = options.jsonSchema ?? null;
  const replyMode: AgentReplyMode = options.replyMode ?? (jsonSchema ? "json" : "widget");
  const agent = { provider: options.provider, model: options.model };
  const [namedInterfaces, widgetTypes] = await Promise.all([
    options.chatUserId && replyMode === "widget"
      ? interfacePromptForMessages(env, options.chatUserId, options.messages)
      : Promise.resolve({ prompt: "", ids: [] as string[], inputs: new Map<string, ResponseField[]>() }),
    options.chatUserId ? widgetTypesForUser(env, options.chatUserId) : Promise.resolve(allowedWidgetTypes([])),
  ]);
  const interfaceContext = widgetTypes.includes(INTERFACE_WIDGET)
    ? namedInterfaces
    : { prompt: "", ids: [] as string[], inputs: new Map<string, ResponseField[]>() };
  const appIds = new Set(interfaceContext.ids);
  const allowedTypes = new Set(widgetTypes);
  const storeUserId = options.storeUserId || options.ownerId;
  const storeSchema = await readAgentStoreSchema(env, options.ownerId, options.agentId, storeUserId);
  const latestUser = [...options.messages].reverse().find((message) => message.role === "user")?.content ?? "";
  const entityConfig = asksForEntityConfig(latestUser)
    ? await loadAgentEntityConfig(
        env,
        options.chatUserId || options.ownerId,
        options.agentId,
        {
          name: options.name,
          provider: options.provider,
          model: options.model,
        },
      )
    : null;
  let messages: LlmTurnMessage[] = [
    {
      role: "system",
      content: withEntityConfig(
        buildAgentSystemPrompt(
          options.instructions,
          tools,
          jsonSchema,
          interfaceContext.prompt,
          widgetTypes,
          storeSchema,
          Boolean(options.chatUserId),
          replyMode,
          Boolean(options.chatUserId && options.chatUserId === options.ownerId),
          filesOn,
        ),
        entityConfig,
      ),
    },
    ...options.messages,
  ];
  let answer = "";
  const steps: ChatStep[] = [];
  const thoughts: string[] = [];
  const turnLog: RunProgress["turnLog"] = [];
  const callUsages: (RunTurnUsage | undefined)[] = [];
  let turns = 0;
  const [llmPublic, runtime] = await Promise.all([
    readLlmPublic(env),
    readLlmRuntime(env, agent),
  ]);
  const allowedModel = findAllowedModel(llmPublic.allowed, runtime.provider, runtime.model, llmPublic.custom);
  const runtimeRates = ratesForModel(allowedModel);
  const modelPricing = {
    ...runtimeRates,
    tokensPerCall: allowedModel?.tokensPerCall ?? 0,
  };
  const spendPerson = options.callUserId || options.ownerId;
  const show = (status: string, partial = "") => {
    if (!options.onProgress) return;
    options.onProgress({
      thought: [...thoughts, partial.trim()].filter(Boolean).join("\n\n"),
      steps,
      status,
      turns,
      turnLog,
    });
  };
  const note = (partial = "") => show("Thinking…", partial);
  const priceTurn = (usage: LlmUsage | undefined): RunTurnUsage | undefined => {
    if (!usage) return undefined;
    return {
      ...usage,
      provider: runtime.provider,
      model: runtime.model,
      costUsd: chargeFromPricing(usage, modelPricing).costUsd,
    };
  };
  const callModel = async (history: LlmTurnMessage[], modelTools: LlmTool[], schema?: ResponseSchema) => {
    const result = await completeLlm(env, history, modelTools, agent, {
      ...(schema ? { responseSchema: schema } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      onUpdate: (update) => note(update.thought),
      spend: {
        consumerKind: "agent",
        consumerId: options.agentId,
        personId: spendPerson,
        trigger: "agent",
        ...(options.runId ? { parentRunId: options.runId } : {}),
      },
    });
    callUsages.push(priceTurn(result.usage));
    return result;
  };
  const ask = async (history: LlmTurnMessage[], modelTools: LlmTool[]) => {
    turns += 1;
    note();
    const result = await callModel(history, modelTools);
    const thought = result.thought.trim();
    if (thought) thoughts.push(thought);
    const usage = callUsages[callUsages.length - 1];
    turnLog.push({
      turn: turns,
      thought,
      text: result.text.trim(),
      reply: "",
      ...(usage ? { usage } : {}),
    });
    note();
    return result;
  };
  const finishTurn = (reply: string) => {
    answer = reply;
    const last = turnLog[turnLog.length - 1];
    if (last) last.reply = reply;
    show("Done");
  };

  note();

  for (let step = 0; step < MAX_TOOL_STEPS; step += 1) {
    if (options.signal?.aborted) throw new DOMException("Stopped.", "AbortError");
    const result = await ask(messages, tools);
    if (result.toolCalls.length === 0) {
      finishTurn(
        await finalAnswer(
          replyMode,
          callModel,
          messages,
          jsonSchema,
          result.text,
          thoughts,
          appIds,
          interfaceContext.inputs,
          allowedTypes,
          note,
        ),
      );
      break;
    }

    messages.push({
      role: "assistant",
      content: result.text,
      toolCalls: result.toolCalls,
      ...(result.replay ? { replay: result.replay } : {}),
    });

    let preface = result.text.trim();
    for (const call of result.toolCalls) {
      const toolName = displayNames.get(call.name) ?? call.name;
      show(`Calling ${toolName}…`);
      let toolContent: string;
      try {
        toolContent = await executeToolCall(
          env,
          call,
          plugins,
          callables,
          options.visited,
          options.ownerId,
          options.agentId,
          options.callUserId ?? "",
          storeUserId,
          {
            consumerKind: "agent",
            consumerId: options.agentId,
            personId: spendPerson,
            trigger: "agent",
            ...(options.runId ? { parentRunId: options.runId } : {}),
          },
        );
      } catch (error) {
        toolContent = JSON.stringify({
          error: error instanceof Error ? error.message : "The tool call failed.",
        });
      }
      steps.push({
        name: toolName,
        arguments: JSON.stringify(call.arguments),
        result: toolContent,
        note: preface,
        turn: turns,
      });
      preface = "";
      messages.push({
        role: "tool",
        name: call.name,
        toolCallId: call.id,
        content: toolContent,
      });
    }
  }

  if (options.signal?.aborted) throw new DOMException("Stopped.", "AbortError");
  if (!answer && replyMode === "json" && jsonSchema) {
    finishTurn(await jsonAnswer(callModel, messages, jsonSchema, "", thoughts, note));
  } else if (!answer) {
    const final = await ask(messages, tools);
    finishTurn(
      await finalAnswer(
        replyMode,
        callModel,
        messages,
        jsonSchema,
        final.text,
        thoughts,
        appIds,
        interfaceContext.inputs,
        allowedTypes,
        note,
      ),
    );
  }
  if (!answer) {
    finishTurn(
      replyMode === "widget"
        ? textWidgetReply("I could not produce a reply.", MAX_OUTPUT)
        : "I could not produce a reply.",
    );
  }

  const totals = sumUsage(callUsages.map((entry) => (entry ? usageOf(entry) : undefined)));
  return {
    text: replyMode === "widget" ? answer.slice(0, MAX_OUTPUT) : answer,
    steps,
    thought: thoughts.join("\n\n"),
    economics: {
      provider: runtime.provider,
      model: runtime.model,
      promptTokens: totals?.promptTokens ?? null,
      completionTokens: totals?.completionTokens ?? null,
      totalTokens: totals?.totalTokens ?? null,
      costUsd: sumCostUsd(callUsages.map((entry) => entry?.costUsd)),
    },
  };
}

function usageOf(entry: RunTurnUsage): LlmUsage {
  return {
    promptTokens: entry.promptTokens,
    completionTokens: entry.completionTokens,
    totalTokens: entry.totalTokens,
  };
}

type ModelCall = (messages: LlmTurnMessage[], tools: LlmTool[], schema?: ResponseSchema) => Promise<LlmCompletion>;

async function finalAnswer(
  replyMode: AgentReplyMode,
  callModel: ModelCall,
  messages: LlmTurnMessage[],
  schema: ResponseSchema | null,
  draft: string,
  thoughts: string[],
  appIds: ReadonlySet<string>,
  inputFields: ReadonlyMap<string, ResponseField[]>,
  allowedTypes: ReadonlySet<string>,
  note: (partial?: string) => void,
): Promise<string> {
  if (replyMode === "json" && schema) {
    return jsonAnswer(callModel, messages, schema, draft, thoughts, note);
  }
  if (replyMode === "text") {
    return textAnswer(draft);
  }
  return widgetAnswer(callModel, messages, draft, thoughts, appIds, inputFields, allowedTypes, note);
}

function textAnswer(draft: string): string {
  const text = draft.trim() || "I could not produce a reply.";
  return text.slice(0, MAX_OUTPUT);
}

async function jsonAnswer(
  callModel: ModelCall,
  messages: LlmTurnMessage[],
  schema: ResponseSchema,
  draft: string,
  thoughts: string[],
  note: (partial?: string) => void,
): Promise<string> {
  const accepted = acceptJson(draft);
  if (accepted) return accepted;
  const continued: LlmTurnMessage[] = draft.trim()
    ? [
        ...messages,
        { role: "assistant", content: draft },
        { role: "user", content: "Reply with only the JSON value." },
      ]
    : messages;
  note();
  const forced = await callModel(continued, [], schema);
  if (forced.thought.trim()) thoughts.push(forced.thought.trim());
  note();
  const json = acceptJson(forced.text);
  if (!json) throw new ResponseModelError();
  return json;
}

async function widgetAnswer(
  callModel: ModelCall,
  messages: LlmTurnMessage[],
  draft: string,
  thoughts: string[],
  appIds: ReadonlySet<string>,
  inputFields: ReadonlyMap<string, ResponseField[]>,
  allowedTypes: ReadonlySet<string>,
  note: (partial?: string) => void,
): Promise<string> {
  const accepted = boundWidget(draft, appIds, inputFields, allowedTypes);
  if (accepted) return accepted;
  const correction =
    databaseProposalCorrection(draft) ??
    (inputFields.size > 0
      ? 'Reply with only a widget JSON object using one of the listed types. For ordinary answers use {"type":"text","content":"..."} with markdown in content. When you include input, use the fields listed for that app and no others. Do not invent other shapes.'
      : 'Reply with only a widget JSON object using one of the listed types. For ordinary answers use {"type":"text","content":"..."} with markdown in content. Do not invent other shapes.');
  const continued: LlmTurnMessage[] = draft.trim()
    ? [
        ...messages,
        { role: "assistant", content: draft },
        { role: "user", content: correction },
      ]
    : messages;
  note();
  const forced = await callModel(continued, []);
  if (forced.thought.trim()) thoughts.push(forced.thought.trim());
  note();
  const json = boundWidget(forced.text, appIds, inputFields, allowedTypes);
  if (json) return json;
  const prose = forced.text.trim() || draft.trim() || "I could not produce a reply.";
  return textWidgetReply(prose, MAX_OUTPUT);
}

function boundWidget(
  text: string,
  appIds: ReadonlySet<string>,
  inputFields: ReadonlyMap<string, ResponseField[]>,
  allowedTypes: ReadonlySet<string>,
): string | null {
  const proposal = databaseProposalReply(text);
  if (proposal && "reply" in proposal) {
    return proposal.reply.length <= MAX_OUTPUT ? proposal.reply : null;
  }
  const json = acceptWidgetReply(text, appIds, inputFields, allowedTypes);
  if (!json) return null;
  if (json.length <= MAX_OUTPUT) return json;
  const reply = readWidgetReply(json);
  if (!reply || reply.type !== "text" || typeof reply.content !== "string") return null;
  return textWidgetReply(reply.content, MAX_OUTPUT);
}

function acceptJson(text: string): string | null {
  const json = acceptFreeReply(text);
  if (!json) return null;
  if (json.length > MAX_OUTPUT) throw new ResponseModelError("The JSON reply is too long.");
  return json;
}

async function executeToolCall(
  env: Env,
  call: LlmToolCall,
  plugins: Awaited<ReturnType<typeof listToolsForAgent>>,
  functions: FunctionTool[],
  visited: string[],
  ownerId: string,
  agentId: string,
  callUserId: string,
  storeUserId: string,
  spend?: import("../cost/spend.ts").SpendContext,
): Promise<string> {
  const stored = await runAgentStore(env, ownerId, agentId, call.name, call.arguments, storeUserId);
  if (stored !== null) return stored;
  const document = await runAgentDocumentRead(env, ownerId, agentId, call.name, call.arguments, storeUserId);
  if (document !== null) return document;
  const files = await runAgentFiles(env, ownerId, agentId, storeUserId, call.name, call.arguments);
  if (files !== null) return files;
  const plugin = plugins.find((item) => item.key === call.name);
  if (plugin) {
    const prepared = preparePluginCall(plugin, call.arguments);
    if ("error" in prepared) return JSON.stringify({ error: prepared.error });
    return noteToolResult(
      env,
      prepared.instanceKey,
      "agent",
      prepared.args,
      () => runPlugin(prepared.plugin, prepared.args, env, { userId: callUserId }),
      callUserId,
      spend,
      prepared.plugin.key,
    );
  }
  const fn = functions.find((item) => item.name === call.name);
  if (!fn) throw new Error("This agent is not allowed to use that tool.");
  if (fn.workflowId) {
    const allowed = await agentMayRunWorkflow(env, ownerId, agentId, fn.workflowId);
    if (!allowed) return "This agent is not allowed to use that workflow.";
    const payload =
      call.arguments && typeof call.arguments === "object" && !Array.isArray(call.arguments)
        ? (call.arguments as Record<string, unknown>)
        : {};
    const started = await startWorkflowJob(env, fn.workflowId, {
      trigger: "agent",
      input: payload,
      userId: callUserId,
    });
    if ("error" in started) return started.error;
    const job = await waitForWorkflowJob(env, started.jobId);
    return JSON.stringify({
      jobId: started.jobId,
      status: job?.status ?? "running",
      output: job?.output ?? null,
      error: job?.error ?? null,
    });
  }
  if (fn.dbCallName) {
    const owner = await getAgentById(env, fn.agentId);
    if (!owner) return "Agent not found.";
    const contract = selectAgentDbCall(await readAgentDbCalls(env, fn.agentId), fn.dbCallName);
    if ("error" in contract) return contract.error;
    const payload =
      call.arguments && typeof call.arguments === "object" && !Array.isArray(call.arguments)
        ? (call.arguments as Record<string, unknown>)
        : {};
    const ran = await runAgentDbContract(
      env,
      owner.owner_id,
      owner.id,
      contract,
      payload,
      callUserId || owner.owner_id,
    );
    if ("error" in ran) return ran.error;
    return ran.result;
  }
  if (fn.fileCallName) {
    const owner = await getAgentById(env, fn.agentId);
    if (!owner) return "Agent not found.";
    const contract = selectAgentFileCall(await readAgentFileCalls(env, fn.agentId), fn.fileCallName);
    if ("error" in contract) return contract.error;
    const payload =
      call.arguments && typeof call.arguments === "object" && !Array.isArray(call.arguments)
        ? (call.arguments as Record<string, unknown>)
        : {};
    const ran = await runAgentFileContract(
      env,
      owner.owner_id,
      owner.id,
      contract,
      payload,
      callUserId || owner.owner_id,
    );
    if ("error" in ran) return ran.error;
    return ran.result;
  }
  const result = await invokeAgent(env, {
    ownerId,
    agentId: fn.agentId,
    trigger: "function",
    input: inputFromToolArguments(call.arguments),
    visited,
    ...(callUserId ? { launcherUserId: callUserId } : {}),
  });
  if (!result.ok) return result.error ?? "The agent call failed.";
  return result.output || "The agent returned an empty reply.";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitForRun(env: Env, runId: string): Promise<InvokeResult> {
  let clock: WaitClock = { now: Date.now(), queueDeadline: Date.now() + TURN_WAIT_MS, runDeadline: null };
  for (;;) {
    const run = await readRun(env, runId);
    if (!run) {
      return { ran: false, ok: false, runId, input: "", output: "", error: "The run was not found." };
    }
    clock = { ...clock, now: Date.now() };
    const step = nextRunWait(run.status, clock);
    if (step.action === "finish") {
      const ok = run.status === "done";
      return {
        ran: true,
        ok,
        runId,
        input: run.input,
        output: ok ? run.output : "",
        error: ok ? null : run.error ?? "The run failed.",
      };
    }
    if (step.action === "timeout") {
      return { ran: true, ok: false, runId, input: run.input, output: "", error: step.error };
    }
    clock = step.clock;
    await sleep(1000);
  }
}

export async function invokeAgent(
  env: Env,
  args: {
    ownerId: string;
    agentId: string;
    trigger: "schedule" | "api" | "function";
    input?: string;
    visited?: string[];
    launcherUserId?: string;
  },
): Promise<InvokeResult> {
  const started = await startAgentTurn(env, args.ownerId, args.agentId, {
    trigger: args.trigger,
    input: args.input ?? "",
    visited: args.visited ?? [],
    ...(args.launcherUserId ? { launcherUserId: args.launcherUserId } : {}),
  });
  if (started.skipped) {
    return { ran: false, ok: true, runId: "", input: "", output: "", error: null };
  }
  if (!started.started) {
    return {
      ran: false,
      ok: false,
      runId: started.runId,
      input: "",
      output: "",
      error: started.reason ?? "The run did not start.",
    };
  }
  return waitForRun(env, started.runId);
}

export async function deliverWebhook(env: Env, agentId: string, payload: WebhookPayload): Promise<void> {
  const settings = await readTriggers(env, agentId);
  if (!settings.webhookEnabled || !settings.webhookUrl) return;
  if (webhookUrlError(settings.webhookUrl)) return;
  try {
    const response = await fetch(settings.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
  } catch {
    // A failed callback does not change the run result.
  }
}
