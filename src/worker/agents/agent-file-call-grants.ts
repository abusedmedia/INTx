/** Agent ids that have at least one file-call grant on this app. */
export async function listAppAgentFileGrantAgentIds(env: Env, appId: string): Promise<string[]> {
  const result = await env.DB.prepare(
    "SELECT DISTINCT agent_id FROM app_agent_file_calls WHERE app_id = ? ORDER BY agent_id",
  )
    .bind(appId)
    .all<{ agent_id: string }>();
  return result.results.map((row) => row.agent_id);
}

export async function readAppAgentFileCalls(
  env: Env,
  appId: string,
  agentIds: readonly string[],
): Promise<Map<string, string[]>> {
  const granted = new Map<string, string[]>();
  if (agentIds.length === 0) return granted;
  const placeholders = agentIds.map(() => "?").join(", ");
  const result = await env.DB.prepare(
    `SELECT agent_id, call_name FROM app_agent_file_calls
     WHERE app_id = ? AND agent_id IN (${placeholders})
     ORDER BY agent_id, call_name`,
  )
    .bind(appId, ...agentIds)
    .all<{ agent_id: string; call_name: string }>();
  for (const row of result.results) {
    const list = granted.get(row.agent_id) ?? [];
    list.push(row.call_name);
    granted.set(row.agent_id, list);
  }
  return granted;
}

export async function writeAppAgentFileCalls(
  env: Env,
  appId: string,
  grants: readonly { agentId: string; calls: readonly string[] }[],
): Promise<void> {
  const statements = [env.DB.prepare("DELETE FROM app_agent_file_calls WHERE app_id = ?").bind(appId)];
  for (const grant of grants) {
    for (const callName of grant.calls) {
      statements.push(
        env.DB.prepare(
          "INSERT INTO app_agent_file_calls (app_id, agent_id, call_name) VALUES (?, ?, ?)",
        ).bind(appId, grant.agentId, callName),
      );
    }
  }
  await env.DB.batch(statements);
}

export async function listAgentAgentFileGrantCalleeIds(env: Env, agentId: string): Promise<string[]> {
  const result = await env.DB.prepare(
    "SELECT DISTINCT callee_id FROM agent_agent_file_calls WHERE agent_id = ? ORDER BY callee_id",
  )
    .bind(agentId)
    .all<{ callee_id: string }>();
  return result.results.map((row) => row.callee_id);
}

export async function readAgentAgentFileCalls(
  env: Env,
  agentId: string,
  calleeIds: readonly string[],
): Promise<Map<string, string[]>> {
  const granted = new Map<string, string[]>();
  if (calleeIds.length === 0) return granted;
  const placeholders = calleeIds.map(() => "?").join(", ");
  const result = await env.DB.prepare(
    `SELECT callee_id, call_name FROM agent_agent_file_calls
     WHERE agent_id = ? AND callee_id IN (${placeholders})
     ORDER BY callee_id, call_name`,
  )
    .bind(agentId, ...calleeIds)
    .all<{ callee_id: string; call_name: string }>();
  for (const row of result.results) {
    const list = granted.get(row.callee_id) ?? [];
    list.push(row.call_name);
    granted.set(row.callee_id, list);
  }
  return granted;
}

export async function writeAgentAgentFileCalls(
  env: Env,
  agentId: string,
  grants: readonly { calleeId: string; calls: readonly string[] }[],
): Promise<void> {
  const statements = [env.DB.prepare("DELETE FROM agent_agent_file_calls WHERE agent_id = ?").bind(agentId)];
  for (const grant of grants) {
    for (const callName of grant.calls) {
      statements.push(
        env.DB.prepare(
          "INSERT INTO agent_agent_file_calls (agent_id, callee_id, call_name) VALUES (?, ?, ?)",
        ).bind(agentId, grant.calleeId, callName),
      );
    }
  }
  await env.DB.batch(statements);
}
