import assert from "node:assert/strict";
import test from "node:test";
import { agentInstructionsAssistPrompt, parseAgentInstructionsAssist } from "./agent-prompt-assist-prompt.ts";

test("assist prompt asks for an instructions fence", () => {
  const prompt = agentInstructionsAssistPrompt();
  assert.match(prompt, /instructions fence/);
});

test("parseAgentInstructionsAssist reads an instructions fence", () => {
  const parsed = parseAgentInstructionsAssist(
    "Here is a draft.\n\n```instructions\nYou are brief.\n```\n",
  );
  assert.equal(parsed.instructions, "You are brief.");
  assert.equal(parsed.reply, "Here is a draft.");
});

test("parseAgentInstructionsAssist keeps plain replies", () => {
  const parsed = parseAgentInstructionsAssist("What tone should this agent use?");
  assert.equal(parsed.instructions, null);
  assert.equal(parsed.reply, "What tone should this agent use?");
});
