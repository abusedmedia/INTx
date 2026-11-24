import { fieldsFromSchema } from "../../response-model.ts";
import { getCodeApp } from "../../apps/index.ts";
import { BRIDGE_PLUGIN_KEY, bridgeNeedsActivities, bridgeSurface } from "../../tools/bridge/tool.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { isToolEnabled, toolPickerClosed } from "../../tools/select.ts";
import type { ToolCallContext, ToolSettingValue } from "../../tools/types.ts";
import { editingForUser, listGroupsForUser, sectionsForUser } from "../access/groups-db.ts";
import { readActivityListArgs } from "../activities/activity-args.ts";
import { listOwnedAgentActivity } from "../activities/agent-activity.ts";
import { readOwnedAppActivity } from "../activities/app-accesses-db.ts";
import { enabledToolKeys, readToolActivity } from "../activities/tool-runs-db.ts";
import { userIsAdmin } from "../auth/auth.ts";
import { codeAppRecord } from "../apps/code-apps.ts";
import {
  openInterface,
  readApp,
  readAppById,
  readAppFocus,
  readCodeAppFocus,
  type AppRecord,
} from "../apps/apps-db.ts";
import { loadToolCatalog } from "./tools.ts";

export { BRIDGE_PLUGIN_KEY };

const NEED_PERSON = "This bridge needs the signed-in person.";
const NEED_ACTIVITIES = "This bridge needs Activities.";

export async function runBridgeTool(
  env: Env,
  values: Record<string, ToolSettingValue>,
  args: Record<string, unknown> = {},
  context?: ToolCallContext,
): Promise<string> {
  const surface = bridgeSurface(values);
  const userId = context?.userId?.trim() ?? "";

  if (bridgeNeedsActivities(surface)) {
    if (!userId) return JSON.stringify({ error: NEED_PERSON });
    if (!(await personHasActivities(env, userId))) {
      return JSON.stringify({ error: NEED_ACTIVITIES });
    }
  }

  if (surface === "Current User") {
    if (!userId) return JSON.stringify({ error: NEED_PERSON });
    const user = await env.DB.prepare(
      `SELECT id, email, name, created_at, last_login_at, last_access_at FROM users WHERE id = ?`,
    )
      .bind(userId)
      .first<{
        id: string;
        email: string;
        name: string;
        created_at: string;
        last_login_at: string;
        last_access_at: string;
      }>();
    if (!user) return JSON.stringify({ error: NEED_PERSON });
    const admin = userIsAdmin(env, user.email);
    const [groups, sections, editing] = await Promise.all([
      listGroupsForUser(env, userId),
      sectionsForUser(env, userId, admin),
      editingForUser(env, userId, admin),
    ]);
    return JSON.stringify({
      id: user.id,
      email: user.email,
      name: user.name,
      admin,
      createdAt: user.created_at || null,
      lastLoginAt: user.last_login_at || null,
      lastAccessAt: user.last_access_at || null,
      groups,
      sections,
      editing,
    });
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
    const { listBridgeApps } = await import("../apps/apps-db.ts");
    return JSON.stringify({ apps: await listBridgeApps(env, userId) });
  }

  if (surface === "Tools") {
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
    const filter = readActivityListArgs(args, "agentId");
    if ("error" in filter) return JSON.stringify(filter);
    const activity = await listOwnedAgentActivity(env, userId, filter);
    return JSON.stringify({ total: activity.total, runs: activity.runs });
  }

  if (surface === "App Activity") {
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

  if (surface === "App Source") {
    const appId = typeof args.appId === "string" ? args.appId.trim() : "";
    if (!appId) return JSON.stringify({ error: "Send the app id." });
    const inspected = await inspectAppSource(env, userId, appId);
    if ("error" in inspected) return JSON.stringify(inspected);
    return JSON.stringify(inspected);
  }

  return JSON.stringify({ error: "Choose a surface." });
}

async function personHasActivities(env: Env, userId: string): Promise<boolean> {
  const user = await env.DB.prepare("SELECT email FROM users WHERE id = ?")
    .bind(userId)
    .first<{ email: string }>();
  if (!user) return false;
  const sections = await sectionsForUser(env, userId, userIsAdmin(env, user.email));
  return sections.includes("activities");
}

async function inspectAppSource(
  env: Env,
  userId: string,
  appId: string,
): Promise<Record<string, unknown> | { error: string }> {
  const user = await env.DB.prepare("SELECT email FROM users WHERE id = ?")
    .bind(userId)
    .first<{ email: string }>();
  if (!user) return { error: NEED_PERSON };
  const admin = userIsAdmin(env, user.email);

  const code = getCodeApp(appId);
  if (code) {
    if (!admin) {
      const access = await openInterface(env, userId, appId);
      if (!access || "error" in access) return { error: "App not found." };
    }
    const record = codeAppRecord(code);
    if ("error" in record) return { error: "App not found." };
    const focus = await readCodeAppFocus(env, appId);
    return formatAppSource(env, record, focus.toolKeys, focus.agentIds, true);
  }

  const record = admin ? await readAppById(env, appId) : await readApp(env, userId, appId);
  if (!record) return { error: "App not found." };

  const focus = await readAppFocus(env, appId);
  return formatAppSource(env, record, focus?.toolKeys ?? [], focus?.agentIds ?? [], false);
}

async function formatAppSource(
  env: Env,
  record: AppRecord,
  toolKeys: string[],
  agentIds: string[],
  builtIn: boolean,
): Promise<Record<string, unknown>> {
  const catalog = toolKeys.length > 0 ? await loadToolCatalog(env) : null;
  const tools = toolKeys.map((key) => {
    const plugin = catalog?.tools.find((item) => item.key === key);
    return { id: key, name: plugin?.name ?? key };
  });
  const agents =
    agentIds.length === 0
      ? []
      : (
          await env.DB.prepare(
            `SELECT id, name FROM agents WHERE id IN (${agentIds.map(() => "?").join(",")})`,
          )
            .bind(...agentIds)
            .all<{ id: string; name: string }>()
        ).results.map((row) => ({ id: row.id, name: row.name }));
  const named = new Map(agents.map((agent) => [agent.id, agent.name]));
  const agentList = agentIds.map((id) => ({ id, name: named.get(id) ?? id }));

  return {
    id: record.id,
    name: record.name,
    builtIn,
    provider: record.provider,
    model: record.model,
    input: fieldsFromSchema(record.inputSchema).map((field) => ({
      name: field.name,
      type: field.type,
      description: field.description,
    })),
    tools,
    agents: agentList,
    source: record.source,
  };
}

function bridgeToolKind(pluginKey: string | null, crafted: boolean): string {
  if (pluginKey === "http_request") return "api";
  if (pluginKey === "postgres") return "pg";
  if (pluginKey === MCP_PLUGIN_KEY) return "mcp";
  if (pluginKey === "dropbox") return "dropbox";
  if (pluginKey === "drive") return "drive";
  if (pluginKey === "sheets") return "sheets";
  if (pluginKey === "docs") return "docs";
  if (pluginKey === "trello") return "trello";
  if (pluginKey === "hubspot") return "hubspot";
  if (pluginKey === BRIDGE_PLUGIN_KEY) return "bridge";
  if (crafted) return "code";
  return "other";
}
