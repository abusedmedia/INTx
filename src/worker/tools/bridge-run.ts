import { BRIDGE_PLUGIN_KEY, bridgeSurface } from "../../tools/bridge/tool.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { isToolEnabled, toolPickerClosed } from "../../tools/select.ts";
import type { ToolCallContext, ToolSettingValue } from "../../tools/types.ts";

export { BRIDGE_PLUGIN_KEY };

const NEED_PERSON = "This bridge needs the signed-in person.";

export async function runBridgeTool(
  env: Env,
  values: Record<string, ToolSettingValue>,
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
    // Dynamic import keeps Node tests off worker modules that use extensionless paths.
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
    // Dynamic import avoids a cycle with tools.ts → tool-instances → bridge-run.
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
