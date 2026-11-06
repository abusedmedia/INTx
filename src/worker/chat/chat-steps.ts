export type ChatStep = {
  name: string;
  arguments: string;
  result: string;
  note: string;
  /** Model turn that made this call. 1-based; 0 when the run did not record it. */
  turn: number;
};

const MAX_STEPS = 20;
const MAX_FIELD = 2000;
const MAX_TURN = 32;

export function serializeChatSteps(steps: ChatStep[]): string {
  if (steps.length === 0) return "";
  return JSON.stringify(steps.slice(0, MAX_STEPS).map(clipStep));
}

export function parseChatSteps(raw: string | null | undefined): ChatStep[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.slice(0, MAX_STEPS).flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const record = item as Record<string, unknown>;
      if (typeof record.name !== "string" || typeof record.result !== "string") return [];
      return [
        clipStep({
          name: record.name,
          arguments: typeof record.arguments === "string" ? record.arguments : "",
          result: record.result,
          note: typeof record.note === "string" ? record.note : "",
          turn: turnNumber(record.turn),
        }),
      ];
    });
  } catch {
    return [];
  }
}

function turnNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return 0;
  return Math.min(value, MAX_TURN);
}

function clipStep(step: ChatStep): ChatStep {
  return {
    name: step.name.slice(0, 200),
    arguments: step.arguments.slice(0, MAX_FIELD),
    result: step.result.slice(0, MAX_FIELD),
    note: step.note.slice(0, MAX_FIELD),
    turn: turnNumber(step.turn),
  };
}
