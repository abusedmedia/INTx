import type { Hono } from "hono";
import type { AppEnv } from "../auth/auth";
import { callFromApp } from "./app-call";
import { readPublicApp } from "./apps-db";

function failure(value: object): value is { error: string } {
  return "error" in value && typeof value.error === "string";
}

export function mountPublicAppRoutes(app: Hono<AppEnv>): void {
  app.get("/api/pub/:publicId", async (c) => {
    const opened = await readPublicApp(c.env, c.req.param("publicId"));
    if (!opened) return c.json({ error: "This page is not available." }, 404);
    return c.json({ app: opened.page });
  });

  app.post("/api/pub/:publicId/calls", async (c) => {
    const opened = await readPublicApp(c.env, c.req.param("publicId"));
    if (!opened) return c.json({ error: "This page is not available." }, 404);
    const body = await c.req.json().catch(() => null);
    const result = await callFromApp(c.env, opened.ownerId, opened.appId, body, {
      storeUserId: "",
      launcherUserId: "",
      database: false,
    });
    if (failure(result)) {
      if (result.error === "App not found.") return c.json({ error: "This page is not available." }, 404);
      return c.json({ error: result.error }, 400);
    }
    return c.json(result);
  });
}
