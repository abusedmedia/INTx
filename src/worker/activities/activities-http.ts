import type { Hono } from "hono";
import { listActivityAgents, listActivityLaunchers, listActivityOwners, readActivity } from "./activities-db";
import { parseActivityQuery } from "./activities";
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
