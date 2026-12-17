import type { Context } from "hono";
import type { Hono } from "hono";
import {
  allocateProviderId,
  isCustomProviderId,
  MAX_CUSTOM_PROVIDERS,
  normalizeProviderBaseUrl,
  normalizeProviderName,
  normalizeProviderSecretName,
} from "../../llm-custom-provider.ts";
import { isLlmProviderId } from "../../llm-providers.ts";
import type { AppEnv } from "../auth/auth.ts";
import {
  deleteCustomProvider,
  insertCustomProvider,
  listCustomProviders,
  readCustomProvider,
  updateCustomProvider,
} from "./custom-provider-db.ts";
import { readLlmPublic } from "./llm-config.ts";
import { exportProvider } from "./provider-export.ts";

export function mountModelProviderRoutes(app: Hono<AppEnv>): void {
  app.post("/api/models/providers", async (c) => {
    const fields = await readProviderFields(c);
    if ("error" in fields) return c.json({ error: fields.error }, 400);
    const rows = await listCustomProviders(c.env);
    if (rows.length >= MAX_CUSTOM_PROVIDERS) {
      return c.json({ error: `Add at most ${MAX_CUSTOM_PROVIDERS} providers.` }, 400);
    }
    if (rows.some((row) => row.name.toLowerCase() === fields.name.toLowerCase())) {
      return c.json({ error: "That provider name is already in use." }, 400);
    }
    const id = allocateProviderId(fields.name, rows.map((row) => row.id));
    if (!id) return c.json({ error: "Choose a different provider name." }, 400);
    await insertCustomProvider(c.env, { id, ...fields });
    return c.json({ id, llm: await readLlmPublic(c.env) }, 201);
  });

  app.patch("/api/models/providers/:id", async (c) => {
    const id = c.req.param("id");
    if (!isCustomProviderId(id)) return c.json({ error: "That provider is not on this deployment." }, 404);
    const current = await readCustomProvider(c.env, id);
    if (!current) return c.json({ error: "That provider is not on this deployment." }, 404);
    const fields = await readProviderFields(c);
    if ("error" in fields) return c.json({ error: fields.error }, 400);
    const rows = await listCustomProviders(c.env);
    if (rows.some((row) => row.id !== id && row.name.toLowerCase() === fields.name.toLowerCase())) {
      return c.json({ error: "That provider name is already in use." }, 400);
    }
    await updateCustomProvider(c.env, id, fields);
    return c.json({ llm: await readLlmPublic(c.env) });
  });

  app.delete("/api/models/providers/:id", async (c) => {
    const id = c.req.param("id");
    if (!isCustomProviderId(id)) return c.json({ error: "That provider is not on this deployment." }, 404);
    const current = await readCustomProvider(c.env, id);
    if (!current) return c.json({ error: "That provider is not on this deployment." }, 404);
    await deleteCustomProvider(c.env, id);
    return c.json({ llm: await readLlmPublic(c.env) });
  });

  app.get("/api/models/providers/:id/export", async (c) => {
    const id = c.req.param("id");
    if (!isLlmProviderId(id) && !isCustomProviderId(id)) {
      return c.json({ error: "That provider is not on this deployment." }, 404);
    }
    const doc = await exportProvider(c.env, id);
    if ("error" in doc) return c.json({ error: doc.error }, 404);
    const item = doc.items.find((entry) => entry.kind === "provider");
    const name = item && item.kind === "provider" ? item.payload.name : "export";
    const filename = `${downloadName(name)}-bundle.intx.json`;
    return c.body(JSON.stringify(doc, null, 2), 200, {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
    });
  });
}

async function readProviderFields(
  c: Context<AppEnv>,
): Promise<{ name: string; baseUrl: string; secretName: string } | { error: string }> {
  const body = await c.req.json<{ name?: unknown; baseUrl?: unknown; secretName?: unknown }>().catch(() => null);
  if (!body) return { error: "Send the provider." };
  const name = normalizeProviderName(typeof body.name === "string" ? body.name : "");
  if (!name.ok) return name;
  const baseUrl = normalizeProviderBaseUrl(typeof body.baseUrl === "string" ? body.baseUrl : "");
  if (!baseUrl.ok) return baseUrl;
  const secretName = normalizeProviderSecretName(typeof body.secretName === "string" ? body.secretName : "");
  if (!secretName.ok) return secretName;
  return { name: name.name, baseUrl: baseUrl.url, secretName: secretName.secretName };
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
