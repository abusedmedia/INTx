export const DEFAULT_AGENT_INSTRUCTIONS =
  "You are a helpful assistant. Answer clearly and concisely.";

export const MAX_AGENT_INSTRUCTIONS = 8000;

export function normalizeAgentPrompt(value: string): { prompt: string } | { error: string } {
  const prompt = value.trim();
  if (prompt.length > MAX_AGENT_INSTRUCTIONS) {
    return { error: `Keep the prompt within ${MAX_AGENT_INSTRUCTIONS} characters.` };
  }
  return { prompt };
}
