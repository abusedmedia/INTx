import { rememberToolRun } from "../activities/tool-runs-db.ts";
import { AGENTS_KEY, runAgentsTool } from "../agents/agents-tool.ts";
import { mcpCallTool } from "../../tools/mcp/client.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { remoteToolName } from "../../tools/mcp/offer.ts";
import { readTestArgs } from "./tool-test-input.ts";
import { finishService, loadToolCatalog, runPlugin } from "./tools.ts";
import { runMcpCall } from "./mcp-client-oauth.ts";

const MAX_TEST_OUTPUT = 100_000;

export { readTestArgs };

export async function testTool(
  env: Env,
  userId: string,
  key: string,
  args: Record<string, unknown>,
  name = "",
): Promise<{ output: string } | { error: string }> {
  const catalog = await loadToolCatalog(env);
  const plugin = catalog.tools.find((item) => item.key === key);
  if (!plugin) {
    if (catalog.orphans.some((row) => row.key === key)) return { error: "This plugin is no longer installed." };
    return { error: "That tool is not on this deployment." };
  }
  const meta = catalog.instances.get(key);
  const startedAt = new Date().toISOString();
  if (meta?.pluginKey === MCP_PLUGIN_KEY) {
    const remote = remoteToolName(name);
    if (!remote) return { error: "Choose a tool." };
    const input = { name: remote, arguments: args };
    try {
      const called = await runMcpCall(env, key, meta.settings, (auth) => mcpCallTool(auth, remote, args));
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
      if (output.length > MAX_TEST_OUTPUT) {
        await rememberToolRun(env, {
          toolKey: key,
          userId,
          trigger: "test",
          status: "error",
          error: "The result is too long.",
          input,
          startedAt,
        });
        return { output: JSON.stringify({ error: "The result is too long." }) };
      }
      await rememberToolRun(env, {
        toolKey: key,
        userId,
        trigger: "test",
        status: "done",
        error: null,
        input,
        output,
        startedAt,
      });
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
        ? await runAgentsTool(env, userId, args)
        : await runPlugin(plugin, args, env, { userId });
    const output = plugin.key === AGENTS_KEY ? await finishService(env, AGENTS_KEY, service) : service;
    if (output.length > MAX_TEST_OUTPUT) {
      await rememberToolRun(env, {
        toolKey: key,
        userId,
        trigger: "test",
        status: "error",
        error: "The result is too long.",
        input: args,
        startedAt,
      });
      return { output: JSON.stringify({ error: "The result is too long." }) };
    }
    await rememberToolRun(env, {
      toolKey: key,
      userId,
      trigger: "test",
      status: "done",
      error: null,
      input: args,
      output,
      startedAt,
    });
    return { output };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The tool call failed.";
    await rememberToolRun(env, {
      toolKey: key,
      userId,
      trigger: "test",
      status: "error",
      error: message.slice(0, 500),
      input: args,
      startedAt,
    });
    return { output: JSON.stringify({ error: message.slice(0, 500) }) };
  }
}
