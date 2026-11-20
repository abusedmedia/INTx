import { readAgentDbCalls, writeAgentDbCalls } from "../agents/agent-db-call-db.ts";
import { readAppAgentDbCalls, writeAppAgentDbCalls } from "../agents/agent-db-call-grants.ts";
import { resolveStoredAgentModel } from "../agents/agent-settings.ts";
import { deleteOwnedAgent, runAgentStore } from "../agents/agent-stub.ts";
import { STORE_SCHEMA } from "../agents/agent-store.ts";
import { createAgent, getAgentById, getAgentForOwner, updateAgentForOwner } from "../agents/agents-db.ts";
import { proposalFrom, type DatabaseProposal } from "./app-database-proposal.ts";
import { listAppMessages, readAppFocus, writeAppAgents } from "./apps-db.ts";

export async function confirmDatabaseProposal(
  env: Env,
  ownerId: string,
  appId: string,
  messageId: string,
): Promise<{ agentId: string; name: string; calls: { name: string }[]; created: boolean } | { error: string }> {
  if (!/^[A-Za-z0-9-]{1,80}$/.test(messageId)) return { error: "That proposal was not found." };
  const messages = await listAppMessages(env, appId);
  const message = messages.find((item) => item.id === messageId && item.role === "assistant");
  if (!message) return { error: "That proposal was not found." };
  const proposal = proposalFrom(message.content);
  if ("error" in proposal) return { error: "That proposal was not found." };

  const existing = await readProvision(env, appId, messageId);
  if (existing) {
    const agent = await getAgentById(env, existing);
    if (agent && agent.owner_id === ownerId) {
      const calls = await enabledCallNames(env, agent.id);
      await ensureChecked(
        env,
        appId,
        agent.id,
        calls.map((call) => call.name),
      );
      return ready(agent.id, agent.name, calls, !proposal.agentId);
    }
  }

  if (proposal.agentId) {
    return updateExisting(env, ownerId, appId, messageId, proposal);
  }
  return createNew(env, ownerId, appId, messageId, proposal);
}

async function createNew(
  env: Env,
  ownerId: string,
  appId: string,
  messageId: string,
  proposal: DatabaseProposal,
): Promise<{ agentId: string; name: string; calls: { name: string }[]; created: boolean } | { error: string }> {
  const model = await resolveStoredAgentModel(env);
  const agent = await createAgent(env, ownerId, proposal.name, proposal.instructions, model.provider, model.model);
  const created = await runAgentStore(env, ownerId, agent.id, STORE_SCHEMA, { statement: proposal.statement });
  const failed = storeError(created);
  if (failed) {
    await deleteOwnedAgent(env, ownerId, agent.id);
    return { error: failed };
  }
  await writeAgentDbCalls(env, agent.id, proposal.calls);
  await env.DB.prepare(
    `INSERT INTO app_database_agents (message_id, app_id, agent_id) VALUES (?, ?, ?)
     ON CONFLICT(message_id) DO NOTHING`,
  )
    .bind(messageId, appId, agent.id)
    .run();
  const saved = await readProvision(env, appId, messageId);
  if (saved && saved !== agent.id) {
    await deleteOwnedAgent(env, ownerId, agent.id);
    const winner = await getAgentById(env, saved);
    if (!winner || winner.owner_id !== ownerId) return { error: "That proposal was not found." };
    const calls = await enabledCallNames(env, winner.id);
    await ensureChecked(
      env,
      appId,
      winner.id,
      calls.map((call) => call.name),
    );
    return ready(winner.id, winner.name, calls, true);
  }
  const callNames = proposal.calls.filter((call) => call.enabled).map((call) => call.name);
  await ensureChecked(env, appId, agent.id, callNames);
  return ready(
    agent.id,
    agent.name,
    callNames.map((name) => ({ name })),
    true,
  );
}

async function updateExisting(
  env: Env,
  ownerId: string,
  appId: string,
  messageId: string,
  proposal: DatabaseProposal,
): Promise<{ agentId: string; name: string; calls: { name: string }[]; created: boolean } | { error: string }> {
  const agentId = proposal.agentId!;
  const agent = await getAgentForOwner(env, ownerId, agentId);
  if (!agent) return { error: "That agent is not available to update." };

  if (proposal.statement) {
    const applied = await runAgentStore(env, ownerId, agentId, STORE_SCHEMA, { statement: proposal.statement });
    const failed = storeError(applied);
    if (failed) return { error: failed };
  }

  await updateAgentForOwner(env, ownerId, agentId, {
    name: proposal.name,
    instructions: proposal.instructions,
  });

  const current = await readAgentDbCalls(env, agentId);
  const byName = new Map(current.map((call) => [call.name, call]));
  for (const call of proposal.calls) byName.set(call.name, call);
  const merged = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  await writeAgentDbCalls(env, agentId, merged);

  await env.DB.prepare(
    `INSERT INTO app_database_agents (message_id, app_id, agent_id) VALUES (?, ?, ?)
     ON CONFLICT(message_id) DO NOTHING`,
  )
    .bind(messageId, appId, agentId)
    .run();

  const callNames = merged.filter((call) => call.enabled).map((call) => call.name);
  await ensureChecked(env, appId, agentId, callNames);
  return ready(
    agentId,
    proposal.name,
    callNames.map((name) => ({ name })),
    false,
  );
}

function ready(
  agentId: string,
  name: string,
  calls: { name: string }[],
  created: boolean,
): { agentId: string; name: string; calls: { name: string }[]; created: boolean } {
  return { agentId, name, calls, created };
}

async function enabledCallNames(env: Env, agentId: string): Promise<{ name: string }[]> {
  return (await readAgentDbCalls(env, agentId))
    .filter((call) => call.enabled)
    .map((call) => ({ name: call.name }));
}

async function readProvision(env: Env, appId: string, messageId: string): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT agent_id FROM app_database_agents WHERE message_id = ? AND app_id = ?",
  )
    .bind(messageId, appId)
    .first<{ agent_id: string }>();
  return row?.agent_id ?? null;
}

async function ensureChecked(env: Env, appId: string, agentId: string, callNames: string[]): Promise<void> {
  const focus = await readAppFocus(env, appId);
  const ids = focus?.agentsConfigured ? [...focus.agentIds] : [];
  const nextIds = ids.includes(agentId) ? ids : [...ids, agentId];
  if (!ids.includes(agentId)) await writeAppAgents(env, appId, nextIds);
  const granted = await readAppAgentDbCalls(env, appId, nextIds);
  const merged = new Set(granted.get(agentId) ?? []);
  for (const name of callNames) merged.add(name);
  await writeAppAgentDbCalls(
    env,
    appId,
    nextIds.map((id) => ({
      agentId: id,
      calls: id === agentId ? [...merged].sort() : (granted.get(id) ?? []),
    })),
  );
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
