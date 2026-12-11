import type { Hono } from "hono";
import type { AppEnv } from "../auth/auth.ts";
import { userIsAdmin } from "../auth/auth.ts";
import { applyPromotion } from "./apply.ts";
import { MAX_PROMOTE_CHARS, parsePromoteDocument } from "./format.ts";
import { snapshotPromotion } from "./snapshot.ts";

export function mountPromoteRoutes(app: Hono<AppEnv>): void {
  app.get("/api/admin/promote", async (c) => {
    if (!userIsAdmin(c.env, c.get("user").email)) return c.json({ error: "This section is not open to you." }, 403);
    const doc = await snapshotPromotion(c.env);
    if ("error" in doc) return c.json({ error: doc.error }, 400);
    return c.body(JSON.stringify(doc, null, 2), 200, {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="intx-promote.json"',
    });
  });

  app.post("/api/admin/promote", async (c) => {
    if (!userIsAdmin(c.env, c.get("user").email)) return c.json({ error: "This section is not open to you." }, 403);
    const text = await c.req.text();
    if (text.length > MAX_PROMOTE_CHARS) return c.json({ error: "That promotion file is too large." }, 400);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return c.json({ error: "Send an INTx promotion file." }, 400);
    }
    const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    const wrapped = Boolean(body && "snapshot" in body);
    const dryRun = Boolean(wrapped && body?.dryRun === true);
    const doc = parsePromoteDocument(wrapped ? body?.snapshot : parsed);
    if ("error" in doc) return c.json({ error: doc.error }, 400);
    const result = await applyPromotion(c.env, doc, { dryRun });
    return c.json(result, dryRun ? 200 : 201);
  });
}
