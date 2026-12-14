import { selectAgentDbCall } from "../agents/agent-db-call";
import { readAgentDbCalls } from "../agents/agent-db-call-db";
import { runAgentDbContract } from "../agents/agent-db-run";
import { selectAgentFileCall } from "../agents/agent-file-call";
import { readAgentFileCalls } from "../agents/agent-file-call-db";
import { runAgentFileContract } from "../agents/agent-file-run";
import { waitForRun } from "../agents/agent-run";
import { startAgentTurn } from "../agents/agent-stub";
import { getAgentById } from "../agents/agents-db";
import { appMayRunWorkflow } from "../workflows/grants";
import { startWorkflowJob } from "../workflows/execute";
import { workflowJobJson } from "../workflows/http";
import { interfaceFocus } from "./app-focus";
import { readAppCall, refuseAppFileCall } from "./app-call-input";
import { preparePluginCall } from "../tools/tool-preset.ts";
import { noteToolResult } from "../tools/tool-trigger-run";
import { runPlugin } from "../tools/tools";

export async function callFromApp(
  env: Env,
  userId: string,
  appId: string,
  value: unknown,
  actor?: { storeUserId: string; launcherUserId: string; database?: boolean },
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
    const prepared = preparePluginCall(plugin, call.args);
    if ("error" in prepared) return { error: prepared.error };
    try {
      const result = await noteToolResult(
        env,
        prepared.instanceKey,
        "app",
        prepared.args,
        () => runPlugin(prepared.plugin, prepared.args, env, { userId: storeUserId }),
        storeUserId,
        {
          consumerKind: "app",
          consumerId: appId,
          personId: launcherUserId || userId,
          trigger: "app",
        },
        prepared.plugin.key,
      );
      return { result };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The tool call failed.";
      return { error: message.slice(0, 2000) };
    }
  }
  if (call.kind === "workflow") {
    const allowed = await appMayRunWorkflow(env, appId, call.workflowId);
    if (!allowed) return { error: "This app cannot call that workflow." };
    const started = await startWorkflowJob(env, call.workflowId, {
      trigger: "app",
      input: call.args,
      userId: launcherUserId || userId,
    });
    if ("error" in started) return { error: started.error };
    return { result: await workflowJobJson(env, started.jobId) };
  }
  if (call.kind === "agent-db") {
    if (actor?.database === false) return { error: "This page cannot call a database." };
    if (!focus.databaseAgentIds.includes(call.agentId)) {
      return { error: "This app cannot call that agent." };
    }
    const granted = focus.databaseCalls.get(call.agentId) ?? [];
    if (call.name) {
      if (!granted.includes(call.name)) return { error: "This app cannot call that database call." };
    } else if (granted.length !== 1) {
      return { error: granted.length === 0 ? "This app cannot call that database call." : "Name the database call." };
    }
    const owner = await getAgentById(env, call.agentId);
    if (!owner) return { error: "Agent not found." };
    const contract = selectAgentDbCall(await readAgentDbCalls(env, call.agentId), call.name || granted[0]!);
    if ("error" in contract) return contract;
    if (!granted.includes(contract.name)) return { error: "This app cannot call that database call." };
    return runAgentDbContract(env, owner.owner_id, owner.id, contract, call.args, storeUserId || owner.owner_id);
  }
  if (call.kind === "agent-files") {
    const granted = focus.fileCalls.get(call.agentId) ?? [];
    const refused = refuseAppFileCall(actor, focus.fileAgentIds, granted, call);
    if (refused) return { error: refused };
    const owner = await getAgentById(env, call.agentId);
    if (!owner) return { error: "Agent not found." };
    const contract = selectAgentFileCall(await readAgentFileCalls(env, call.agentId), call.name || granted[0]!);
    if ("error" in contract) return contract;
    if (!granted.includes(contract.name)) return { error: "This app cannot call that file call." };
    return runAgentFileContract(env, owner.owner_id, owner.id, contract, call.args, storeUserId || owner.owner_id);
  }
  // App binding is enough; the caller does not need a group agent grant or the Agents section.
  if (!focus.agents.some((agent) => agent.id === call.agentId && agent.plainLanguage)) {
    return { error: "This app cannot call that agent." };
  }
  const owner = await getAgentById(env, call.agentId);
  if (!owner) return { error: "Agent not found." };
  try {
    const started = await startAgentTurn(env, owner.owner_id, owner.id, {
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
    return { result: result.output };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The agent call failed.";
    return { error: message.slice(0, 2000) };
  }
}
