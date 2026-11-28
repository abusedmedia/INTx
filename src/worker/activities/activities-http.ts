import type { Hono } from "hono";
import { listActivityAgents, listActivityLaunchers, listActivityOwners, readActivity } from "./activities-db";
import { appActivityScope, listAppActivity, listAppActivityOwners, readAppActivity } from "./app-accesses-db";
import { parseActivityQuery } from "./activities";
import { enabledToolKeys, listToolActivity, readToolActivity } from "./tool-runs-db";
import { activityOwnerId, listWorkflowActivity, readWorkflowActivity } from "../workflows/activity";
import { userIsAdmin, type AppEnv } from "../auth/auth";

/** Admins may filter by any owner. Everyone else is locked to their own agents. */
function activityOwnerScope(
  env: Env,
  user: { id: string; email: string },
  requestedOwnerId: string,
): { admin: boolean; ownerId: string } {
  const admin = userIsAdmin(env, user.email);
  return { admin, ownerId: admin ? requestedOwnerId : user.id };
}

export function mountActivityRoutes(app: Hono<AppEnv>): void {
  app.get("/api/activities/apps", async (c) => {
    const user = c.get("user");
    const query = parseActivityQuery(c.req.query("owner"), undefined);
    const { admin, ownerId } = activityOwnerScope(c.env, user, query.ownerId);
    const scope = appActivityScope(admin, admin ? ownerId : "", user.id);
    const [owners, apps] = await Promise.all([
      admin ? listAppActivityOwners(c.env) : Promise.resolve([]),
      listAppActivity(c.env, scope),
    ]);
    return c.json({ owners, apps });
  });

  app.get("/api/activities/apps/:appId", async (c) => {
    const user = c.get("user");
    const query = parseActivityQuery(c.req.query("owner"), undefined);
    const { admin, ownerId } = activityOwnerScope(c.env, user, query.ownerId);
    const scope = appActivityScope(admin, admin ? ownerId : "", user.id);
    const detail = await readAppActivity(c.env, c.req.param("appId"), scope);
    if (!detail) return c.json({ error: "App not found." }, 404);
    return c.json(detail);
  });

  app.get("/api/activities/tools", async (c) => {
    return c.json({ tools: await listToolActivity(c.env) });
  });

  app.get("/api/activities/tools/:toolKey", async (c) => {
    const toolKey = c.req.param("toolKey");
    if (!(await enabledToolKeys(c.env)).has(toolKey)) return c.json({ error: "Tool not found." }, 404);
    const detail = await readToolActivity(c.env, toolKey);
    if (!detail) return c.json({ error: "Tool not found." }, 404);
    return c.json(detail);
  });

  app.get("/api/activities/workflows", async (c) => {
    const user = c.get("user");
    const { admin, ownerId } = activityOwnerId(c.env, user, c.req.query("owner") ?? "all");
    return c.json(await listWorkflowActivity(c.env, ownerId, admin));
  });

  app.get("/api/activities/workflows/:workflowId", async (c) => {
    const user = c.get("user");
    const { ownerId } = activityOwnerId(c.env, user, c.req.query("owner") ?? "all");
    const detail = await readWorkflowActivity(c.env, c.req.param("workflowId"), ownerId);
    if (!detail) return c.json({ error: "Workflow not found." }, 404);
    return c.json(detail);
  });

  app.get("/api/activities", async (c) => {
    const user = c.get("user");
    const query = parseActivityQuery(c.req.query("owner"), c.req.query("launcher"));
    const { admin, ownerId } = activityOwnerScope(c.env, user, query.ownerId);
    const [owners, launchers, agents] = await Promise.all([
      admin ? listActivityOwners(c.env) : Promise.resolve([]),
      listActivityLaunchers(c.env, admin ? "" : user.id),
      listActivityAgents(c.env, ownerId, query.launcher),
    ]);
    return c.json({ owners, launchers, agents });
  });

  app.get("/api/activities/:agentId", async (c) => {
    const user = c.get("user");
    const query = parseActivityQuery(c.req.query("owner"), c.req.query("launcher"));
    const { ownerId } = activityOwnerScope(c.env, user, query.ownerId);
    const detail = await readActivity(c.env, c.req.param("agentId"), ownerId, query.launcher);
    if (!detail) return c.json({ error: "Agent not found." }, 404);
    return c.json(detail);
  });
}
