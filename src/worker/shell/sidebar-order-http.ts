import type { Hono } from "hono";
import type { AppEnv } from "../auth/auth.ts";
import { isSidebarOrderSection, parseSidebarOrderEntries } from "../../sidebar-order.ts";
import { readSidebarOrder, writeSidebarOrder } from "./sidebar-order-db.ts";

export function mountSidebarOrderRoutes(app: Hono<AppEnv>): void {
  app.get("/api/me/sidebar-order/:section", async (c) => {
    const section = c.req.param("section");
    if (!isSidebarOrderSection(section)) return c.json({ error: "This section has no personal order." }, 400);
    return c.json({ entries: await readSidebarOrder(c.env, c.get("user").id, section) });
  });

  app.put("/api/me/sidebar-order/:section", async (c) => {
    const section = c.req.param("section");
    if (!isSidebarOrderSection(section)) return c.json({ error: "This section has no personal order." }, 400);
    const body = await c.req.json<{ entries?: unknown }>().catch(() => null);
    const entries = parseSidebarOrderEntries(body?.entries);
    if ("error" in entries) return c.json({ error: entries.error }, 400);
    await writeSidebarOrder(c.env, c.get("user").id, section, entries);
    return c.json({ entries });
  });
}
