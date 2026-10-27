export type ChatStep = {
  name: string;
  arguments: string;
  result: string;
  note: string;
};

const MAX_STEPS = 20;
const MAX_FIELD = 2000;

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
        }),
      ];
    });
  } catch {
    return [];
  }
}

function clipStep(step: ChatStep): ChatStep {
  return {
    name: step.name.slice(0, 200),
    arguments: step.arguments.slice(0, MAX_FIELD),
    result: step.result.slice(0, MAX_FIELD),
    note: step.note.slice(0, MAX_FIELD),
  };
}
