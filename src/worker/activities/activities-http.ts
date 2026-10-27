import type { Hono } from "hono";
import { listActivityAgents, listActivityLaunchers, listActivityOwners, readActivity } from "./activities-db";
import { parseActivityQuery } from "./activities";
import type { AppEnv } from "../auth/auth";

export function mountActivityRoutes(app: Hono<AppEnv>): void {
  app.get("/api/activities", async (c) => {
    const query = parseActivityQuery(c.req.query("owner"), c.req.query("launcher"));
    const [owners, launchers, agents] = await Promise.all([
      listActivityOwners(c.env),
      listActivityLaunchers(c.env),
      listActivityAgents(c.env, query.ownerId, query.launcher),
    ]);
    return c.json({ owners, launchers, agents });
  });

  app.get("/api/activities/:agentId", async (c) => {
    const query = parseActivityQuery(c.req.query("owner"), c.req.query("launcher"));
    const detail = await readActivity(c.env, c.req.param("agentId"), query.ownerId, query.launcher);
    if (!detail) return c.json({ error: "Agent not found." }, 404);
    return c.json(detail);
  });
}
