import {
  googleGenerateUrl,
  llmProvider,
  providerChatCompletionsUrl,
  providerResponsesUrl,
} from "../../llm-providers";
import { parseLlmUsage, type LlmUsage } from "../../llm-usage.ts";
import type { ResponseSchema } from "../../response-model.ts";
import { withCurrentDateTime } from "../chat/system-datetime.ts";
import { readLlmRuntime, type LlmRuntimeConfig } from "./llm-config";
import { readAnthropicContent, readResponsesOutput, splitPartialThink } from "./llm-reasoning";
import {
  readAnthropicBlocks,
  readChatStream,
  readCloudflareStream,
  readGoogleStream,
  readResponsesStream,
  streamSource,
} from "./llm-stream";
import { extractToolCalls, type ToolCall } from "../tools/tool-calls";
import { assertModelSpend, recordModelSpend, type SpendContext } from "../cost/spend.ts";

export type LlmTool = AiTextGenerationToolLegacyInput;

export type LlmToolCall = ToolCall & { id: string };

export type LlmReplay = { api: "anthropic" | "openai"; items: unknown[] };

export type { LlmUsage };

export type LlmTurnMessage =
  | { role: "system" | "user" | "assistant"; content: string }
  | { role: "assistant"; content: string; toolCalls: LlmToolCall[]; replay?: LlmReplay }
  | { role: "tool"; name: string; toolCallId: string; content: string };

export type LlmCompletion = {
  text: string;
  thought: string;
  toolCalls: LlmToolCall[];
  replay?: LlmReplay;
  usage?: LlmUsage;
};

export type LlmUpdate = { thought: string };

const MAX_TOKENS = 1024;
const THINKING_BUDGET = 1024;
const THINKING_MAX_TOKENS = THINKING_BUDGET + MAX_TOKENS;

export async function completeText(
  env: Env,
  messages: LlmTurnMessage[],
  agent?: { provider: string; model: string } | null,
  options?: { maxTokens?: number; signal?: AbortSignal; spend?: SpendContext },
): Promise<string> {
  const result = await completeLlm(env, messages, [], agent, options);
  return result.text;
}

export async function completeLlm(
  env: Env,
  messages: LlmTurnMessage[],
  tools: LlmTool[],
  agent?: { provider: string; model: string } | null,
  options?: {
    maxTokens?: number;
    responseSchema?: ResponseSchema;
    onUpdate?: (update: LlmUpdate) => void;
    signal?: AbortSignal;
    spend?: SpendContext;
  },
): Promise<LlmCompletion> {
  const maxTokens = options?.maxTokens ?? MAX_TOKENS;
  const schema = options?.responseSchema;
  const onUpdate = options?.onUpdate;
  const signal = options?.signal;
  const datedMessages = injectCurrentDateTime(messages);
  const config = await readLlmRuntime(env, agent ?? { provider: "", model: "" });
  if (options?.spend) {
    await assertModelSpend(env, { ...options.spend, provider: config.provider, model: config.model });
  }
  const provider = llmProvider(config.provider);
  if (provider.apiKind !== "cloudflare" && !config.apiKey) {
    const secret = provider.secretEnv;
    throw new Error(secret ? `Set ${secret} on this Worker.` : "This provider is not available.");
  }
  const run = (responseSchema?: ResponseSchema) => {
    if (provider.apiKind === "openai") {
      return completeOpenAi(config, datedMessages, tools, maxTokens, responseSchema, onUpdate, signal);
    }
    if (provider.apiKind === "openai_compatible") {
      return completeOpenAiChat(config, datedMessages, tools, maxTokens, responseSchema, signal, Boolean(onUpdate), onUpdate);
    }
    if (provider.apiKind === "anthropic") {
      return completeAnthropic(config, datedMessages, tools, true, maxTokens, responseSchema, onUpdate, signal);
    }
    if (provider.apiKind === "google") {
      return completeGoogle(config, datedMessages, tools, true, maxTokens, responseSchema, onUpdate, signal);
    }
    return completeCloudflare(env, config.model, datedMessages, tools, maxTokens, responseSchema, onUpdate, signal);
  };
  try {
    const result = await run(schema);
    if (options?.spend) {
      await recordModelSpend(env, {
        ...options.spend,
        provider: config.provider,
        model: config.model,
        measured: result.usage,
      });
    }
    return result;
  } catch (error) {
    if (!schema || !schemaUnsupported(error)) throw error;
    const result = await run();
    if (options?.spend) {
      await recordModelSpend(env, {
        ...options.spend,
        provider: config.provider,
        model: config.model,
        measured: result.usage,
      });
    }
    return result;
  }
}

function schemaUnsupported(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return /json_schema|response_format|output_config|structured output|json mode/i.test(message);
}

function injectCurrentDateTime(messages: LlmTurnMessage[], now = new Date()): LlmTurnMessage[] {
  return messages.map((message) => {
    if (message.role !== "system") return message;
    return { ...message, content: withCurrentDateTime(message.content, now) };
  });
}

async function completeCloudflare(
  env: Env,
  model: string,
  messages: LlmTurnMessage[],
  tools: LlmTool[],
  maxTokens = MAX_TOKENS,
  schema?: ResponseSchema,
  onUpdate?: (update: LlmUpdate) => void,
  signal?: AbortSignal,
): Promise<LlmCompletion> {
  const input = {
    messages: messages.flatMap(toCloudflareMessage),
    ...(tools.length > 0 ? { tools } : {}),
    ...(schema ? { response_format: { type: "json_schema", json_schema: schema } } : {}),
    ...(onUpdate ? { stream: true } : {}),
    max_tokens: maxTokens,
  };
  const result = await untilStopped(env.AI.run(model as keyof AiModels, input), signal);
  const source = onUpdate ? streamSource(result) : null;
  if (source) {
    const streamed = await readCloudflareStream(source, (thought) => onUpdate?.({ thought }));
    return cloudflareCompletion(streamed.response, streamed.reasoning, streamed.tool_calls, streamed.usage);
  }
  const raw = result as AiTextGenerationOutput & {
    reasoning?: string;
    response?: unknown;
    tool_calls?: unknown;
    usage?: unknown;
  };
  return cloudflareCompletion(
    textOf(raw.response),
    typeof raw.reasoning === "string" ? raw.reasoning : "",
    raw.tool_calls,
    parseLlmUsage(raw.usage),
  );
}

function cloudflareCompletion(
  response: string,
  reasoning: string,
  toolCalls: unknown,
  usage?: LlmUsage,
): LlmCompletion {
  const split = splitPartialThink(response);
  return {
    text: split.answer,
    thought: [reasoning.trim(), split.thought].filter(Boolean).join("\n\n"),
    toolCalls: withIds(extractToolCalls({ tool_calls: toolCalls } as AiTextGenerationOutput)),
    ...(usage ? { usage } : {}),
  };
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return JSON.stringify(value);
  return "";
}

function untilStopped<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) {
    void work.catch(() => undefined);
    return Promise.reject(new DOMException("Stopped.", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const fail = () => {
      void work.catch(() => undefined);
      reject(new DOMException("Stopped.", "AbortError"));
    };
    signal.addEventListener("abort", fail, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", fail);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", fail);
        reject(error);
      },
    );
  });
}

function toCloudflareMessage(message: LlmTurnMessage): RoleScopedChatInput[] {
  if (message.role === "tool") {
    return [{ role: "tool", name: message.name, content: message.content }];
  }
  if ("toolCalls" in message && message.toolCalls.length > 0) {
    return message.toolCalls.map((call) => ({
      role: "assistant" as const,
      content: JSON.stringify({ name: call.name, arguments: call.arguments }),
    }));
  }
  return [{ role: message.role, content: message.content }];
}

async function completeOpenAi(
  config: LlmRuntimeConfig,
  messages: LlmTurnMessage[],
  tools: LlmTool[],
  maxTokens = MAX_TOKENS,
  schema?: ResponseSchema,
  onUpdate?: (update: LlmUpdate) => void,
  signal?: AbortSignal,
): Promise<LlmCompletion> {
  const continued = messages.some((message) => messageReplay(message)?.api === "openai");
  if (continued) return completeOpenAiResponses(config, messages, tools, maxTokens, schema, onUpdate, signal);
  try {
    return await completeOpenAiResponses(config, messages, tools, maxTokens, schema, onUpdate, signal);
  } catch (error) {
    if (!(error instanceof ResponsesUnsupported)) throw error;
  }
  return completeOpenAiChat(config, messages, tools, maxTokens, schema, signal);
}

class ResponsesUnsupported extends Error {}

async function completeOpenAiResponses(
  config: LlmRuntimeConfig,
  messages: LlmTurnMessage[],
  tools: LlmTool[],
  maxTokens = MAX_TOKENS,
  schema?: ResponseSchema,
  onUpdate?: (update: LlmUpdate) => void,
  signal?: AbortSignal,
): Promise<LlmCompletion> {
  try {
    return await requestOpenAiResponses(config, messages, tools, maxTokens, schema, Boolean(onUpdate), onUpdate, signal);
  } catch (error) {
    if (!(error instanceof ResponsesUnsupported) || !onUpdate) throw error;
  }
  return requestOpenAiResponses(config, messages, tools, maxTokens, schema, false, undefined, signal);
}

async function requestOpenAiResponses(
  config: LlmRuntimeConfig,
  messages: LlmTurnMessage[],
  tools: LlmTool[],
  maxTokens: number,
  schema: ResponseSchema | undefined,
  stream: boolean,
  onUpdate?: (update: LlmUpdate) => void,
  signal?: AbortSignal,
): Promise<LlmCompletion> {
  const url = providerResponsesUrl(config.provider);
  if (!url) throw new ResponsesUnsupported("This provider does not offer the Responses API.");
  const response = await fetch(url, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      store: false,
      input: toOpenAiResponsesInput(messages),
      reasoning: { effort: "low", summary: "auto" },
      max_output_tokens: Math.max(maxTokens, THINKING_MAX_TOKENS),
      ...(stream ? { stream: true } : {}),
      ...(schema
        ? {
            text: {
              format: {
                type: "json_schema",
                name: "agent_reply",
                strict: true,
                schema,
              },
            },
          }
        : {}),
      ...(tools.length > 0
        ? {
            tools: tools.map((tool) => ({
              type: "function",
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            })),
          }
        : {}),
    }),
  });
  const label = llmProvider(config.provider).label;
  if (response.status === 400) throw new ResponsesUnsupported(await providerError(response, label));
  if (!response.ok) throw new Error(await providerError(response, label));
  let usage: LlmUsage | undefined;
  let output: unknown;
  let outputText: unknown;
  if (stream) {
    const streamed = await readOpenAiStream(response, onUpdate);
    output = streamed.output;
    outputText = streamed.output_text;
    usage = streamed.usage;
  } else {
    const body = (await response.json()) as { output?: unknown; output_text?: unknown; usage?: unknown };
    output = body.output;
    outputText = body.output_text;
    usage = parseLlmUsage(body.usage);
  }
  const parsed = readResponsesOutput(output, outputText);
  return {
    text: parsed.text,
    thought: parsed.thought,
    toolCalls: parsed.toolCalls,
    ...(parsed.blocks.length > 0 ? { replay: { api: "openai" as const, items: parsed.blocks } } : {}),
    ...(usage ? { usage } : {}),
  };
}

async function readAnthropicStream(
  response: Response,
  onUpdate: (update: LlmUpdate) => void,
): Promise<{ content: unknown; usage?: LlmUsage }> {
  if (!response.body) throw new Error("Anthropic returned an empty stream.");
  return readAnthropicBlocks(response.body, (thought) => onUpdate({ thought }));
}

async function readOpenAiStream(
  response: Response,
  onUpdate?: (update: LlmUpdate) => void,
): Promise<{ output?: unknown; output_text?: unknown; usage?: LlmUsage }> {
  if (!response.body) throw new Error("OpenAI returned an empty stream.");
  const streamed = await readResponsesStream(response.body, (thought) => onUpdate?.({ thought }));
  return { output: streamed.output, output_text: streamed.outputText, usage: streamed.usage };
}

async function completeOpenAiChat(
  config: LlmRuntimeConfig,
  messages: LlmTurnMessage[],
  tools: LlmTool[],
  maxTokens = MAX_TOKENS,
  schema?: ResponseSchema,
  signal?: AbortSignal,
  stream = false,
  onUpdate?: (update: LlmUpdate) => void,
): Promise<LlmCompletion> {
  const url = providerChatCompletionsUrl(config.provider);
  if (!url) throw new Error("This provider is not available.");
  const label = llmProvider(config.provider).label;
  const response = await fetch(url, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      messages: messages.flatMap(toOpenAiMessage),
      ...(tools.length > 0
        ? {
            tools: tools.map((tool) => ({
              type: "function",
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              },
            })),
          }
        : {}),
      ...(schema
        ? {
            response_format: {
              type: "json_schema",
              json_schema: { name: "agent_reply", strict: false, schema },
            },
          }
        : {}),
      max_tokens: maxTokens,
      ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
    }),
  });
  if (!response.ok) throw new Error(await providerError(response, label));
  if (stream) {
    if (!response.body) throw new Error(`${label} returned an empty stream.`);
    const streamed = await readChatStream(response.body, (thought) => onUpdate?.({ thought }));
    const toolCalls: LlmToolCall[] = [];
    for (const call of streamed.toolCalls) {
      if (!call.name) continue;
      toolCalls.push({
        id: call.id || crypto.randomUUID(),
        name: call.name,
        arguments: parseArgs(call.arguments),
      });
    }
    return {
      text: streamed.content.trim(),
      thought: streamed.reasoning.trim(),
      toolCalls,
      ...(streamed.usage ? { usage: streamed.usage } : {}),
    };
  }
  const body = (await response.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
    usage?: unknown;
  };
  const message = body.choices?.[0]?.message;
  const toolCalls: LlmToolCall[] = [];
  for (const call of message?.tool_calls ?? []) {
    const name = call.function?.name;
    if (!name) continue;
    toolCalls.push({
      id: call.id || crypto.randomUUID(),
      name,
      arguments: parseArgs(call.function?.arguments),
    });
  }
  const usage = parseLlmUsage(body.usage);
  return {
    text: (message?.content ?? "").trim(),
    thought: "",
    toolCalls,
    ...(usage ? { usage } : {}),
  };
}

function toOpenAiResponsesInput(messages: LlmTurnMessage[]): unknown[] {
  const input: unknown[] = [];
  for (const message of messages) {
    const replay = messageReplay(message);
    if (replay?.api === "openai") {
      input.push(...replay.items);
      continue;
    }
    if (message.role === "tool") {
      input.push({ type: "function_call_output", call_id: message.toolCallId, output: message.content });
      continue;
    }
    if ("toolCalls" in message && message.toolCalls.length > 0) {
      if (message.content) input.push({ role: "assistant", content: message.content });
      for (const call of message.toolCalls) {
        input.push({
          type: "function_call",
          call_id: call.id,
          name: call.name,
          arguments: JSON.stringify(call.arguments),
        });
      }
      continue;
    }
    input.push({ role: message.role, content: message.content });
  }
  return input;
}

function messageReplay(message: LlmTurnMessage): LlmReplay | undefined {
  return "replay" in message ? message.replay : undefined;
}

function toOpenAiMessage(message: LlmTurnMessage): Array<Record<string, unknown>> {
  if (message.role === "tool") {
    return [
      {
        role: "tool",
        tool_call_id: message.toolCallId,
        content: message.content,
      },
    ];
  }
  if ("toolCalls" in message && message.toolCalls.length > 0) {
    return [
      {
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.arguments) },
        })),
      },
    ];
  }
  return [{ role: message.role, content: message.content }];
}

async function completeAnthropic(
  config: LlmRuntimeConfig,
  messages: LlmTurnMessage[],
  tools: LlmTool[],
  thinking = true,
  maxTokens = MAX_TOKENS,
  schema?: ResponseSchema,
  onUpdate?: (update: LlmUpdate) => void,
  signal?: AbortSignal,
): Promise<LlmCompletion> {
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n");
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal,
    headers: {
      "x-api-key": config.apiKey ?? "",
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: thinking ? THINKING_BUDGET + maxTokens : maxTokens,
      ...(thinking ? { thinking: { type: "enabled", budget_tokens: THINKING_BUDGET } } : {}),
      ...(onUpdate ? { stream: true } : {}),
      ...(system ? { system } : {}),
      messages: toAnthropicMessages(messages.filter((message) => message.role !== "system")),
      ...(schema ? { output_config: { format: { type: "json_schema", schema } } } : {}),
      ...(tools.length > 0
        ? {
            tools: tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              input_schema: tool.parameters,
            })),
          }
        : {}),
    }),
  });
  if (response.status === 400 && onUpdate) {
    await response.arrayBuffer();
    return completeAnthropic(config, messages, tools, thinking, maxTokens, schema, undefined, signal);
  }
  if (
    response.status === 400 &&
    thinking &&
    !messages.some((message) => messageReplay(message)?.api === "anthropic")
  ) {
    await response.arrayBuffer();
    return completeAnthropic(config, messages, tools, false, maxTokens, schema);
  }
  if (!response.ok) throw new Error(await providerError(response, "Anthropic"));
  let content: unknown;
  let usage: LlmUsage | undefined;
  if (onUpdate) {
    const streamed = await readAnthropicStream(response, onUpdate);
    content = streamed.content;
    usage = streamed.usage;
  } else {
    const body = (await response.json()) as { content?: unknown; usage?: unknown };
    content = body.content;
    usage = parseLlmUsage(body.usage);
  }
  const parsed = readAnthropicContent(content);
  return {
    text: parsed.text,
    thought: parsed.thought,
    toolCalls: parsed.toolCalls,
    ...(parsed.blocks.length > 0 ? { replay: { api: "anthropic" as const, items: parsed.blocks } } : {}),
    ...(usage ? { usage } : {}),
  };
}

function toAnthropicMessages(messages: LlmTurnMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    if (message.role === "tool") {
      const block = {
        type: "tool_result",
        tool_use_id: message.toolCallId,
        content: message.content,
      };
      const previous = out[out.length - 1];
      if (previous?.role === "user" && Array.isArray(previous.content)) {
        (previous.content as unknown[]).push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
      continue;
    }
    if ("toolCalls" in message && message.toolCalls.length > 0) {
      const replay = messageReplay(message);
      if (replay?.api === "anthropic") {
        out.push({ role: "assistant", content: replay.items });
        continue;
      }
      const content: unknown[] = [];
      if (message.content) content.push({ type: "text", text: message.content });
      for (const call of message.toolCalls) {
        content.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: call.arguments,
        });
      }
      out.push({ role: "assistant", content });
      continue;
    }
    if (message.role === "system") continue;
    out.push({ role: message.role, content: message.content });
  }
  return out;
}

async function completeGoogle(
  config: LlmRuntimeConfig,
  messages: LlmTurnMessage[],
  tools: LlmTool[],
  thinking = true,
  maxTokens = MAX_TOKENS,
  schema?: ResponseSchema,
  onUpdate?: (update: LlmUpdate) => void,
  signal?: AbortSignal,
): Promise<LlmCompletion> {
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n");
  const response = await fetch(googleGenerateUrl(config.model), {
    method: "POST",
    signal,
    headers: {
      "x-goog-api-key": config.apiKey ?? "",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: toGoogleContents(messages.filter((message) => message.role !== "system")),
      ...(tools.length > 0
        ? {
            tools: [
              {
                functionDeclarations: tools.map((tool) => ({
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.parameters,
                })),
              },
            ],
          }
        : {}),
      generationConfig: {
        maxOutputTokens: maxTokens,
        ...(thinking ? { thinkingConfig: { includeThoughts: true } } : {}),
        ...(schema ? { responseMimeType: "application/json", responseJsonSchema: schema } : {}),
      },
    }),
  });
  if (response.status === 400 && (thinking || schema)) {
    await response.arrayBuffer();
    if (thinking) {
      return completeGoogle(config, messages, tools, false, maxTokens, schema, onUpdate, signal);
    }
    return completeGoogle(config, messages, tools, false, maxTokens, undefined, onUpdate, signal);
  }
  if (!response.ok) throw new Error(await providerError(response, "Google"));
  if (!response.body) throw new Error("Google returned an empty stream.");
  const streamed = await readGoogleStream(response.body, (thought) => onUpdate?.({ thought }));
  return {
    text: streamed.text.trim(),
    thought: streamed.thought.trim(),
    toolCalls: streamed.toolCalls.map((call) => ({
      id: crypto.randomUUID(),
      name: call.name,
      arguments: call.args,
    })),
    ...(streamed.usage ? { usage: streamed.usage } : {}),
  };
}

function toGoogleContents(messages: LlmTurnMessage[]): Array<Record<string, unknown>> {
  const contents: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    if (message.role === "tool") {
      const part = {
        functionResponse: {
          name: message.name,
          response: { result: message.content },
        },
      };
      const previous = contents[contents.length - 1];
      if (previous?.role === "user" && Array.isArray(previous.parts)) {
        (previous.parts as unknown[]).push(part);
      } else {
        contents.push({ role: "user", parts: [part] });
      }
      continue;
    }
    if ("toolCalls" in message && message.toolCalls.length > 0) {
      const parts: unknown[] = [];
      if (message.content) parts.push({ text: message.content });
      for (const call of message.toolCalls) {
        parts.push({ functionCall: { name: call.name, args: call.arguments } });
      }
      contents.push({ role: "model", parts });
      continue;
    }
    if (message.role === "system") continue;
    contents.push({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    });
  }
  return contents;
}

function withIds(calls: ToolCall[]): LlmToolCall[] {
  return calls.map((call) => ({ ...call, id: crypto.randomUUID() }));
}

function parseArgs(value: string | undefined): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function providerError(response: Response, label: string): Promise<string> {
  const raw = await response.text();
  let message = `${label} request failed (${response.status}).`;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } | string };
    if (typeof parsed.error === "string" && parsed.error.trim()) message = parsed.error.trim();
    else if (parsed.error && typeof parsed.error === "object" && parsed.error.message?.trim()) {
      message = parsed.error.message.trim();
    }
  } catch {
    // Keep the status message. The raw body can contain request details.
  }
  return message.slice(0, 300);
}
