import { getToolPlugin } from "../../tools/index.ts";
import { isTemplatePlugin } from "../../tools/instance-settings.ts";
import { mcpCallTool } from "../../tools/mcp/client.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { isToolEnabled, toolMcpClosed } from "../../tools/select.ts";
import { cronMatches, scheduleMinute } from "../triggers/cron.ts";
import { webhookUrlError } from "../triggers/triggers.ts";
import { readCraftedTool } from "./crafted-db.ts";
import { readToolInstance } from "./tool-instances-db.ts";
import {
  claimScheduleMinute,
  listScheduledTools,
  readToolTriggerRow,
  rotateToolApiToken,
  toolTriggerSettings,
  writeToolTriggers,
} from "./tool-triggers-db.ts";
import {
  isToolTriggerInput,
  normalizeToolTriggerInput,
  readApiBody,
  readArgumentsObject,
  readMcpCall,
  toolTriggerError,
  type ToolCallTrigger,
  type ToolTriggerSettings,
  type ToolWebhookBody,
} from "./tool-triggers.ts";
import { rememberToolCacheHit, rememberToolRun } from "../activities/tool-runs-db.ts";
import { assertToolSpend, recordToolSpend, type SpendContext } from "../cost/spend.ts";
import { finishService, loadToolCatalog, runPlugin, setToolMcp } from "./tools.ts";
import { runMcpCall } from "./mcp-client-oauth.ts";
import { openToolCache } from "./tool-cache.ts";

export type ToolRunResult = { output: string } | { error: string; status: number };

export async function shareableTool(env: Env, key: string): Promise<string | null> {
  const plugin = getToolPlugin(key);
  if (plugin?.private || toolMcpClosed(key)) return "This tool stays inside INTx.";
  if (plugin && isTemplatePlugin(plugin)) return "Save an instance of this tool.";
  if (plugin) return null;
  const [crafted, instance] = await Promise.all([readCraftedTool(env, key), readToolInstance(env, key)]);
  if (crafted || instance) return null;
  return "That tool is not on this deployment.";
}

export async function readToolTriggerView(env: Env, key: string): Promise<ToolTriggerSettings | null> {
  if (await shareableTool(env, key)) return null;
  const [row, catalog] = await Promise.all([readToolTriggerRow(env, key), loadToolCatalog(env)]);
  const orphan = catalog.orphans.find((item) => item.key === key);
  const mcpEnabled = orphan ? orphan.mcpEnabled : catalog.mcp.get(key) === true;
  return toolTriggerSettings(row, mcpEnabled);
}

export async function saveToolTriggers(
  env: Env,
  key: string,
  raw: unknown,
): Promise<{ triggers: ToolTriggerSettings; apiToken?: string } | { error: string; triggers?: ToolTriggerSettings; apiToken?: string }> {
  const gate = await shareableTool(env, key);
  if (gate) return { error: gate };
  if (!isToolTriggerInput(raw)) return { error: "Send the tool trigger settings." };
  const input = normalizeToolTriggerInput(raw);
  const instance = await readToolInstance(env, key);
  const invalid = toolTriggerError(input, instance?.pluginKey === MCP_PLUGIN_KEY);
  if (invalid) return { error: invalid };
  const saved = await writeToolTriggers(env, key, input);
  const mcpError = await setToolMcp(env, key, input.mcpEnabled);
  const triggers = (await readToolTriggerView(env, key)) ?? saved.triggers;
  if (mcpError) {
    return { error: mcpError, triggers, ...(saved.apiToken ? { apiToken: saved.apiToken } : {}) };
  }
  return { triggers, ...(saved.apiToken ? { apiToken: saved.apiToken } : {}) };
}

export async function issueToolApiToken(
  env: Env,
  key: string,
): Promise<{ apiToken: string; apiTokenPrefix: string } | { error: string }> {
  const gate = await shareableTool(env, key);
  if (gate) return { error: gate };
  const row = await readToolTriggerRow(env, key);
  if (!row || row.api_enabled !== 1) return { error: "Turn on the API and save before creating a token." };
  return rotateToolApiToken(env, key);
}

export async function runTriggeredTool(
  env: Env,
  key: string,
  text: string,
  trigger: "api" | "schedule",
  caller = "",
): Promise<ToolRunResult> {
  const gate = await shareableTool(env, key);
  if (gate) {
    const status = gate === "That tool is not on this deployment." ? 404 : 400;
    return { error: gate, status };
  }
  const catalog = await loadToolCatalog(env);
  if (catalog.orphans.some((item) => item.key === key)) {
    return { error: "This plugin is no longer installed.", status: 400 };
  }
  if (!catalog.tools.some((plugin) => plugin.key === key) || !isToolEnabled(catalog.enabled, key)) {
    return { error: "Turn this tool on before calling it.", status: 403 };
  }
  const meta = catalog.instances.get(key);
  const mcpServer = meta?.pluginKey === MCP_PLUGIN_KEY;
  const body = readApiBody(text, mcpServer);
  if ("error" in body) return { error: body.error, status: 400 };
  const runCaller = trigger === "api" ? caller : "";
  const startedAt = new Date().toISOString();
  const pricing = await assertToolSpend(env, toolSpend(trigger, key, ""), key);

  let input: unknown = body.value;
  try {
    let output: string;
    if (mcpServer && meta) {
      const call = readMcpCall(body.value);
      if ("error" in call) return { error: call.error, status: 400 };
      input = { name: call.name, arguments: call.arguments };
      const called = await runMcpCall(env, key, meta.settings, (auth) => mcpCallTool(auth, call.name, call.arguments));
      if (typeof called !== "string") {
        await deliverToolWebhook(env, key, failed(trigger, input, called.error));
        await rememberToolRun(env, {
          toolKey: key,
          userId: "",
          caller: runCaller,
          trigger,
          status: "error",
          error: called.error,
          input,
          startedAt,
        });
        return { error: called.error, status: 400 };
      }
      output = await finishService(env, key, called);
    } else {
      const args = readArgumentsObject(body.value);
      if ("error" in args) return { error: args.error, status: 400 };
      input = args.arguments;
      const plugin = catalog.tools.find((item) => item.key === key);
      if (!plugin) {
        await deliverToolWebhook(env, key, failed(trigger, input, "This plugin is no longer installed."));
        await rememberToolRun(env, {
          toolKey: key,
          userId: "",
          caller: runCaller,
          trigger,
          status: "error",
          error: "This plugin is no longer installed.",
          input,
          startedAt,
        });
        return { error: "This plugin is no longer installed.", status: 400 };
      }
      output = await runPlugin(plugin, args.arguments, env);
    }
    await deliverToolWebhook(env, key, { trigger, input, output, status: "done", error: null });
    const toolRunId = crypto.randomUUID();
    const priced = await recordToolSpend(env, { ...toolSpend(trigger, key, ""), parentToolRunId: toolRunId }, key, pricing);
    await rememberToolRun(env, {
      id: toolRunId,
      toolKey: key,
      userId: "",
      caller: runCaller,
      trigger,
      status: "done",
      error: null,
      input,
      output,
      startedAt,
      costUsd: priced.costUsd,
      promptTokens: priced.promptTokens,
      completionTokens: priced.completionTokens,
    });
    return { output };
  } catch (error) {
    const message = (error instanceof Error ? error.message : "The tool call failed.").slice(0, 500);
    await deliverToolWebhook(env, key, failed(trigger, input, message));
    await rememberToolRun(env, {
      toolKey: key,
      userId: "",
      caller: runCaller,
      trigger,
      status: "error",
      error: message,
      input,
      startedAt,
    });
    return { error: message, status: 500 };
  }
}

export async function noteToolResult(
  env: Env,
  toolKey: string,
  trigger: ToolCallTrigger,
  input: unknown,
  run: () => Promise<string>,
  userId = "",
  spend?: SpendContext,
  callKey = "",
): Promise<string> {
  const cached = await openToolCache(env, { toolKey, callKey, userId, input });
  if (cached.hit) {
    await rememberToolCacheHit(env, {
      toolKey,
      userId,
      trigger,
      input,
      output: cached.output,
    });
    return cached.output;
  }
  const closed = toolMcpClosed(toolKey);
  const startedAt = new Date().toISOString();
  const context = spend ?? toolSpend(trigger, toolKey, userId);
  const pricing = await assertToolSpend(env, context, toolKey);
  try {
    const output = await run();
    if (!closed) {
      await deliverToolWebhook(env, toolKey, { trigger, input, output, status: "done", error: null });
    }
    const toolRunId = crypto.randomUUID();
    const priced = await recordToolSpend(env, { ...context, parentToolRunId: toolRunId }, toolKey, pricing);
    await rememberToolRun(env, {
      id: toolRunId,
      toolKey,
      userId,
      trigger,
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
    return output;
  } catch (error) {
    const message = (error instanceof Error ? error.message : "The tool call failed.").slice(0, 500);
    if (!closed) await deliverToolWebhook(env, toolKey, failed(trigger, input, message));
    await rememberToolRun(env, { toolKey, userId, trigger, status: "error", error: message, input, startedAt });
    throw error;
  }
}

function toolSpend(trigger: ToolCallTrigger, toolKey: string, userId: string): SpendContext {
  const direct = trigger === "schedule" || trigger === "api" || trigger === "mcp";
  return {
    consumerKind: direct ? "tool" : trigger === "app" ? "app" : "agent",
    consumerId: direct ? toolKey : "",
    personId: userId,
    trigger,
  };
}

export async function deliverToolWebhook(env: Env, toolKey: string, payload: ToolWebhookBody): Promise<void> {
  const row = await readToolTriggerRow(env, toolKey);
  if (!row || row.webhook_enabled !== 1 || !row.webhook_url) return;
  if (webhookUrlError(row.webhook_url)) return;
  try {
    const response = await fetch(row.webhook_url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ toolKey, ...payload }),
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
  } catch {
    // A failed callback does not change the tool result.
  }
}

export async function runDueToolSchedules(env: Env, when: Date): Promise<void> {
  const minute = scheduleMinute(when);
  const rows = await listScheduledTools(env);
  for (const row of rows) {
    if (!cronMatches(row.cron, when) || row.ranAt === minute) continue;
    const claimed = await claimScheduleMinute(env, row.key, minute);
    if (!claimed) continue;
    await runTriggeredTool(env, row.key, row.input, "schedule");
  }
}

function failed(trigger: ToolCallTrigger, input: unknown, error: string): ToolWebhookBody {
  return { trigger, input, output: "", status: "error", error };
}
