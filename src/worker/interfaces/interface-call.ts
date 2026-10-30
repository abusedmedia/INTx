import { waitForRun } from "../agents/agent-run";
import { startAgentTurn } from "../agents/agent-stub";
import { getAgentAccess } from "../agents/agents-db";
import { readInterfaceCall } from "./interface-call-input";
import { interfaceFocus } from "./interface-focus";
import { AGENTS_KEY, runAgentsTool } from "../agents/agents-tool";
import { INTERFACE_STORE_KEY, runStore } from "./interface-store";
import { resolveFollowKey } from "../tools/followup-run";
import { noteToolResult } from "../tools/tool-trigger-run";
import { finishService, runPlugin } from "../tools/tools";

const MAX_RESULT = 20_000;

export async function callFromInterface(
  env: Env,
  userId: string,
  interfaceId: string,
  value: unknown,
): Promise<{ result: string } | { error: string }> {
  const focus = await interfaceFocus(env, userId, interfaceId);
  if (!focus) return { error: "App not found." };
  const call = readInterfaceCall(value);
  if ("error" in call) return call;
  if (call.kind === "tool") {
    const plugin = focus.tools.find((item) => item.key === call.name);
    if (!plugin) return { error: "This app cannot call that tool." };
    try {
      if (call.name === INTERFACE_STORE_KEY) {
        const stored = await runStore(env, "interface", interfaceId, call.args, userId);
        const result = await finishService(env, INTERFACE_STORE_KEY, stored);
        return { result: result.slice(0, MAX_RESULT) };
      }
      if (call.name === AGENTS_KEY) {
        const result = await finishService(env, AGENTS_KEY, await runAgentsTool(env, userId, call.args));
        return { result: result.slice(0, MAX_RESULT) };
      }
      const result = await noteToolResult(env, resolveFollowKey(plugin, plugin.key), "interface", call.args, () =>
        runPlugin(plugin, call.args, env),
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
  try {
    const started = await startAgentTurn(env, access.ownerId, access.agent.id, {
      trigger: "interface",
      input: call.input,
      visited: [],
      launcherUserId: userId,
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
