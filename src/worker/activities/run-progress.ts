import type { LlmUsage } from "../../llm-usage.ts";
import { parseChatSteps, serializeChatSteps, type ChatStep } from "../chat/chat-steps.ts";

export type RunTurnUsage = LlmUsage & {
  provider: string;
  model: string;
  costUsd: number | null;
};

export type RunTurnLog = {
  turn: number;
  thought: string;
  /** Model text for this turn (preface before tools, or draft reply). */
  text: string;
  /** Final reply when this turn ended the run. Empty for tool turns. */
  reply: string;
  usage?: RunTurnUsage;
};

export type RunProgress = {
  thought: string;
  steps: ChatStep[];
  status: string;
  /** Model replies while tools were still available. Null when this run did not record them. */
  turns: number | null;
  /** One entry per model turn, including turns that called no tools. */
  turnLog: RunTurnLog[];
};

const MAX_THOUGHT = 8000;
const MAX_STATUS = 200;
/** Match agent run output so a turn reply is not shorter than Details. */
const MAX_TURN_FIELD = 8000;
const MAX_TURNS = 32;
const DEFAULT_STATUS = "Thinking…";
const WRITE_INTERVAL_MS = 400;

export function turnCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return Math.min(value, MAX_TURNS);
}

export function serializeRunProgress(progress: RunProgress): string {
  const turns = turnCount(progress.turns);
  return JSON.stringify({
    thought: progress.thought.slice(0, MAX_THOUGHT),
    steps: parseChatSteps(serializeChatSteps(progress.steps)),
    status: progress.status.trim().slice(0, MAX_STATUS) || DEFAULT_STATUS,
    ...(turns === null ? {} : { turns }),
    turnLog: clipTurnLog(progress.turnLog),
  });
}

export function parseRunProgress(raw: string | null | undefined): RunProgress | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    return {
      thought: typeof record.thought === "string" ? record.thought.slice(0, MAX_THOUGHT) : "",
      steps: parseChatSteps(JSON.stringify(record.steps ?? [])),
      status:
        typeof record.status === "string" && record.status.trim()
          ? record.status.trim().slice(0, MAX_STATUS)
          : DEFAULT_STATUS,
      turns: turnCount(record.turns),
      turnLog: parseTurnLog(record.turnLog),
    };
  } catch {
    return null;
  }
}

function tokenCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function parseTurnUsage(raw: unknown): RunTurnUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const promptTokens = tokenCount(record.promptTokens);
  const completionTokens = tokenCount(record.completionTokens);
  const totalTokens = tokenCount(record.totalTokens);
  if (promptTokens === null || completionTokens === null || totalTokens === null) return undefined;
  const provider = typeof record.provider === "string" ? record.provider.trim().slice(0, 64) : "";
  const model = typeof record.model === "string" ? record.model.trim().slice(0, 200) : "";
  const costUsd =
    typeof record.costUsd === "number" && Number.isFinite(record.costUsd) ? record.costUsd : null;
  return { promptTokens, completionTokens, totalTokens, provider, model, costUsd };
}

export function parseTurnLog(raw: unknown): RunTurnLog[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_TURNS).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    const turn = turnCount(record.turn);
    if (turn === null || turn < 1) return [];
    const usage = parseTurnUsage(record.usage);
    return [
      {
        turn,
        thought: typeof record.thought === "string" ? record.thought.slice(0, MAX_TURN_FIELD) : "",
        text: typeof record.text === "string" ? record.text.slice(0, MAX_TURN_FIELD) : "",
        reply: typeof record.reply === "string" ? record.reply.slice(0, MAX_TURN_FIELD) : "",
        ...(usage ? { usage } : {}),
      },
    ];
  });
}

function clipTurnLog(log: RunTurnLog[]): RunTurnLog[] {
  return parseTurnLog(log);
}

export function createProgressWriter(
  write: (progress: RunProgress) => Promise<void>,
  options?: { intervalMs?: number; now?: () => number },
): { update(progress: RunProgress): void; finish(): Promise<void> } {
  const intervalMs = options?.intervalMs ?? WRITE_INTERVAL_MS;
  const now = options?.now ?? Date.now;
  let latest: RunProgress | null = null;
  let written = "";
  let lastWrite = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();

  function snapshot(progress: RunProgress): RunProgress {
    return {
      thought: progress.thought,
      status: progress.status,
      steps: progress.steps.map((step) => ({ ...step })),
      turns: progress.turns,
      turnLog: progress.turnLog.map((entry) => ({ ...entry })),
    };
  }

  async function writeLatest(): Promise<void> {
    const progress = latest;
    if (!progress) return;
    const serialized = serializeRunProgress(progress);
    if (serialized === written) return;
    const previous = written;
    written = serialized;
    try {
      await write(progress);
    } catch {
      written = previous;
    }
  }

  function enqueue(): void {
    chain = chain.then(() => writeLatest());
  }

  function clearTimer(): void {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
  }

  return {
    update(progress: RunProgress) {
      const immediate =
        !latest ||
        progress.status !== latest.status ||
        progress.steps.length !== latest.steps.length ||
        progress.turns !== latest.turns ||
        progress.turnLog.length !== latest.turnLog.length;
      latest = snapshot(progress);
      if (!immediate && now() - lastWrite < intervalMs) {
        if (!timer) {
          const wait = Math.max(0, intervalMs - (now() - lastWrite));
          timer = setTimeout(() => {
            timer = null;
            lastWrite = now();
            enqueue();
          }, wait);
        }
        return;
      }
      clearTimer();
      lastWrite = now();
      enqueue();
    },
    async finish() {
      clearTimer();
      enqueue();
      await chain;
    },
  };
}
