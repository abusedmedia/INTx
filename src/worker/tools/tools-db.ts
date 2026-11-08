export async function readToolMcp(env: Env): Promise<Map<string, boolean>> {
  const result = await env.DB.prepare("SELECT key, mcp_enabled FROM tool_settings").all<{
    key: string;
    mcp_enabled: number;
  }>();
  return new Map(result.results.map((row) => [row.key, row.mcp_enabled === 1]));
}

export async function writeToolMcp(env: Env, key: string, mcpEnabled: boolean): Promise<void> {
  const now = new Date().toISOString();
  const existing = await env.DB.prepare("SELECT enabled FROM tool_settings WHERE key = ?")
    .bind(key)
    .first<{ enabled: number }>();
  const enabled = existing ? existing.enabled : 1;
  await env.DB.prepare(
    `INSERT INTO tool_settings (key, enabled, mcp_enabled, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET mcp_enabled = excluded.mcp_enabled, updated_at = excluded.updated_at`,
  )
    .bind(key, enabled, mcpEnabled ? 1 : 0, now)
    .run();
}

export async function readToolEnabled(env: Env): Promise<Map<string, boolean>> {
  const result = await env.DB.prepare("SELECT key, enabled FROM tool_settings").all<{
    key: string;
    enabled: number;
  }>();
  return new Map(result.results.map((row) => [row.key, row.enabled === 1]));
}

export async function writeToolEnabled(env: Env, key: string, enabled: boolean): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO tool_settings (key, enabled, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
  )
    .bind(key, enabled ? 1 : 0, now)
    .run();
}

export async function readAgentToolSelection(
  env: Env,
  agentId: string,
): Promise<{ configured: boolean; keys: string[] }> {
  const row = await env.DB.prepare("SELECT tools_set FROM agents WHERE id = ?")
    .bind(agentId)
    .first<{ tools_set: number }>();
  if (!row || row.tools_set !== 1) return { configured: false, keys: [] };
  const result = await env.DB.prepare("SELECT tool_key FROM agent_tools WHERE agent_id = ? ORDER BY tool_key")
    .bind(agentId)
    .all<{ tool_key: string }>();
  return { configured: true, keys: result.results.map((item) => item.tool_key) };
}

export async function writeAgentToolSelection(env: Env, agentId: string, keys: string[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_tools WHERE agent_id = ?").bind(agentId),
    ...keys.map((key) =>
      env.DB.prepare("INSERT INTO agent_tools (agent_id, tool_key, created_at) VALUES (?, ?, ?)").bind(
        agentId,
        key,
        now,
      ),
    ),
    env.DB.prepare("UPDATE agents SET tools_set = 1 WHERE id = ?").bind(agentId),
  ]);
}

export async function readAgentAgentSelection(
  env: Env,
  agentId: string,
): Promise<{ configured: boolean; ids: string[] }> {
  const row = await env.DB.prepare("SELECT agents_set FROM agents WHERE id = ?")
    .bind(agentId)
    .first<{ agents_set: number }>();
  if (!row || row.agents_set !== 1) return { configured: false, ids: [] };
  const result = await env.DB.prepare(
    "SELECT callee_id FROM agent_agents WHERE agent_id = ? ORDER BY callee_id",
  )
    .bind(agentId)
    .all<{ callee_id: string }>();
  return { configured: true, ids: result.results.map((item) => item.callee_id) };
}

export async function writeAgentAgentSelection(env: Env, agentId: string, ids: string[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_agents WHERE agent_id = ?").bind(agentId),
    ...ids.map((calleeId) =>
      env.DB.prepare("INSERT INTO agent_agents (agent_id, callee_id, created_at) VALUES (?, ?, ?)").bind(
        agentId,
        calleeId,
        now,
      ),
    ),
    env.DB.prepare("UPDATE agents SET agents_set = 1 WHERE id = ?").bind(agentId),
  ]);
}
