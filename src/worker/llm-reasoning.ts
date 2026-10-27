export type ParsedToolCall = { id: string; name: string; arguments: Record<string, unknown> };

export type ParsedCompletion = {
  text: string;
  thought: string;
  toolCalls: ParsedToolCall[];
  blocks: unknown[];
};

const THINK_TAG = /<think>([\s\S]*?)<\/think>/gi;

export function splitThinkTags(text: string): { thought: string; answer: string } {
  const thoughts: string[] = [];
  const answer = text
    .replace(THINK_TAG, (_match, body: string) => {
      const trimmed = body.trim();
      if (trimmed) thoughts.push(trimmed);
      return "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { thought: thoughts.join("\n\n"), answer };
}

export function splitPartialThink(text: string): { thought: string; answer: string } {
  const closed = splitThinkTags(text);
  const openAt = closed.answer.search(/<think>/i);
  if (openAt < 0) return closed;
  const partial = closed.answer.slice(openAt).replace(/<think>/i, "").trim();
  return {
    thought: [closed.thought, partial].filter(Boolean).join("\n\n"),
    answer: closed.answer.slice(0, openAt).trim(),
  };
}

export function readPartialThought(text: string, reasoning = ""): string {
  return [reasoning.trim(), splitPartialThink(text).thought].filter(Boolean).join("\n\n");
}

export function readAnthropicContent(content: unknown): ParsedCompletion {
  const blocks = Array.isArray(content) ? content : [];
  const text: string[] = [];
  const thought: string[] = [];
  const toolCalls: ParsedToolCall[] = [];

  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const record = block as Record<string, unknown>;
    if (record.type === "thinking" && typeof record.thinking === "string" && record.thinking.trim()) {
      thought.push(record.thinking.trim());
    }
    if (record.type === "text" && typeof record.text === "string" && record.text.trim()) {
      text.push(record.text.trim());
    }
    if (record.type === "tool_use" && typeof record.name === "string") {
      toolCalls.push({
        id: typeof record.id === "string" && record.id ? record.id : crypto.randomUUID(),
        name: record.name,
        arguments:
          record.input && typeof record.input === "object"
            ? (record.input as Record<string, unknown>)
            : {},
      });
    }
  }

  return { text: text.join("\n").trim(), thought: thought.join("\n\n"), toolCalls, blocks };
}

export function readResponsesOutput(output: unknown, outputText: unknown): ParsedCompletion {
  const blocks = Array.isArray(output) ? output : [];
  const text: string[] = [];
  const thought: string[] = [];
  const toolCalls: ParsedToolCall[] = [];

  for (const item of blocks) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (record.type === "reasoning") {
      const full = textParts(record.content);
      const summary = textParts(record.summary);
      const visible = full || summary;
      if (visible) thought.push(visible);
    }
    if (record.type === "message") {
      const message = textParts(record.content);
      if (message) text.push(message);
    }
    if (record.type === "function_call" && typeof record.name === "string") {
      const callId =
        typeof record.call_id === "string" && record.call_id
          ? record.call_id
          : typeof record.id === "string" && record.id
            ? record.id
            : crypto.randomUUID();
      toolCalls.push({
        id: callId,
        name: record.name,
        arguments: parseArguments(record.arguments),
      });
    }
  }

  if (text.length === 0 && typeof outputText === "string" && outputText.trim()) {
    text.push(outputText.trim());
  }

  return {
    text: text.join("\n").trim(),
    thought: thought.join("\n\n"),
    toolCalls,
    blocks,
  };
}

function textParts(value: unknown): string {
  if (!Array.isArray(value)) return "";
  const parts: string[] = [];
  for (const part of value) {
    if (!part || typeof part !== "object") continue;
    const text = (part as { text?: unknown }).text;
    if (typeof text === "string" && text.trim()) parts.push(text.trim());
  }
  return parts.join("\n");
}

function parseArguments(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object") return value as Record<string, unknown>;
  if (typeof value !== "string" || !value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
