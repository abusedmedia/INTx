import { type AgentDbCall } from "./agent-db-call.ts";

type DbCallRow = {
  name: string;
  enabled: number;
  input_schema: string;
  output_schema: string;
  statement: string;
  params: string;
};

export async function readAgentDbCalls(env: Env, agentId: string): Promise<AgentDbCall[]> {
  const result = await env.DB.prepare(
    `SELECT name, enabled, input_schema, output_schema, statement, params
     FROM agent_db_calls WHERE agent_id = ? ORDER BY name`,
  )
    .bind(agentId)
    .all<DbCallRow>();
  const calls: AgentDbCall[] = [];
  for (const row of result.results) {
    const params = readParams(row.params);
    if (!params) continue;
    calls.push({
      name: row.name,
      enabled: row.enabled === 1,
      inputSchema: row.input_schema,
      outputSchema: row.output_schema,
      statement: row.statement,
      params,
    });
  }
  return calls;
}

export async function writeAgentDbCalls(env: Env, agentId: string, calls: readonly AgentDbCall[]): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_db_calls WHERE agent_id = ?").bind(agentId),
    ...calls.map((call) =>
      env.DB.prepare(
        `INSERT INTO agent_db_calls (agent_id, name, enabled, input_schema, output_schema, statement, params)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        agentId,
        call.name,
        call.enabled ? 1 : 0,
        call.inputSchema,
        call.outputSchema,
        call.statement,
        JSON.stringify(call.params),
      ),
    ),
  ]);
}

function readParams(text: string): string[] | null {
  try {
    const value = JSON.parse(text) as unknown;
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return null;
    return value;
  } catch {
    return null;
  }
}
