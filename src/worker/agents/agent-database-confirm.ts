import { proposalFrom } from "../apps/app-database-proposal.ts";
import { readAgentDbCalls, writeAgentDbCalls } from "./agent-db-call-db.ts";
import { readAgentChatMessage, runAgentStore } from "./agent-stub.ts";
import { STORE_SCHEMA } from "./agent-store.ts";
import { getAgentForOwner } from "./agents-db.ts";

/** Owner confirms a database proposal from this agent's chat. */
export async function confirmAgentDatabaseProposal(
  env: Env,
  ownerId: string,
  agentId: string,
  messageId: string,
): Promise<{ calls: { name: string }[] } | { error: string }> {
  if (!/^[A-Za-z0-9-]{1,80}$/.test(messageId)) return { error: "That proposal was not found." };
  const agent = await getAgentForOwner(env, ownerId, agentId);
  if (!agent) return { error: "Agent not found." };

  const existing = await readProvision(env, agentId, messageId);
  if (existing) {
    return {
      calls: (await readAgentDbCalls(env, agentId))
        .filter((call) => call.enabled)
        .map((call) => ({ name: call.name })),
    };
  }

  const message = await readAgentChatMessage(env, ownerId, agentId, messageId);
  if (!message || message.role !== "assistant") return { error: "That proposal was not found." };
  const proposal = proposalFrom(message.content);
  if ("error" in proposal) return { error: "That proposal was not found." };

  const created = await runAgentStore(env, ownerId, agentId, STORE_SCHEMA, { statement: proposal.statement });
  const failed = storeError(created);
  if (failed) return { error: failed };

  const current = await readAgentDbCalls(env, agentId);
  const byName = new Map(current.map((call) => [call.name, call]));
  for (const call of proposal.calls) byName.set(call.name, call);
  const merged = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  await writeAgentDbCalls(env, agentId, merged);
  await env.DB.prepare(
    `INSERT INTO agent_database_proposals (message_id, agent_id) VALUES (?, ?)
     ON CONFLICT(message_id) DO NOTHING`,
  )
    .bind(messageId, agentId)
    .run();
  return {
    calls: merged.filter((call) => call.enabled).map((call) => ({ name: call.name })),
  };
}

async function readProvision(env: Env, agentId: string, messageId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT 1 AS found FROM agent_database_proposals WHERE message_id = ? AND agent_id = ?",
  )
    .bind(messageId, agentId)
    .first<{ found: number }>();
  return Boolean(row);
}

function storeError(text: string | null): string | null {
  if (!text) return "The table could not be created.";
  try {
    const parsed = JSON.parse(text) as { error?: unknown };
    if (typeof parsed.error !== "string") return null;
    if (/already exists/i.test(parsed.error)) return null;
    return parsed.error;
  } catch {
    return "The table could not be created.";
  }
}
