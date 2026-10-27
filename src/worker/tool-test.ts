import { AGENTS_KEY, runAgentsTool } from "./agents-tool.ts";
import { readTestArgs } from "./tool-test-input.ts";
import { loadToolCatalog, runPlugin } from "./tools.ts";

const MAX_TEST_OUTPUT = 100_000;

export { readTestArgs };

export async function testTool(
  env: Env,
  userId: string,
  key: string,
  args: Record<string, unknown>,
): Promise<{ output: string } | { error: string }> {
  const catalog = await loadToolCatalog(env);
  const plugin = catalog.tools.find((item) => item.key === key);
  if (!plugin) {
    if (catalog.orphans.some((row) => row.key === key)) return { error: "This plugin is no longer installed." };
    return { error: "That tool is not on this deployment." };
  }
  try {
    const output = plugin.key === AGENTS_KEY ? await runAgentsTool(env, userId, args) : await runPlugin(plugin, args, env);
    if (output.length > MAX_TEST_OUTPUT) return { output: JSON.stringify({ error: "The result is too long." }) };
    return { output };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The tool call failed.";
    return { output: JSON.stringify({ error: message.slice(0, 500) }) };
  }
}
