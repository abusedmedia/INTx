import { fieldsFromSchema, ResponseModelError } from "../../response-model.ts";
import { getAgentById } from "./agents-db";
import { runTurn, deliverWebhook, type AgentRunTrigger } from "./agent-run";
import type { StoreSql } from "./agent-store";
import { appendChatMessage, listChatMessages, modelMessages } from "../chat/chat";
import { writeChatRow } from "../chat/chat-store";
import { createProgressWriter } from "../activities/run-progress";
import { finishRun, insertRun, readRun, writeRunProgress } from "../activities/runs-db";
import { readTriggers } from "../triggers/triggers-db";
import { MAX_TRIGGER_INPUT } from "../triggers/triggers";
import { parseChatSteps, serializeChatSteps, type ChatStep } from "../chat/chat-steps";
import {
  resolveTurnInput,
  turnInputMessageId,
  turnVisitError,
  type TurnTrigger,
} from "./turn-input";

export type { TurnTrigger } from "./turn-input";

export type TurnRequest = {
  trigger: TurnTrigger;
  input: string;
  visited: string[];
  skillUserId?: string;
  launcherUserId?: string;
};

export type TurnStart = {
  started: boolean;
  runId: string;
  reason?: string;
  skipped?: boolean;
};

export type TurnOutcome =
  | { ok: true; text: string; steps: ChatStep[]; thought: string }
  | { ok: false; error: string };

export async function openTurn(
  env: Env,
  args: {
    ownerId: string;
    agentId: string;
    trigger: TurnTrigger;
    input: string;
    visited: string[];
    skillUserId?: string;
    launcherUserId?: string;
  },
): Promise<{ ok: true; runId: string; input: string } | { ok: false; reason?: string; skipped?: boolean }> {
  const agent = await getAgentById(env, args.agentId);
  if (!agent || agent.owner_id !== args.ownerId) return { ok: false, reason: "Agent not found." };

  const settings = await readTriggers(env, args.agentId);
  const resolved = resolveTurnInput(args.trigger, settings, args.input);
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
    skillUserId: args.trigger === "chat" ? args.skillUserId ?? "" : "",
    launcherUserId: storedLauncherId(args.launcherUserId || (args.trigger === "chat" ? args.skillUserId : "")),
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
): Promise<void> {
  if (trigger !== "chat" && trigger !== "schedule") return;
  await writeChatRow(env, agentId, sql, {
    id: turnInputMessageId(runId),
    role: "user",
    content: input,
    createdAt: new Date().toISOString(),
    stepsJson: "",
    thought: "",
  });
}

export async function performTurn(env: Env, runId: string): Promise<TurnOutcome> {
  const run = await readRun(env, runId);
  if (!run) return { ok: false, error: "The run was not found." };
  if (run.status !== "running") {
    return run.status === "done"
      ? { ok: true, text: run.output, steps: [], thought: "" }
      : { ok: false, error: run.error ?? "The run failed." };
  }
  const agent = await getAgentById(env, run.agentId);
  if (!agent) return { ok: false, error: "Agent not found." };

  const history =
    run.trigger === "chat" || run.trigger === "schedule"
      ? modelMessages(await listChatMessages(env, run.agentId))
      : [];
  const messages = history.length > 0 ? history : [{ role: "user" as const, content: run.input }];
  const writer = createProgressWriter((progress) => writeRunProgress(env, runId, progress));
  try {
    const result = await runTurn(env, {
      ownerId: agent.owner_id,
      agentId: agent.id,
      instructions: agent.instructions,
      provider: agent.provider,
      model: agent.model,
      responseModel: fieldsFromSchema(agent.response_schema),
      messages,
      visited: run.visited,
      skillUserId: run.skillUserId,
      onProgress: (progress) => writer.update(progress),
    });
    return {
      ok: true,
      text: result.text,
      steps: parseChatSteps(serializeChatSteps(result.steps)),
      thought: result.thought.slice(0, 8000),
    };
  } catch (error) {
    if (error instanceof ResponseModelError) return { ok: false, error: error.message };
    throw error;
  } finally {
    await writer.finish();
  }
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
      await appendChatMessage(
        env,
        run.agentId,
        "assistant",
        text,
        outcome.ok ? outcome.steps : [],
        outcome.ok ? outcome.thought : "",
        runId,
      );
    }
  }
  const saved = await finishRun(
    env,
    runId,
    outcome.ok ? "done" : "error",
    outcome.ok ? null : text,
    outcome.ok ? outcome.text : "",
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
