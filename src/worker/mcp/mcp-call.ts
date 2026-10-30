import { AGENTS_KEY, runAgentsTool } from "../agents/agents-tool";
import { getAgentAccess } from "../agents/agents-db";
import { startAgentTurn } from "../agents/agent-stub";
import { waitForRun } from "../agents/agent-run";
import { inputFromToolArguments } from "../triggers/triggers";
import { resolveFollowKey } from "../tools/followup-run";
import { noteToolResult } from "../tools/tool-trigger-run";
import { finishService, listMcpTools, runPlugin } from "../tools/tools";
import type { McpAgentRow, McpCall } from "./mcp-catalog.ts";

const MAX_RESULT = 20_000;

export async function listMcpAgents(env: Env, userId: string): Promise<McpAgentRow[]> {
  const result = await env.DB.prepare(
    `SELECT a.id, a.name, a.instructions, a.response_schema,
            COALESCE(t.function_enabled, 0) AS function_enabled,
            COALESCE(t.function_name, '') AS function_name,
            COALESCE(t.function_description, '') AS function_description,
            COALESCE(t.function_parameters, '') AS function_parameters
     FROM agents a
     LEFT JOIN agent_triggers t ON t.agent_id = a.id
     WHERE COALESCE(t.mcp_enabled, 0) = 1
       AND (
         a.owner_id = ?
         OR a.id IN (
           SELECT ga.agent_id
           FROM group_agents ga
           JOIN group_members gm ON gm.group_id = ga.group_id
           WHERE gm.user_id = ?
         )
       )
     ORDER BY a.created_at`,
  )
    .bind(userId, userId)
    .all<McpAgentRow>();
  return result.results;
}

export async function callMcpTool(
  env: Env,
  userId: string,
  call: McpCall,
  args: Record<string, unknown>,
): Promise<string> {
  if (call.kind === "tool") {
    const tool = (await listMcpTools(env)).find((item) => item.key === call.key);
    if (!tool) throw new Error("That tool is not available.");
    const result = await noteToolResult(env, resolveFollowKey(tool, tool.key), "mcp", args, async () => {
      const service = call.key === AGENTS_KEY ? await runAgentsTool(env, userId, args) : await runPlugin(tool, args, env);
      return call.key === AGENTS_KEY ? finishService(env, AGENTS_KEY, service) : service;
    });
    return result.slice(0, MAX_RESULT);
  }
  const access = await getAgentAccess(env, userId, call.agentId);
  if (!access) throw new Error("Agent not found.");
  const exposed = await env.DB.prepare("SELECT agent_id FROM agent_triggers WHERE agent_id = ? AND mcp_enabled = 1")
    .bind(call.agentId)
    .first<{ agent_id: string }>();
  if (!exposed) throw new Error("That agent is not available.");
  const started = await startAgentTurn(env, access.ownerId, access.agent.id, {
    trigger: "mcp",
    input: inputFromToolArguments(args),
    visited: [],
    launcherUserId: userId,
  });
  if (!started.started) throw new Error(started.reason ?? "The run did not start.");
  const result = await waitForRun(env, started.runId);
  if (!result.ok) throw new Error(result.error ?? "The agent call failed.");
  return (result.output || "The agent returned an empty reply.").slice(0, MAX_RESULT);
}
