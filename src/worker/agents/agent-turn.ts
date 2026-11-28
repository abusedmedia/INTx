import { parseApiResponseSchema, ResponseModelError, type ResponseSchema } from "../../response-model.ts";
import { getAgentById } from "./agents-db";
import { storeUserForRun } from "./agent-sharing.ts";
import { runTurn, deliverWebhook, type AgentRunTrigger } from "./agent-run";
import { insertDocuments, type DocumentDraft } from "./agent-documents.ts";
import type { StoreSql } from "./agent-store";
import { appendChatMessage, listChatMessages, modelMessages } from "../chat/chat";
import { writeChatRow } from "../chat/chat-store";
import type { AgentReplyMode } from "../chat/chat-prompt";
import { createProgressWriter } from "../activities/run-progress";
import { finishRun, insertRun, readRun, writeRunProgress, type RunEconomics } from "../activities/runs-db";
import { readTriggers } from "../triggers/triggers-db";
import { MAX_TRIGGER_INPUT, type TriggerSettings } from "../triggers/triggers";
import { parseChatSteps, serializeChatSteps, type ChatStep } from "../chat/chat-steps";
import {
  resolveTurnInput,
  turnCallUserId,
  turnInputMessageId,
  turnVisitError,
  type TurnTrigger,
} from "./turn-input";

export type { TurnTrigger } from "./turn-input";

export type TurnRequest = {
  trigger: TurnTrigger;
  input: string;
  visited: string[];
  chatUserId?: string;
  launcherUserId?: string;
  /** When set, that user message and everything after it are removed before this input is stored. */
  replaceMessageId?: string;
  /** Text pastes stored beside the chat message. The note may be empty when this list is set. */
  documents?: DocumentDraft[];
  /** A schedule test uses `input` instead of the saved schedule input. */
  scheduleTest?: boolean;
};

export type TurnStart = {
  started: boolean;
  runId: string;
  reason?: string;
  skipped?: boolean;
};

export type TurnOutcome =
  | { ok: true; text: string; steps: ChatStep[]; thought: string; economics: RunEconomics }
  | { ok: false; error: string; economics?: RunEconomics | null };

const EMPTY_ECONOMICS: RunEconomics = {
  provider: "",
  model: "",
  promptTokens: null,
  completionTokens: null,
  totalTokens: null,
  costUsd: null,
};

export async function openTurn(
  env: Env,
  args: {
    ownerId: string;
    agentId: string;
    trigger: TurnTrigger;
    input: string;
    visited: string[];
    chatUserId?: string;
    launcherUserId?: string;
    allowEmptyInput?: boolean;
    scheduleTest?: boolean;
  },
): Promise<{ ok: true; runId: string; input: string } | { ok: false; reason?: string; skipped?: boolean }> {
  const agent = await getAgentById(env, args.agentId);
  if (!agent || agent.owner_id !== args.ownerId) return { ok: false, reason: "Agent not found." };

  const settings = await readTriggers(env, args.agentId);
  const resolved = resolveTurnInput(args.trigger, settings, args.input, {
    allowEmpty: Boolean(args.allowEmptyInput),
    scheduleTest: args.scheduleTest,
  });
  if ("skip" in resolved) return { ok: false, skipped: true };
  if ("error" in resolved) return { ok: false, reason: resolved.error };
  const visitError = turnVisitError(args.agentId, args.visited);
  if (visitError) return { ok: false, reason: visitError };

  const runId = crypto.randomUUID();
  await insertRun(env, {
    id: runId,
    agentId: args.agentId,
    trigger: args.trigger,
    input: resolved.input,
    visited: [...args.visited, args.agentId],
    launcherUserId: storedLauncherId(args.launcherUserId || (args.trigger === "chat" ? args.chatUserId : "")),
    launcherAgentId: args.trigger === "function" ? storedLauncherId(args.visited.at(-1)) : "",
  });
  return { ok: true, runId, input: resolved.input };
}

export async function recordTurnInput(
  env: Env,
  agentId: string,
  trigger: TurnTrigger,
  runId: string,
  input: string,
  sql: StoreSql,
  documents: readonly DocumentDraft[] = [],
): Promise<void> {
  if (trigger !== "chat" && trigger !== "schedule") return;
  const messageId = turnInputMessageId(runId);
  const createdAt = new Date().toISOString();
  await writeChatRow(env, agentId, sql, {
    id: messageId,
    role: "user",
    content: input,
    createdAt,
    stepsJson: "",
    thought: "",
  });
  if (trigger === "chat" && documents.length > 0) {
    insertDocuments(sql, messageId, documents, createdAt);
  }
}

export async function performTurn(env: Env, runId: string): Promise<TurnOutcome> {
  const run = await readRun(env, runId);
  if (!run) return { ok: false, error: "The run was not found." };
  if (run.status !== "running") {
    return run.status === "done"
      ? { ok: true, text: run.output, steps: [], thought: "", economics: EMPTY_ECONOMICS }
      : { ok: false, error: run.error ?? "The run failed." };
  }
  const agent = await getAgentById(env, run.agentId);
  if (!agent) return { ok: false, error: "Agent not found." };

  const triggers = await readTriggers(env, run.agentId);
  const reply = replyForTrigger(run.trigger, triggers);
  if ("error" in reply) return { ok: false, error: reply.error };

  const storeUserId = storeUserForRun(agent.sharing, agent.owner_id, run.trigger, run.launcherUserId);
  const history =
    run.trigger === "chat" || run.trigger === "schedule"
      ? modelMessages(await listChatMessages(env, run.agentId, storeUserId))
      : [];
  const messages = history.length > 0 ? history : [{ role: "user" as const, content: run.input }];
  const writer = createProgressWriter((progress) => writeRunProgress(env, runId, progress));
  const controller = new AbortController();
  const watching = watchUntilStopped(env, runId, controller);
  try {
    const result = await runTurn(env, {
      ownerId: agent.owner_id,
      agentId: agent.id,
      name: agent.name,
      instructions: agent.instructions,
      provider: agent.provider,
      model: agent.model,
      replyMode: reply.replyMode,
      jsonSchema: reply.jsonSchema,
      messages,
      visited: run.visited,
      chatUserId: run.trigger === "chat" ? run.launcherUserId || undefined : undefined,
      callUserId: turnCallUserId(run.trigger, run.launcherUserId, agent.owner_id),
      storeUserId,
      signal: controller.signal,
      onProgress: (progress) => writer.update(progress),
    });
    return {
      ok: true,
      text: result.text,
      steps: parseChatSteps(serializeChatSteps(result.steps)),
      thought: result.thought.slice(0, 8000),
      economics: result.economics,
    };
  } catch (error) {
    if (isAbortError(error) || controller.signal.aborted) return { ok: false, error: "Stopped." };
    if (error instanceof ResponseModelError) return { ok: false, error: error.message };
    throw error;
  } finally {
    controller.abort();
    await watching;
    await writer.finish();
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** Aborts the model call once this run is no longer running. */
async function watchUntilStopped(env: Env, runId: string, controller: AbortController): Promise<void> {
  while (!controller.signal.aborted) {
    try {
      const run = await readRun(env, runId);
      if (!run || run.status !== "running") {
        controller.abort();
        return;
      }
    } catch {
      // A missed read leaves the turn going until the next check.
    }
    await pause(400, controller.signal);
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    if (signal.aborted) finish();
    else signal.addEventListener("abort", finish, { once: true });
  });
}

export async function saveTurnResult(
  env: Env,
  runId: string,
  outcome: TurnOutcome,
  sql?: StoreSql,
): Promise<void> {
  const run = await readRun(env, runId);
  if (!run || run.status !== "running") return;
  const text = outcome.ok ? outcome.text : outcome.error.slice(0, MAX_TRIGGER_INPUT);
  if (run.trigger === "chat" || run.trigger === "schedule") {
    const current = await readRun(env, runId);
    if (!current || current.status !== "running") return;
    if (sql) {
      await writeChatRow(env, run.agentId, sql, {
        id: runId,
        role: "assistant",
        content: text,
        createdAt: new Date().toISOString(),
        stepsJson: serializeChatSteps(outcome.ok ? outcome.steps : []),
        thought: outcome.ok ? outcome.thought : "",
      });
    } else {
      const owner = await getAgentById(env, run.agentId);
      const personId = owner
        ? storeUserForRun(owner.sharing, owner.owner_id, run.trigger, run.launcherUserId)
        : "";
      await appendChatMessage(
        env,
        run.agentId,
        "assistant",
        text,
        outcome.ok ? outcome.steps : [],
        outcome.ok ? outcome.thought : "",
        runId,
        personId,
      );
    }
  }
  const saved = await finishRun(
    env,
    runId,
    outcome.ok ? "done" : "error",
    outcome.ok ? null : text,
    outcome.ok ? outcome.text : "",
    outcome.ok ? outcome.economics : (outcome.economics ?? null),
  );
  if (!saved || !isWebhookTrigger(run.trigger)) return;
  await deliverWebhook(env, run.agentId, {
    agentId: run.agentId,
    runId,
    trigger: run.trigger,
    input: run.input,
    output: outcome.ok ? outcome.text : "",
    status: outcome.ok ? "done" : "error",
    error: outcome.ok ? null : text,
  });
}

function storedLauncherId(value: string | undefined): string {
  const id = (value ?? "").trim();
  return /^[A-Za-z0-9_-]{1,255}$/.test(id) ? id : "";
}

function isWebhookTrigger(trigger: string): trigger is AgentRunTrigger {
  return trigger === "chat" || trigger === "schedule" || trigger === "api" || trigger === "function";
}

function replyForTrigger(
  trigger: string,
  triggers: TriggerSettings,
): { replyMode: AgentReplyMode; jsonSchema: ResponseSchema | null } | { error: string } {
  if (trigger === "api" || trigger === "app") {
    if (trigger === "app" && !triggers.apiEnabled) {
      return { error: "Turn on the API and set a JSON reply schema before an app can call this agent." };
    }
    const schema = parseApiResponseSchema(triggers.apiResponseSchema);
    if (!schema) {
      return {
        error:
          trigger === "app"
            ? "Turn on the API and set a JSON reply schema before an app can call this agent."
            : "This agent API has no JSON reply schema.",
      };
    }
    return { replyMode: "json", jsonSchema: schema };
  }
  if (trigger === "mcp") return { replyMode: "text", jsonSchema: null };
  return { replyMode: "widget", jsonSchema: null };
}
