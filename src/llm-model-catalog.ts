import type { LlmProviderId } from "./llm-providers.ts";

/** A suggested model. Saving it onto a provider is a separate step in Models. */
export type CatalogModel = {
  provider: LlmProviderId;
  id: string;
  label: string;
  description: string;
  contextTokens?: number;
  inputPerMillion?: number;
  outputPerMillion?: number;
};

/**
 * Suggestions only. Rates are a starting point an admin can change.
 * Nothing here is enabled until it is saved on the deployment.
 */
export const LLM_MODEL_CATALOG: CatalogModel[] = [
  {
    provider: "cloudflare",
    id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    label: "Llama 3.3 70B",
    description: "Workers AI instruction model for general chat.",
    contextTokens: 24_000,
  },
  {
    provider: "cloudflare",
    id: "@cf/meta/llama-3.1-8b-instruct-fp8",
    label: "Llama 3.1 8B",
    description: "Smaller Workers AI instruction model.",
    contextTokens: 8_000,
  },
  {
    provider: "cloudflare",
    id: "@cf/meta/llama-3.2-3b-instruct",
    label: "Llama 3.2 3B",
    description: "Compact Workers AI instruction model.",
    contextTokens: 8_000,
  },
  {
    provider: "openai",
    id: "gpt-4o",
    label: "GPT-4o",
    description: "OpenAI multimodal model for general work.",
    contextTokens: 128_000,
    inputPerMillion: 2.5,
    outputPerMillion: 10,
  },
  {
    provider: "openai",
    id: "gpt-4o-mini",
    label: "GPT-4o mini",
    description: "Smaller OpenAI model for faster, cheaper turns.",
    contextTokens: 128_000,
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
  },
  {
    provider: "openai",
    id: "gpt-4.1",
    label: "GPT-4.1",
    description: "OpenAI model for long context and coding.",
    contextTokens: 1_047_576,
    inputPerMillion: 2,
    outputPerMillion: 8,
  },
  {
    provider: "openai",
    id: "gpt-4.1-mini",
    label: "GPT-4.1 mini",
    description: "Smaller GPT-4.1 for everyday turns.",
    contextTokens: 1_047_576,
    inputPerMillion: 0.4,
    outputPerMillion: 1.6,
  },
  {
    provider: "openai",
    id: "o4-mini",
    label: "o4-mini",
    description: "OpenAI reasoning model.",
    contextTokens: 200_000,
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
  },
  {
    provider: "anthropic",
    id: "claude-sonnet-4-5",
    label: "Claude Sonnet 4.5",
    description: "Anthropic model for coding and everyday agent work.",
    contextTokens: 200_000,
    inputPerMillion: 3,
    outputPerMillion: 15,
  },
  {
    provider: "anthropic",
    id: "claude-haiku-4-5",
    label: "Claude Haiku 4.5",
    description: "Faster Anthropic model.",
    contextTokens: 200_000,
    inputPerMillion: 1,
    outputPerMillion: 5,
  },
  {
    provider: "anthropic",
    id: "claude-opus-4-5",
    label: "Claude Opus 4.5",
    description: "Anthropic model for harder reasoning.",
    contextTokens: 200_000,
    inputPerMillion: 5,
    outputPerMillion: 25,
  },
  {
    provider: "google",
    id: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    description: "Google reasoning model with a long context.",
    contextTokens: 1_048_576,
    inputPerMillion: 1.25,
    outputPerMillion: 10,
  },
  {
    provider: "google",
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    description: "Faster Gemini model for agent turns.",
    contextTokens: 1_048_576,
    inputPerMillion: 0.3,
    outputPerMillion: 2.5,
  },
  {
    provider: "google",
    id: "gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash-Lite",
    description: "Lowest-cost Gemini 2.5 model.",
    contextTokens: 1_048_576,
    inputPerMillion: 0.1,
    outputPerMillion: 0.4,
  },
  {
    provider: "openrouter",
    id: "openai/gpt-4o-mini",
    label: "GPT-4o mini",
    description: "OpenAI GPT-4o mini through OpenRouter.",
    contextTokens: 128_000,
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
  },
  {
    provider: "openrouter",
    id: "anthropic/claude-sonnet-4.5",
    label: "Claude Sonnet 4.5",
    description: "Anthropic Claude Sonnet through OpenRouter.",
    contextTokens: 200_000,
    inputPerMillion: 3,
    outputPerMillion: 15,
  },
  {
    provider: "openrouter",
    id: "google/gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    description: "Google Gemini Flash through OpenRouter.",
    contextTokens: 1_048_576,
    inputPerMillion: 0.3,
    outputPerMillion: 2.5,
  },
  {
    provider: "deepseek",
    id: "deepseek-chat",
    label: "DeepSeek Chat",
    description: "DeepSeek general chat model.",
    contextTokens: 128_000,
    inputPerMillion: 0.27,
    outputPerMillion: 1.1,
  },
  {
    provider: "deepseek",
    id: "deepseek-reasoner",
    label: "DeepSeek Reasoner",
    description: "DeepSeek reasoning model.",
    contextTokens: 128_000,
    inputPerMillion: 0.55,
    outputPerMillion: 2.19,
  },
  {
    provider: "moonshot",
    id: "moonshot-v1-8k",
    label: "Moonshot v1 8K",
    description: "Moonshot chat model with an 8K context.",
    contextTokens: 8_000,
    inputPerMillion: 0.2,
    outputPerMillion: 2,
  },
  {
    provider: "moonshot",
    id: "moonshot-v1-32k",
    label: "Moonshot v1 32K",
    description: "Moonshot chat model with a 32K context.",
    contextTokens: 32_000,
    inputPerMillion: 1,
    outputPerMillion: 3,
  },
  {
    provider: "moonshot",
    id: "kimi-k2-0711-preview",
    label: "Kimi K2",
    description: "Moonshot Kimi model for longer agent work.",
    contextTokens: 128_000,
    inputPerMillion: 0.6,
    outputPerMillion: 2.5,
  },
  {
    provider: "xai",
    id: "grok-3",
    label: "Grok 3",
    description: "xAI Grok model for general chat.",
    contextTokens: 131_072,
    inputPerMillion: 3,
    outputPerMillion: 15,
  },
  {
    provider: "xai",
    id: "grok-3-mini",
    label: "Grok 3 mini",
    description: "Smaller xAI Grok model.",
    contextTokens: 131_072,
    inputPerMillion: 0.3,
    outputPerMillion: 0.5,
  },
];

export function catalogForProvider(provider: LlmProviderId): CatalogModel[] {
  return LLM_MODEL_CATALOG.filter((model) => model.provider === provider);
}

export function findCatalogModel(provider: string, id: string): CatalogModel | null {
  return LLM_MODEL_CATALOG.find((model) => model.provider === provider && model.id === id) ?? null;
}
