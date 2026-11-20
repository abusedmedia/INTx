import { agentTriggerFlags, type AgentTriggerFlags } from "../../agent-triggers.ts";
import {
  applySidebarPlacement,
  placementFromRow,
  type SidebarPlacement,
} from "../shell/sidebar-placement.ts";
import { DEFAULT_AGENT_INSTRUCTIONS } from "./agents-defaults";

export { DEFAULT_AGENT_INSTRUCTIONS, MAX_AGENT_INSTRUCTIONS } from "./agents-defaults";

const AGENT_COLUMNS = "name, instructions, provider, model, folder, starred, created_at";

export type AgentRow = {
  id: string;
  name: string;
  instructions: string;
  provider: string;
  model: string;
  folder: string;
  starred: boolean;
  created_at: string;
};

export type AgentView = AgentRow;

export type AgentAccessRole = "owner" | "member";

export type VisibleAgent = AgentRow & { role: AgentAccessRole; triggers: AgentTriggerFlags };

export function toAgentView<T extends AgentRow>(agent: T): T {
  return agent;
}

function agentFromRow(
  row: Omit<AgentRow, "folder" | "starred"> & {
    owner_id?: string;
    folder?: string | null;
    starred?: number | boolean | null;
  },
): AgentRow {
  const placement = placementFromRow({
    folder: row.folder,
    starred: typeof row.starred === "boolean" ? (row.starred ? 1 : 0) : row.starred,
  });
  return {
    id: row.id,
    name: row.name,
    instructions: row.instructions,
    provider: row.provider,
    model: row.model,
    folder: placement.folder,
    starred: placement.starred,
    created_at: row.created_at,
  };
}

export type DeploymentAgent = {
  id: string;
  name: string;
  ownerEmail: string;
};

export async function listAgentsForOwner(env: Env, ownerId: string): Promise<AgentRow[]> {
  const result = await env.DB.prepare(
    `SELECT id, ${AGENT_COLUMNS} FROM agents WHERE owner_id = ? ORDER BY created_at`,
  )
    .bind(ownerId)
    .all<AgentRow>();
  return result.results.map((row) => agentFromRow(row));
}

type ListedAgentRow = AgentRow & {
  owner_id: string;
  schedule_enabled: number;
  api_enabled: number;
  webhook_enabled: number;
  function_enabled: number;
  mcp_enabled: number;
};

export async function listAgentsForUser(env: Env, userId: string): Promise<VisibleAgent[]> {
  const result = await env.DB.prepare(
    `SELECT a.id, a.owner_id, a.name, a.instructions, a.provider, a.model, a.folder, a.starred, a.created_at,
            COALESCE(t.schedule_enabled, 0) AS schedule_enabled,
            COALESCE(t.api_enabled, 0) AS api_enabled,
            COALESCE(t.webhook_enabled, 0) AS webhook_enabled,
            COALESCE(t.function_enabled, 0) AS function_enabled,
            COALESCE(t.mcp_enabled, 0) AS mcp_enabled
     FROM agents a
     LEFT JOIN agent_triggers t ON t.agent_id = a.id
     WHERE a.owner_id = ?
        OR a.id IN (
          SELECT ga.agent_id
          FROM group_agents ga
          JOIN group_members gm ON gm.group_id = ga.group_id
          WHERE gm.user_id = ?
        )
     ORDER BY a.created_at`,
  )
    .bind(userId, userId)
    .all<ListedAgentRow>();
  return result.results.map((row) => ({
    ...agentFromRow(row),
    role: row.owner_id === userId ? "owner" : "member",
    triggers: agentTriggerFlags(row),
  }));
}

export async function getAgentAccess(
  env: Env,
  userId: string,
  agentId: string,
): Promise<{ agent: AgentRow; ownerId: string; role: AgentAccessRole } | null> {
  const row = await env.DB.prepare(
    `SELECT id, owner_id, ${AGENT_COLUMNS}
     FROM agents
     WHERE id = ?
       AND (
         owner_id = ?
         OR id IN (
           SELECT ga.agent_id
           FROM group_agents ga
           JOIN group_members gm ON gm.group_id = ga.group_id
           WHERE gm.user_id = ?
         )
       )`,
  )
    .bind(agentId, userId, userId)
    .first<AgentRow & { owner_id: string }>();
  if (!row) return null;
  return {
    ownerId: row.owner_id,
    role: row.owner_id === userId ? "owner" : "member",
    agent: agentFromRow(row),
  };
}

export async function listDeploymentAgents(env: Env): Promise<DeploymentAgent[]> {
  const result = await env.DB.prepare(
    `SELECT a.id, a.name, u.email AS owner_email
     FROM agents a
     JOIN users u ON u.id = a.owner_id
     ORDER BY a.created_at`,
  ).all<{ id: string; name: string; owner_email: string }>();
  return result.results.map((row) => ({
    id: row.id,
    name: row.name,
    ownerEmail: row.owner_email,
  }));
}

export async function createAgent(
  env: Env,
  ownerId: string,
  name: string,
  instructions: string = DEFAULT_AGENT_INSTRUCTIONS,
  provider = "",
  model = "",
): Promise<AgentRow> {
  const id = crypto.randomUUID();
  const created_at = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO agents (id, owner_id, name, instructions, provider, model, folder, starred, created_at)
     VALUES (?, ?, ?, ?, ?, ?, '', 0, ?)`,
  )
    .bind(id, ownerId, name, instructions, provider, model, created_at)
    .run();
  return { id, name, instructions, provider, model, folder: "", starred: false, created_at };
}

export async function getAgentById(
  env: Env,
  agentId: string,
): Promise<(AgentRow & { owner_id: string }) | null> {
  const row = await env.DB.prepare(
    `SELECT id, owner_id, ${AGENT_COLUMNS} FROM agents WHERE id = ?`,
  )
    .bind(agentId)
    .first<AgentRow & { owner_id: string }>();
  if (!row) return null;
  return { ...agentFromRow(row), owner_id: row.owner_id };
}

export async function getAgentForOwner(
  env: Env,
  ownerId: string,
  agentId: string,
): Promise<AgentRow | null> {
  const row = await env.DB.prepare(
    `SELECT id, ${AGENT_COLUMNS} FROM agents WHERE id = ? AND owner_id = ?`,
  )
    .bind(agentId, ownerId)
    .first<AgentRow>();
  return row ? agentFromRow(row) : null;
}

export async function updateAgentForOwner(
  env: Env,
  ownerId: string,
  agentId: string,
  patch: {
    name?: string;
    instructions?: string;
    provider?: string;
    model?: string;
    folder?: unknown;
    starred?: unknown;
  },
): Promise<AgentRow | { error: string } | null> {
  const agent = await getAgentForOwner(env, ownerId, agentId);
  if (!agent) return null;

  const name = patch.name ?? agent.name;
  const instructions = patch.instructions ?? agent.instructions;
  const provider = patch.provider ?? agent.provider;
  const model = patch.model ?? agent.model;
  const placement = applySidebarPlacement(
    { folder: agent.folder, starred: agent.starred },
    {
      ...(patch.folder !== undefined ? { folder: patch.folder } : {}),
      ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
    },
  );
  if ("error" in placement) return placement;

  await env.DB.prepare(
    `UPDATE agents
     SET name = ?, instructions = ?, provider = ?, model = ?, folder = ?, starred = ?
     WHERE id = ? AND owner_id = ?`,
  )
    .bind(name, instructions, provider, model, placement.folder, placement.starred ? 1 : 0, agentId, ownerId)
    .run();

  return { ...agent, name, instructions, provider, model, folder: placement.folder, starred: placement.starred };
}

export type { SidebarPlacement };

export async function deleteAgentForOwner(
  env: Env,
  ownerId: string,
  agentId: string,
): Promise<boolean> {
  const agent = await getAgentForOwner(env, ownerId, agentId);
  if (!agent) return false;

  await env.DB.batch([
    env.DB.prepare("DELETE FROM chat_messages WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_audience WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM runs WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_triggers WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_db_calls WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_database_proposals WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM app_database_agents WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_tools WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_agent_db_calls WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_agent_db_calls WHERE callee_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_agents WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_agents WHERE callee_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM group_agents WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM app_agent_db_calls WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM app_agents WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agent_records WHERE agent_id = ?").bind(agentId),
    env.DB.prepare("DELETE FROM agents WHERE id = ? AND owner_id = ?").bind(agentId, ownerId),
  ]);
  return true;
}
