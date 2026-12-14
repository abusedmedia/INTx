import { rememberToolCacheHit, rememberToolRun } from "../activities/tool-runs-db.ts";
import { assertToolSpend, recordToolSpend } from "../cost/spend.ts";
import { AGENTS_KEY, runAgentsTool } from "../agents/agents-tool.ts";
import { mcpCallTool } from "../../tools/mcp/client.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { remoteToolName } from "../../tools/mcp/offer.ts";
import { mergePresetPayload, presetCapable, readToolPresets } from "./tool-preset.ts";
import { readTestArgs } from "./tool-test-input.ts";
import { finishService, loadToolCatalog, runPlugin } from "./tools.ts";
import { runMcpCall } from "./mcp-client-oauth.ts";
import { openToolCache } from "./tool-cache.ts";

export { readTestArgs };

export async function testTool(
  env: Env,
  userId: string,
  key: string,
  args: Record<string, unknown>,
  name = "",
  presetName = "",
): Promise<{ output: string } | { error: string }> {
  const catalog = await loadToolCatalog(env);
  const plugin = catalog.tools.find((item) => item.key === key);
  if (!plugin) {
    if (catalog.orphans.some((row) => row.key === key)) return { error: "This plugin is no longer installed." };
    return { error: "That tool is not on this deployment." };
  }
  const meta = catalog.instances.get(key);
  let effectiveArgs = args;
  const trimmedPreset = presetName.trim().toLowerCase();
  if (trimmedPreset) {
    if (!presetCapable(meta)) return { error: "This tool does not support presets." };
    const presets = await readToolPresets(env, key);
    const preset = presets.find((item) => item.name === trimmedPreset);
    if (!preset) return { error: "Preset not found." };
    const merged = mergePresetPayload(preset, args, plugin.parameters);
    if ("error" in merged) return { error: merged.error };
    effectiveArgs = merged.args;
  }
  let cacheInput: unknown = effectiveArgs;
  if (meta?.pluginKey === MCP_PLUGIN_KEY) {
    const remoteName = remoteToolName(name);
    if (!remoteName) return { error: "Choose a tool." };
    cacheInput = { name: remoteName, arguments: args };
  }
  const cached = await openToolCache(env, { toolKey: key, userId, input: cacheInput });
  if (cached.hit) {
    await rememberToolCacheHit(env, {
      toolKey: key,
      userId,
      trigger: "test",
      input: cacheInput,
      output: cached.output,
    });
    return { output: cached.output };
  }
  const startedAt = new Date().toISOString();
  const spend = { consumerKind: "tool" as const, consumerId: key, personId: userId, trigger: "test" };
  const pricing = await assertToolSpend(env, spend, key);
  if (meta?.pluginKey === MCP_PLUGIN_KEY) {
    const remote = remoteToolName(name);
    if (!remote) return { error: "Choose a tool." };
    const input = { name: remote, arguments: args };
    try {
      const called = await runMcpCall(env, key, meta.settings, (auth) => mcpCallTool(auth, remote, args), userId);
      if (typeof called !== "string") {
        await rememberToolRun(env, {
          toolKey: key,
          userId,
          trigger: "test",
          status: "error",
          error: called.error,
          input,
          startedAt,
        });
        return called;
      }
      const output = await finishService(env, key, called);
      const toolRunId = crypto.randomUUID();
      const priced = await recordToolSpend(env, { ...spend, parentToolRunId: toolRunId }, key, pricing);
      await rememberToolRun(env, {
        id: toolRunId,
        toolKey: key,
        userId,
        trigger: "test",
        status: "done",
        error: null,
        input,
        output,
        startedAt,
        costUsd: priced.costUsd,
        promptTokens: priced.promptTokens,
        completionTokens: priced.completionTokens,
      });
      await cached.store(output);
      return { output };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The tool call failed.";
      await rememberToolRun(env, {
        toolKey: key,
        userId,
        trigger: "test",
        status: "error",
        error: message.slice(0, 500),
        input,
        startedAt,
      });
      return { output: JSON.stringify({ error: message.slice(0, 500) }) };
    }
  }
  try {
    const service =
      plugin.key === AGENTS_KEY
        ? await runAgentsTool(env, userId, effectiveArgs)
        : await runPlugin(plugin, effectiveArgs, env, { userId });
    const output = plugin.key === AGENTS_KEY ? await finishService(env, AGENTS_KEY, service) : service;
    const toolRunId = crypto.randomUUID();
    const priced = await recordToolSpend(env, { ...spend, parentToolRunId: toolRunId }, key, pricing);
    await rememberToolRun(env, {
      id: toolRunId,
      toolKey: key,
      userId,
      trigger: "test",
      status: "done",
      error: null,
      input: effectiveArgs,
      output,
      startedAt,
      costUsd: priced.costUsd,
      promptTokens: priced.promptTokens,
      completionTokens: priced.completionTokens,
    });
    await cached.store(output);
    return { output };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The tool call failed.";
    await rememberToolRun(env, {
      toolKey: key,
      userId,
      trigger: "test",
      status: "error",
      error: message.slice(0, 500),
      input: effectiveArgs,
      startedAt,
    });
    return { output: JSON.stringify({ error: message.slice(0, 500) }) };
  }
}
