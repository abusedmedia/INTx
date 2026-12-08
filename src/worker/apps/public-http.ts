import type { Hono } from "hono";
import { recordAppAccess, saveAppEvent } from "../activities/app-accesses-db";
import { getSessionUser, type AppEnv } from "../auth/auth";
import { callFromApp } from "./app-call";
import { readPublicApp } from "./apps-db";

function failure(value: object): value is { error: string } {
  return "error" in value && typeof value.error === "string";
}

export function mountPublicAppRoutes(app: Hono<AppEnv>): void {
  app.get("/api/pub/:publicId", async (c) => {
    const opened = await readPublicApp(c.env, c.req.param("publicId"));
    if (!opened) return c.json({ error: "This page is not available." }, 404);
    const user = await getSessionUser(c);
    try {
      await recordAppAccess(c.env, { appId: opened.appId, userId: user?.id ?? "", source: "public" });
    } catch {
      // An access row does not block the page.
    }
    return c.json({ app: opened.page });
  });

  app.post("/api/pub/:publicId/calls", async (c) => {
    const opened = await readPublicApp(c.env, c.req.param("publicId"));
    if (!opened) return c.json({ error: "This page is not available." }, 404);
    const body = await c.req.json().catch(() => null);
    const result = await callFromApp(c.env, opened.ownerId, opened.appId, body, {
      storeUserId: "",
      launcherUserId: opened.ownerId,
      database: false,
    });
    if (failure(result)) {
      if (result.error === "App not found.") return c.json({ error: "This page is not available." }, 404);
      return c.json({ error: result.error }, 400);
    }
    return c.json(result);
  });

  app.post("/api/pub/:publicId/activity", async (c) => {
    const opened = await readPublicApp(c.env, c.req.param("publicId"));
    if (!opened) return c.json({ error: "This page is not available." }, 404);
    const user = await getSessionUser(c);
    const body = await c.req.json().catch(() => null);
    const name = body && typeof body === "object" && "name" in body ? body.name : undefined;
    const saved = await saveAppEvent(c.env, {
      appId: opened.appId,
      userId: user?.id ?? "",
      source: "public",
      name,
    });
    if ("error" in saved) return c.json({ error: saved.error }, 400);
    return c.json(saved);
  });
}
