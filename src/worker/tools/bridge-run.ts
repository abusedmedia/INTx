import { BRIDGE_PLUGIN_KEY, bridgeSurface } from "../../tools/bridge/tool.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { isToolEnabled, toolPickerClosed } from "../../tools/select.ts";
import type { ToolCallContext, ToolSettingValue } from "../../tools/types.ts";
import { readActivityListArgs } from "../activities/activity-args.ts";
import { listOwnedAgentActivity } from "../activities/agent-activity.ts";
import { readOwnedAppActivity } from "../activities/app-accesses-db.ts";
import { enabledToolKeys, readToolActivity } from "../activities/tool-runs-db.ts";

export { BRIDGE_PLUGIN_KEY };

const NEED_PERSON = "This bridge needs the signed-in person.";

export async function runBridgeTool(
  env: Env,
  values: Record<string, ToolSettingValue>,
  args: Record<string, unknown> = {},
  context?: ToolCallContext,
): Promise<string> {
  const surface = bridgeSurface(values);
  const userId = context?.userId?.trim() ?? "";

  if (surface === "Current User") {
    if (!userId) return JSON.stringify({ error: NEED_PERSON });
    const user = await env.DB.prepare("SELECT id, email, name FROM users WHERE id = ?")
      .bind(userId)
      .first<{ id: string; email: string; name: string }>();
    if (!user) return JSON.stringify({ error: NEED_PERSON });
    return JSON.stringify({ id: user.id, email: user.email, name: user.name });
  }

  if (surface === "Agents") {
    if (!userId) return JSON.stringify({ error: NEED_PERSON });
    const { listAgentsForUser } = await import("../agents/agents-db.ts");
    const agents = await listAgentsForUser(env, userId);
    return JSON.stringify({
      agents: agents.map((agent) => ({ id: agent.id, name: agent.name })),
    });
  }

  if (surface === "Apps") {
    if (!userId) return JSON.stringify({ error: NEED_PERSON });
    const { listVisibleApps } = await import("../apps/apps-db.ts");
    const apps = await listVisibleApps(env, userId);
    return JSON.stringify({
      apps: apps.map((app) => ({ id: app.id, name: app.name })),
    });
  }

  if (surface === "Tools") {
    const { loadToolCatalog } = await import("./tools.ts");
    const catalog = await loadToolCatalog(env);
    const tools = catalog.tools
      .filter((plugin) => !toolPickerClosed(plugin.key) && isToolEnabled(catalog.enabled, plugin.key))
      .map((plugin) => {
        const meta = catalog.instances.get(plugin.key);
        const crafted = catalog.crafted.has(plugin.key);
        return {
          id: plugin.key,
          name: plugin.name,
          kind: bridgeToolKind(meta?.pluginKey ?? null, crafted),
        };
      });
    return JSON.stringify({ tools });
  }

  if (surface === "Agent Activity") {
    if (!userId) return JSON.stringify({ error: NEED_PERSON });
    const filter = readActivityListArgs(args, "agentId");
    if ("error" in filter) return JSON.stringify(filter);
    const activity = await listOwnedAgentActivity(env, userId, filter);
    return JSON.stringify({ total: activity.total, runs: activity.runs });
  }

  if (surface === "App Activity") {
    if (!userId) return JSON.stringify({ error: NEED_PERSON });
    const filter = readActivityListArgs(args, "appId");
    if ("error" in filter) return JSON.stringify(filter);
    const activity = await readOwnedAppActivity(env, userId, filter);
    return JSON.stringify(activity);
  }

  if (surface === "Tool Activity") {
    const filter = readActivityListArgs(args, "toolKey");
    if ("error" in filter) return JSON.stringify(filter);
    const keys = await enabledToolKeys(env);
    if (filter.id) {
      if (!keys.has(filter.id)) return JSON.stringify({ error: "That tool is not available." });
      const detail = await readToolActivity(env, filter.id, filter.limit, filter.since);
      return JSON.stringify(
        detail ?? {
          tool: { key: filter.id, name: filter.id },
          totals: { calls: 0, errors: 0, byTrigger: [] },
          runs: [],
        },
      );
    }
    const listed = [];
    for (const key of keys) {
      const detail = await readToolActivity(env, key, filter.limit, filter.since);
      if (!detail || detail.totals.calls === 0) continue;
      listed.push({
        key: detail.tool.key,
        name: detail.tool.name,
        calls: detail.totals.calls,
        errors: detail.totals.errors,
        runs: detail.runs,
      });
    }
    return JSON.stringify({ tools: listed });
  }

  return JSON.stringify({ error: "Choose a surface." });
}

function bridgeToolKind(pluginKey: string | null, crafted: boolean): string {
  if (pluginKey === "http_request") return "api";
  if (pluginKey === "postgres") return "pg";
  if (pluginKey === MCP_PLUGIN_KEY) return "mcp";
  if (pluginKey === "dropbox") return "dropbox";
  if (pluginKey === "drive") return "drive";
  if (pluginKey === "trello") return "trello";
  if (pluginKey === "hubspot") return "hubspot";
  if (pluginKey === BRIDGE_PLUGIN_KEY) return "bridge";
  if (crafted) return "code";
  return "other";
}
