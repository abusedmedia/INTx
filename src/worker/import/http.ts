import type { Context } from "hono";
import type { Hono } from "hono";
import type { AppEnv } from "../auth/auth.ts";
import { exportOwnedBundle } from "./export-bundle.ts";
import { exportToolBundle } from "./export-tool-source.ts";
import { parseModelCatalogDocument } from "../../llm-model-catalog.ts";
import { importModelCatalog } from "../llm/model-catalog-import.ts";
import { MAX_EXPORT_CHARS, parseExportDocument, type ItemKind } from "./format.ts";
import { importBundle } from "./import-bundle.ts";

export function mountImportRoutes(app: Hono<AppEnv>): void {
  app.get("/api/agents/:agentId/export", (c) => sendExport(c, "agent", c.req.param("agentId")));
  app.get("/api/apps/:appId/export", (c) => sendExport(c, "app", c.req.param("appId")));
  app.get("/api/workflows/:id/export", (c) => sendExport(c, "workflow", c.req.param("id")));
  app.get("/api/admin/tools/:key/export", (c) => sendToolExport(c, c.req.param("key")));

  app.post("/api/import", async (c) => {
    const user = c.get("user");
    const text = await c.req.text();
    if (text.length > MAX_EXPORT_CHARS) return c.json({ error: "That export file is too large." }, 400);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return c.json({ error: "Send an INTx export file." }, 400);
    }
    const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    const bundle = body && "bundle" in body ? body.bundle : parsed;
    const dryRun = Boolean(body && body.dryRun === true && "bundle" in body);
    const catalogDoc = parseModelCatalogDocument(bundle);
    if (!("error" in catalogDoc)) {
      const result = await importModelCatalog(c.env, user, catalogDoc.models, { dryRun });
      if ("error" in result) return c.json({ error: result.error }, 400);
      return c.json(result, dryRun ? 200 : 201);
    }
    const doc = parseExportDocument(bundle);
    if ("error" in doc) return c.json({ error: doc.error }, 400);
    const result = await importBundle(c.env, user, doc, { dryRun });
    if ("error" in result) return c.json({ error: result.error }, 400);
    return c.json(result, dryRun ? 200 : 201);
  });
}

async function sendToolExport(c: Context<AppEnv>, key: string) {
  const doc = await exportToolBundle(c.env, key);
  if ("error" in doc) return c.json({ error: doc.error }, 404);
  const item = doc.items.find((entry) => entry.kind === "tool" && entry.ref === doc.primary.ref);
  const name = item && item.kind === "tool" ? item.payload.name : "export";
  const filename = `${downloadName(name)}-bundle.intx.json`;
  return c.body(JSON.stringify(doc, null, 2), 200, {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": `attachment; filename="${filename}"`,
  });
}

async function sendExport(c: Context<AppEnv>, kind: ItemKind, id: string) {
  const user = c.get("user");
  const bundle = c.req.query("bundle") !== "false";
  const doc = await exportOwnedBundle(c.env, user.id, { kind, id }, bundle);
  if ("error" in doc) return c.json({ error: doc.error }, 404);
  const item = doc.items.find((entry) => entry.ref === doc.primary.ref);
  const name = item ? item.payload.name : "export";
  const filename = `${downloadName(name)}-bundle.intx.json`;
  return c.body(JSON.stringify(doc, null, 2), 200, {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": `attachment; filename="${filename}"`,
  });
}

function downloadName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "export";
}
