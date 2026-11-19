import { bindDbPayload, shapeDbRows } from "../agents/agent-db-call";
import { readAgentDbCall } from "../agents/agent-db-call-db";
import { waitForRun } from "../agents/agent-run";
import { queryAgentStore, startAgentTurn } from "../agents/agent-stub";
import { getAgentAccess } from "../agents/agents-db";
import { readAppCall } from "./app-call-input";
import { interfaceFocus } from "./app-focus";
import { INTERFACE_STORE_KEY, runStore } from "./app-store";
import { resolveFollowKey } from "../tools/followup-run";
import { noteToolResult } from "../tools/tool-trigger-run";
import { finishService, runPlugin } from "../tools/tools";

const MAX_RESULT = 20_000;

export async function callFromApp(
  env: Env,
  userId: string,
  appId: string,
  value: unknown,
  actor?: { storeUserId: string; launcherUserId: string },
): Promise<{ result: string } | { error: string }> {
  const storeUserId = actor?.storeUserId ?? userId;
  const launcherUserId = actor?.launcherUserId ?? userId;
  const focus = await interfaceFocus(env, userId, appId);
  if (!focus) return { error: "App not found." };
  const call = readAppCall(value);
  if ("error" in call) return call;
  if (call.kind === "tool") {
    const plugin = focus.tools.find((item) => item.key === call.name);
    if (!plugin) return { error: "This app cannot call that tool." };
    try {
      if (call.name === INTERFACE_STORE_KEY) {
        const stored = await runStore(env, "app", appId, call.args, storeUserId);
        const result = await finishService(env, INTERFACE_STORE_KEY, stored);
        return { result: result.slice(0, MAX_RESULT) };
      }
      const result = await noteToolResult(env, resolveFollowKey(plugin, plugin.key), "app", call.args, () =>
        runPlugin(plugin, call.args, env, { userId: storeUserId }),
      );
      return { result: result.slice(0, MAX_RESULT) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The tool call failed.";
      return { error: message.slice(0, 2000) };
    }
  }
  if (!focus.agents.some((agent) => agent.id === call.agentId)) {
    return { error: "This app cannot call that agent." };
  }
  const access = await getAgentAccess(env, userId, call.agentId);
  if (!access) return { error: "Agent not found." };
  if (call.kind === "agent-db") {
    const contract = await readAgentDbCall(env, call.agentId);
    if (!contract.enabled) return { error: "This agent does not accept database calls." };
    const bound = bindDbPayload(contract, call.args);
    if ("error" in bound) return bound;
    const queried = await queryAgentStore(env, access.ownerId, access.agent.id, contract.statement, bound.params);
    if ("error" in queried) return queried;
    const shaped = shapeDbRows(contract.outputSchema, queried.rows);
    if ("error" in shaped) return shaped;
    const result = JSON.stringify(shaped.value);
    if (result.length > MAX_RESULT) return { error: "The result is too long." };
    return { result };
  }
  try {
    const started = await startAgentTurn(env, access.ownerId, access.agent.id, {
      trigger: "app",
      input: call.input,
      visited: [],
      launcherUserId,
    });
    if (!started.started) {
      return { error: (started.reason ?? "The agent call failed.").slice(0, 2000) };
    }
    const result = await waitForRun(env, started.runId);
    if (!result.ok) return { error: (result.error ?? "The agent call failed.").slice(0, 2000) };
    return { result: result.output.slice(0, MAX_RESULT) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The agent call failed.";
    return { error: message.slice(0, 2000) };
  }
}
