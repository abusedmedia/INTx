import { type AgentFileCall, type FileOperation, FILE_OPERATIONS } from "./agent-file-call.ts";

type FileCallRow = {
  name: string;
  enabled: number;
  operation: string;
  input_schema: string;
  output_schema: string;
  literals: string;
  params: string;
};

export async function readAgentFileCalls(env: Env, agentId: string): Promise<AgentFileCall[]> {
  const result = await env.DB.prepare(
    `SELECT name, enabled, operation, input_schema, output_schema, literals, params
     FROM agent_file_calls WHERE agent_id = ? ORDER BY name`,
  )
    .bind(agentId)
    .all<FileCallRow>();
  const calls: AgentFileCall[] = [];
  for (const row of result.results) {
    if (!FILE_OPERATIONS.includes(row.operation as FileOperation)) continue;
    const literals = readMap(row.literals);
    const params = readMap(row.params);
    if (!literals || !params) continue;
    calls.push({
      name: row.name,
      enabled: row.enabled === 1,
      operation: row.operation as FileOperation,
      inputSchema: row.input_schema,
      outputSchema: row.output_schema,
      literals,
      params,
    });
  }
  return calls;
}

export async function writeAgentFileCalls(env: Env, agentId: string, calls: readonly AgentFileCall[]): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_file_calls WHERE agent_id = ?").bind(agentId),
    ...calls.map((call) =>
      env.DB.prepare(
        `INSERT INTO agent_file_calls (agent_id, name, enabled, operation, input_schema, output_schema, literals, params)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        agentId,
        call.name,
        call.enabled ? 1 : 0,
        call.operation,
        call.inputSchema,
        call.outputSchema,
        JSON.stringify(call.literals),
        JSON.stringify(call.params),
      ),
    ),
  ]);
}

function readMap(text: string): Record<string, string> | null {
  try {
    const value = JSON.parse(text) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const out: Record<string, string> = {};
    for (const [key, item] of Object.entries(value)) {
      if (typeof item !== "string") return null;
      out[key] = item;
    }
    return out;
  } catch {
    return null;
  }
}
