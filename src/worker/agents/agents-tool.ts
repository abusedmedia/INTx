import { AGENTS_KEY } from "../../tools/agents/tool.ts";
import { deleteOwnedAgent, ensureAgentChat, startAgentTurn } from "./agent-stub";
import { fieldsFromSchema } from "../../response-model.ts";
import { createAgent, getAgentAccess, listAgentsForUser } from "./agents-db";
import { readAgentsTool } from "./agents-tool-input";
import { readAgentPrompt, resolveStoredAgentModel } from "./agent-settings";
import { agentIsRunning, readRun } from "../activities/runs-db";

export { AGENTS_KEY };

export async function runAgentsTool(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<string> {
  const call = readAgentsTool(args);
  if ("error" in call) throw new Error(call.error);
  if (call.action === "list") {
    const agents = await listAgentsForUser(env, userId);
    return JSON.stringify({
      agents: agents.map((agent) => ({ id: agent.id, name: agent.name, role: agent.role })),
    });
  }
  if (call.action === "create") {
    const [initial, prompt] = await Promise.all([resolveStoredAgentModel(env), readAgentPrompt(env)]);
    const agent = await createAgent(
      env,
      userId,
      call.name,
      call.instructions ?? prompt,
      initial.model ? initial.provider : "",
      initial.model,
    );
    try {
      await ensureAgentChat(env, userId, agent.id);
    } catch (error) {
      await deleteOwnedAgent(env, userId, agent.id).catch(() => false);
      throw error;
    }
    return JSON.stringify({ id: agent.id, name: agent.name });
  }
  if (call.action === "get") {
    const access = await getAgentAccess(env, userId, call.agentId);
    if (!access) throw new Error("Agent not found.");
    return JSON.stringify({
      id: access.agent.id,
      name: access.agent.name,
      instructions: access.agent.instructions,
      responseModel: fieldsFromSchema(access.agent.response_schema),
      role: access.role,
      running: await agentIsRunning(env, access.agent.id),
    });
  }
  if (call.action === "run") {
    const access = await getAgentAccess(env, userId, call.agentId);
    if (!access) throw new Error("Agent not found.");
    const started = await startAgentTurn(env, access.ownerId, access.agent.id, {
      trigger: "chat",
      input: call.input,
      visited: [],
      launcherUserId: userId,
    });
    if (!started.started) throw new Error(started.reason ?? "The run did not start.");
    return JSON.stringify({ id: access.agent.id, runId: started.runId, status: "running" });
  }
  const run = await readRun(env, call.runId);
  if (!run) throw new Error("Run not found.");
  const access = await getAgentAccess(env, userId, run.agentId);
  if (!access) throw new Error("Run not found.");
  return JSON.stringify({
    runId: run.id,
    agentId: run.agentId,
    status: run.status,
    input: run.input,
    output: run.output,
    error: run.error,
  });
}
