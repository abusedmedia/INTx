import { MAX_AGENT_INSTRUCTIONS } from "./agents-defaults.ts";

export type AgentPromptAssistMessage = { role: "user" | "assistant"; content: string };

const INSTRUCTIONS_FENCE = /```(?:instructions)?\s*([\s\S]*?)```/i;

export function agentInstructionsAssistPrompt(): string {
  return [
    "You help the person write or refine the system prompt (instructions) for one INTx agent.",
    "Answer in plain sentences. Ask a short question when something important is missing.",
    "When you write or change the instructions, also return the full text in one instructions fence.",
    "When you are only answering or guiding, do not return an instructions fence.",
    "Instructions are plain text, not markdown. They are sent to the model on every turn for that agent.",
    "Keep them focused: role, tone, what to do, what to avoid, and any domain rules.",
    "Do not mention INTx, widgets, or tools unless the person asks.",
    `Stay within ${MAX_AGENT_INSTRUCTIONS} characters.`,
    "Example fence:\n```instructions\nYou are a concise assistant for billing questions. Answer in the person's language.\n```",
  ].join("\n");
}

export function parseAgentInstructionsAssist(text: string): { instructions: string | null; reply: string } {
  const fenced = text.match(INSTRUCTIONS_FENCE);
  const reply = text.replace(/```(?:instructions)?\s*[\s\S]*?```/gi, "").trim();
  if (fenced) {
    const instructions = fenced[1].trim();
    if (instructions.length > 0) return { instructions, reply };
  }
  return { instructions: null, reply: text.trim() };
}
