export type ToolCall = { name: string; arguments: Record<string, unknown> };

export function extractToolCalls(result: AiTextGenerationOutput): ToolCall[] {
  const raw = result.tool_calls;
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const calls: ToolCall[] = [];

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.name === "string") {
      const args =
        record.arguments && typeof record.arguments === "object"
          ? (record.arguments as Record<string, unknown>)
          : {};
      calls.push({ name: record.name, arguments: args });
      continue;
    }
    const nested = record.function;
    if (nested && typeof nested === "object") {
      const fn = nested as { name?: string; arguments?: string | Record<string, unknown> };
      if (typeof fn.name !== "string") continue;
      let args: Record<string, unknown> = {};
      if (typeof fn.arguments === "string") {
        try {
          args = JSON.parse(fn.arguments) as Record<string, unknown>;
        } catch {
          args = {};
        }
      } else if (fn.arguments && typeof fn.arguments === "object") {
        args = fn.arguments as Record<string, unknown>;
      }
      calls.push({ name: fn.name, arguments: args });
    }
  }

  return calls;
}
