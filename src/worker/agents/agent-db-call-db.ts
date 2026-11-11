import { emptyAgentDbCall, type AgentDbCall } from "./agent-db-call.ts";

type DbCallRow = {
  enabled: number;
  input_schema: string;
  output_schema: string;
  statement: string;
  params: string;
};

export async function readAgentDbCall(env: Env, agentId: string): Promise<AgentDbCall> {
  const row = await env.DB.prepare(
    `SELECT enabled, input_schema, output_schema, statement, params
     FROM agent_db_calls WHERE agent_id = ?`,
  )
    .bind(agentId)
    .first<DbCallRow>();
  if (!row) return emptyAgentDbCall();
  const params = readParams(row.params);
  if (!params) return emptyAgentDbCall();
  return {
    enabled: row.enabled === 1,
    inputSchema: row.input_schema,
    outputSchema: row.output_schema,
    statement: row.statement,
    params,
  };
}

export async function writeAgentDbCall(env: Env, agentId: string, call: AgentDbCall): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO agent_db_calls (agent_id, enabled, input_schema, output_schema, statement, params)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(agent_id) DO UPDATE SET
       enabled = excluded.enabled,
       input_schema = excluded.input_schema,
       output_schema = excluded.output_schema,
       statement = excluded.statement,
       params = excluded.params`,
  )
    .bind(
      agentId,
      call.enabled ? 1 : 0,
      call.inputSchema,
      call.outputSchema,
      call.statement,
      JSON.stringify(call.params),
    )
    .run();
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
