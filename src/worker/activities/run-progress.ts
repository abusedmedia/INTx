import { parseChatSteps, serializeChatSteps, type ChatStep } from "../chat/chat-steps.ts";

export type RunProgress = {
  thought: string;
  steps: ChatStep[];
  status: string;
  /** Model replies while tools were still available. Null when this run did not record them. */
  turns: number | null;
};

const MAX_THOUGHT = 8000;
const MAX_STATUS = 200;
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
    };
  } catch {
    return null;
  }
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
        progress.turns !== latest.turns;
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
