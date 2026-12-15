import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ACCENT } from "../../accent.ts";
import {
  DEFAULT_COMPANY_NAME,
  liveDictationEnabled,
  readAccent,
  readAgentTurnConcurrency,
  readCompanyLogo,
  readCompanyName,
} from "./deployment.ts";

function env(partial: Partial<Env>): Env {
  return partial as Env;
}

test("accent reads ACCENT_COLOR", () => {
  assert.equal(readAccent(env({ ACCENT_COLOR: "teal" })), "teal");
  assert.equal(readAccent(env({ ACCENT_COLOR: " crimson " })), DEFAULT_ACCENT);
  assert.equal(readAccent(env({})), DEFAULT_ACCENT);
});

test("live dictation needs LIVE_DICTATION true", () => {
  assert.equal(liveDictationEnabled(env({ LIVE_DICTATION: "true" })), true);
  assert.equal(liveDictationEnabled(env({ LIVE_DICTATION: "false" })), false);
  assert.equal(liveDictationEnabled(env({ LIVE_DICTATION: "1" })), false);
  assert.equal(liveDictationEnabled(env({})), false);
});

test("company name falls back to INTx", () => {
  assert.equal(readCompanyName(env({ COMPANY_NAME: "Acme" })), "Acme");
  assert.equal(readCompanyName(env({ COMPANY_NAME: "  " })), DEFAULT_COMPANY_NAME);
  assert.equal(readCompanyName(env({})), DEFAULT_COMPANY_NAME);
});

test("agent turn concurrency is a positive integer", () => {
  assert.equal(readAgentTurnConcurrency(env({ AGENT_TURN_CONCURRENCY: "3" })), 3);
  assert.equal(readAgentTurnConcurrency(env({ AGENT_TURN_CONCURRENCY: " 12 " })), 12);
  assert.equal(readAgentTurnConcurrency(env({ AGENT_TURN_CONCURRENCY: "" })), null);
  assert.equal(readAgentTurnConcurrency(env({ AGENT_TURN_CONCURRENCY: "0" })), null);
  assert.equal(readAgentTurnConcurrency(env({ AGENT_TURN_CONCURRENCY: "3.5" })), null);
  assert.equal(readAgentTurnConcurrency(env({})), null);
});

test("company logo trims empty to blank", () => {
  assert.equal(readCompanyLogo(env({ COMPANY_LOGO: "/logo.svg" })), "/logo.svg");
  assert.equal(readCompanyLogo(env({ COMPANY_LOGO: "  " })), "");
  assert.equal(readCompanyLogo(env({})), "");
});
