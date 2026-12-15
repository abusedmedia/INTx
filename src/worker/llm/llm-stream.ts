import { parseLlmUsage, type LlmUsage } from "../../llm-usage.ts";
import { readPartialThought } from "./llm-reasoning.ts";

export type SseMessage = { event: string; raw: string };

export function takeSseEvents(buffer: string): { events: SseMessage[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n\n");
  const rest = parts.pop() ?? "";
  const events: SseMessage[] = [];
  for (const part of parts) {
    if (!part.trim()) continue;
    let event = "message";
    const data: string[] = [];
    for (const line of part.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length === 0) continue;
    events.push({ event, raw: data.join("\n") });
  }
  return { events, rest };
}

export async function readSseStream(
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: string, data: unknown) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const emit = (chunk: string) => {
    buffer += chunk;
    const taken = takeSseEvents(buffer);
    buffer = taken.rest;
    for (const item of taken.events) {
      if (item.raw === "[DONE]") continue;
      try {
        onEvent(item.event, JSON.parse(item.raw) as unknown);
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      emit(decoder.decode(value, { stream: true }));
    }
    emit(decoder.decode());
    emit("\n\n");
  } finally {
    reader.releaseLock();
  }
}

export function streamSource(value: unknown): ReadableStream<Uint8Array> | null {
  if (typeof Response !== "undefined" && value instanceof Response) return value.body;
  if (value && typeof value === "object" && "getReader" in value && typeof value.getReader === "function") {
    return value as ReadableStream<Uint8Array>;
  }
  return null;
}

export function streamErrorMessage(event: string, data: unknown): string | null {
  if (!data || typeof data !== "object") return event === "error" ? "The model stream failed." : null;
  const record = data as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type : event;
  if (type !== "error" && type !== "response.failed") return null;
  return errorText(record.response) || errorText(record.error) || errorText(record) || "The model stream failed.";
}

function errorText(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 300);
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  if (typeof record.message === "string" && record.message.trim()) return record.message.trim().slice(0, 300);
  if (record.error && record.error !== value) return errorText(record.error);
  return "";
}

export function noteAnthropicUsage(data: unknown): LlmUsage | undefined {
  if (!data || typeof data !== "object") return undefined;
  const record = data as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type : "";
  if (type === "message_delta" && record.usage) return parseLlmUsage(record.usage);
  if (type === "message_start" && record.message && typeof record.message === "object") {
    const message = record.message as Record<string, unknown>;
    return parseLlmUsage(message.usage);
  }
  return parseLlmUsage(record.usage);
}

export function noteAnthropicEvent(
  blocks: Array<Record<string, unknown> | undefined>,
  event: string,
  data: unknown,
): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type : event;
  if (type === "content_block_start" && record.content_block && typeof record.content_block === "object") {
    const index = typeof record.index === "number" ? record.index : blocks.length;
    blocks[index] = { ...(record.content_block as Record<string, unknown>) };
    return anthropicThought(blocks);
  }
  if (type !== "content_block_delta" || !record.delta || typeof record.delta !== "object") return null;
  const index = typeof record.index === "number" ? record.index : Math.max(0, blocks.length - 1);
  const block = blocks[index] ?? {};
  const delta = record.delta as Record<string, unknown>;
  const deltaType = typeof delta.type === "string" ? delta.type : "";
  if (deltaType === "thinking_delta" && typeof delta.thinking === "string") {
    block.type = "thinking";
    block.thinking = `${typeof block.thinking === "string" ? block.thinking : ""}${delta.thinking}`;
  } else if (deltaType === "signature_delta" && typeof delta.signature === "string") {
    block.signature = `${typeof block.signature === "string" ? block.signature : ""}${delta.signature}`;
  } else if (deltaType === "text_delta" && typeof delta.text === "string") {
    if (typeof block.type !== "string") block.type = "text";
    block.text = `${typeof block.text === "string" ? block.text : ""}${delta.text}`;
  } else if (deltaType === "input_json_delta" && typeof delta.partial_json === "string") {
    block.input_json = `${typeof block.input_json === "string" ? block.input_json : ""}${delta.partial_json}`;
  } else {
    return null;
  }
  blocks[index] = block;
  return anthropicThought(blocks);
}

export function anthropicContentBlocks(blocks: Array<Record<string, unknown> | undefined>): unknown[] {
  const content: unknown[] = [];
  for (const block of blocks) {
    if (!block) continue;
    if (block.type === "tool_use") {
      content.push({
        type: "tool_use",
        id: typeof block.id === "string" ? block.id : "",
        name: typeof block.name === "string" ? block.name : "",
        input: parseInput(block.input_json),
      });
      continue;
    }
    if ("input_json" in block) {
      const rest: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(block)) {
        if (key !== "input_json") rest[key] = value;
      }
      content.push(rest);
      continue;
    }
    content.push(block);
  }
  return content;
}

export async function readAnthropicBlocks(
  stream: ReadableStream<Uint8Array>,
  onThought?: (thought: string) => void,
): Promise<{ content: unknown[]; usage?: LlmUsage }> {
  const blocks: Array<Record<string, unknown> | undefined> = [];
  let last = "";
  let usage: LlmUsage | undefined;
  await readSseStream(stream, (event, data) => {
    const error = streamErrorMessage(event, data);
    if (error) throw new Error(error);
    const nextUsage = noteAnthropicUsage(data);
    if (nextUsage) usage = nextUsage;
    const thought = noteAnthropicEvent(blocks, event, data);
    if (!thought || thought === last) return;
    last = thought;
    onThought?.(thought);
  });
  return { content: anthropicContentBlocks(blocks), ...(usage ? { usage } : {}) };
}

export type ResponsesAccum = {
  summary: string;
  reasoning: string;
  output?: unknown;
  outputText?: unknown;
  usage?: LlmUsage;
  done: boolean;
};

export function noteResponsesEvent(state: ResponsesAccum, event: string, data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const type = event !== "message" ? event : typeof record.type === "string" ? record.type : event;
  if (type === "response.reasoning_summary_text.delta" && typeof record.delta === "string") {
    state.summary += record.delta;
  } else if (type === "response.reasoning_text.delta" && typeof record.delta === "string") {
    state.reasoning += record.delta;
  } else if (type === "response.reasoning_summary_text.done" && typeof record.text === "string") {
    if (record.text.length >= state.summary.length) state.summary = record.text;
  } else if (type === "response.completed" || type === "response.incomplete") {
    const response =
      record.response && typeof record.response === "object"
        ? (record.response as Record<string, unknown>)
        : record;
    state.output = response.output;
    state.outputText = response.output_text;
    const usage = parseLlmUsage(response.usage);
    if (usage) state.usage = usage;
    state.done = true;
  } else {
    return null;
  }
  return (state.reasoning || state.summary).trim();
}

export async function readResponsesStream(
  stream: ReadableStream<Uint8Array>,
  onThought?: (thought: string) => void,
): Promise<{ output?: unknown; outputText?: unknown; usage?: LlmUsage }> {
  const state: ResponsesAccum = { summary: "", reasoning: "", done: false };
  let last = "";
  await readSseStream(stream, (event, data) => {
    const error = streamErrorMessage(event, data);
    if (error) throw new Error(error);
    const thought = noteResponsesEvent(state, event, data);
    if (!thought || thought === last) return;
    last = thought;
    onThought?.(thought);
  });
  if (!state.done) throw new Error("OpenAI returned an incomplete stream.");
  return { output: state.output, outputText: state.outputText, usage: state.usage };
}

export type CloudflareAccum = {
  response: string;
  reasoning: string;
  tool_calls?: unknown;
  usage?: LlmUsage;
};

export function noteCloudflareChunk(state: CloudflareAccum, data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (typeof record.response === "string") state.response = mergeText(state.response, record.response);
  if (typeof record.reasoning === "string") state.reasoning = mergeText(state.reasoning, record.reasoning);
  if ("tool_calls" in record && record.tool_calls) state.tool_calls = record.tool_calls;
  const usage = parseLlmUsage(record.usage);
  if (usage) state.usage = usage;
  return readPartialThought(state.response, state.reasoning);
}

export async function readCloudflareStream(
  stream: ReadableStream<Uint8Array>,
  onThought?: (thought: string) => void,
): Promise<CloudflareAccum> {
  const state: CloudflareAccum = { response: "", reasoning: "" };
  let last = "";
  await readSseStream(stream, (event, data) => {
    const error = streamErrorMessage(event, data);
    if (error) throw new Error(error);
    const thought = noteCloudflareChunk(state, data);
    if (!thought || thought === last) return;
    last = thought;
    onThought?.(thought);
  });
  return state;
}

function anthropicThought(blocks: Array<Record<string, unknown> | undefined>): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block?.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) {
      parts.push(block.thinking.trim());
    }
  }
  return parts.join("\n\n");
}

function parseInput(value: unknown): Record<string, unknown> {
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function mergeText(current: string, next: string): string {
  if (!next) return current;
  if (next.length > current.length && next.startsWith(current)) return next;
  return current + next;
}

export type ChatToolAccum = { id: string; name: string; arguments: string };

export type ChatAccum = {
  content: string;
  reasoning: string;
  toolCalls: ChatToolAccum[];
  usage?: LlmUsage;
};

/** One OpenAI chat-completions stream chunk. Tool-call fragments arrive by index. */
export function noteChatChunk(state: ChatAccum, data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const usage = parseLlmUsage(record.usage);
  if (usage) state.usage = usage;
  const choices = record.choices;
  if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object") {
    return state.reasoning.trim() || null;
  }
  const delta = (choices[0] as Record<string, unknown>).delta;
  if (!delta || typeof delta !== "object") return state.reasoning.trim() || null;
  const piece = delta as Record<string, unknown>;
  if (typeof piece.reasoning_content === "string") state.reasoning += piece.reasoning_content;
  if (typeof piece.content === "string") state.content += piece.content;
  if (Array.isArray(piece.tool_calls)) {
    for (const raw of piece.tool_calls) {
      if (!raw || typeof raw !== "object") continue;
      const call = raw as Record<string, unknown>;
      const index = typeof call.index === "number" ? call.index : state.toolCalls.length;
      const current = state.toolCalls[index] ?? { id: "", name: "", arguments: "" };
      if (typeof call.id === "string" && call.id) current.id = call.id;
      const fn = call.function;
      if (fn && typeof fn === "object") {
        const func = fn as Record<string, unknown>;
        if (typeof func.name === "string") current.name += func.name;
        if (typeof func.arguments === "string") current.arguments += func.arguments;
      }
      state.toolCalls[index] = current;
    }
  }
  return state.reasoning.trim() || null;
}

export async function readChatStream(
  stream: ReadableStream<Uint8Array>,
  onThought?: (thought: string) => void,
): Promise<ChatAccum> {
  const state: ChatAccum = { content: "", reasoning: "", toolCalls: [] };
  let last = "";
  await readSseStream(stream, (event, data) => {
    const error = streamErrorMessage(event, data);
    if (error) throw new Error(error);
    const thought = noteChatChunk(state, data);
    if (!thought || thought === last) return;
    last = thought;
    onThought?.(thought);
  });
  return state;
}

export type GoogleToolAccum = { name: string; args: Record<string, unknown> };

export type GoogleAccum = {
  text: string;
  thought: string;
  toolCalls: GoogleToolAccum[];
  usage?: LlmUsage;
};

function googleUsage(value: unknown): LlmUsage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  return parseLlmUsage({
    prompt_tokens: record.promptTokenCount,
    completion_tokens: record.candidatesTokenCount,
    total_tokens: record.totalTokenCount,
  });
}

/** One Gemini streamGenerateContent SSE payload. Text parts are deltas. */
export function noteGoogleChunk(state: GoogleAccum, data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const usage = googleUsage(record.usageMetadata);
  if (usage) state.usage = usage;
  const candidates = record.candidates;
  if (!Array.isArray(candidates) || !candidates[0] || typeof candidates[0] !== "object") {
    return state.thought.trim() || null;
  }
  const content = (candidates[0] as Record<string, unknown>).content;
  if (!content || typeof content !== "object") return state.thought.trim() || null;
  const parts = (content as Record<string, unknown>).parts;
  if (!Array.isArray(parts)) return state.thought.trim() || null;
  for (const raw of parts) {
    if (!raw || typeof raw !== "object") continue;
    const part = raw as Record<string, unknown>;
    if (typeof part.text === "string") {
      if (part.thought === true) state.thought += part.text;
      else state.text += part.text;
    }
    const call = part.functionCall;
    if (!call || typeof call !== "object") continue;
    const named = call as Record<string, unknown>;
    const name = typeof named.name === "string" ? named.name : "";
    if (!name) continue;
    const args =
      named.args && typeof named.args === "object" && !Array.isArray(named.args)
        ? (named.args as Record<string, unknown>)
        : {};
    const last = state.toolCalls[state.toolCalls.length - 1];
    if (last && last.name === name) last.args = args;
    else state.toolCalls.push({ name, args });
  }
  return state.thought.trim() || null;
}

export async function readGoogleStream(
  stream: ReadableStream<Uint8Array>,
  onThought?: (thought: string) => void,
): Promise<GoogleAccum> {
  const state: GoogleAccum = { text: "", thought: "", toolCalls: [] };
  let last = "";
  await readSseStream(stream, (event, data) => {
    const error = streamErrorMessage(event, data);
    if (error) throw new Error(error);
    const thought = noteGoogleChunk(state, data);
    if (!thought || thought === last) return;
    last = thought;
    onThought?.(thought);
  });
  return state;
}
