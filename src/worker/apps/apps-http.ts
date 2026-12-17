import { recordAppAccess, saveAppEvent } from "../activities/app-accesses-db";
import { getAgentAccess } from "../agents/agents-db";
import { saveAgentInterface } from "./app-builder-api";
import { readAppAccessSource, readTrackedSource } from "../activities/activity-args";
import type { Hono } from "hono";
import type { AppEnv } from "../auth/auth";
import { callFromApp } from "./app-call";
import {
  interfaceAgentChoices,
  interfaceToolChoices,
  saveInterfaceAgentChoices,
  saveInterfaceToolChoices,
} from "./app-focus";
import { compileInterfaceSource } from "./app-compile";
import { confirmDatabaseProposal } from "./app-database";
import { readAgentGrants } from "./app-selection";
import { readToolGrantsInput } from "../tools/tool-preset-grants.ts";
import {
  commitInterfaceTurn,
  deleteApp,
  insertInterface,
  listAppMessages,
  listAppVersions,
  listApps,
  listVisibleApps,
  openInterface,
  readApp,
  readAppByAgentId,
  readAppVersion,
  renameApp,
  restoreAppVersion,
  setAppEditingLocked,
  setAppPublic,
  updateAppPlacement,
  type InterfaceAccess,
  type AppMessage,
  type AppRecord,
  type AppVersionSummary,
} from "./apps-db";
import { appEditingLockedError } from "./app-editing-locked";
import { messagesThroughVersion, planVersionTurn, toVersionSummaries } from "./app-versions";
import { defaultInterfaceName, normalizeInterfaceName } from "./app-source";

function failure(value: object): value is { error: string } {
  return "error" in value && typeof value.error === "string";
}

type PublishedApp = AppRecord & Pick<InterfaceAccess, "role">;

type AppTurnBody = {
  app: PublishedApp;
  messages: AppMessage[];
  versions: AppVersionSummary[];
};

function published(record: AppRecord, access: Pick<InterfaceAccess, "role">): PublishedApp {
  const owner = access.role === "owner";
  return {
    ...record,
    source: owner ? record.source : "",
    publicId: owner ? record.publicId : null,
    role: access.role,
  };
}

async function interfaceTurnBody(
  env: Env,
  record: AppRecord,
  access: Pick<InterfaceAccess, "role">,
): Promise<AppTurnBody> {
  const body = published(record, access);
  if (access.role !== "owner") {
    return { app: body, messages: [], versions: [] };
  }
  const [allMessages, versions] = await Promise.all([
    listAppMessages(env, record.id),
    listAppVersions(env, record.id),
  ]);
  const messages = messagesThroughVersion(allMessages, versions, record.headVersionId);
  return {
    app: body,
    messages,
    versions: toVersionSummaries(versions, allMessages, record.headVersionId),
  };
}

const ownerAccess = { role: "owner" as const };

export function mountAppRoutes(app: Hono<AppEnv>): void {
  app.get("/api/agents/:agentId/interface", async (c) => {
    const access = await getAgentAccess(c.env, c.get("user").id, c.req.param("agentId"));
    if (!access) return c.json({ error: "Agent not found." }, 404);
    const record = await readAppByAgentId(c.env, access.agent.id);
    if (!record) return c.json({ interface: null });
    const role = access.role === "owner" ? "owner" : "member";
    return c.json({ interface: await interfaceTurnBody(c.env, record, { role }) });
  });

  app.patch("/api/agents/:agentId/interface", async (c) => {
    const user = c.get("user");
    const agentId = c.req.param("agentId");
    const access = await getAgentAccess(c.env, user.id, agentId);
    if (!access || access.role !== "owner") return c.json({ error: "Agent not found." }, 404);
    const body = await c.req.json<{ name?: unknown; source?: unknown; input?: unknown }>().catch(() => null);
    const saved = await saveAgentInterface(c.env, user.id, {
      agentId,
      name: body && typeof body.name === "string" ? body.name : undefined,
      source: body && typeof body.source === "string" ? body.source : undefined,
      inputFields: body && "input" in body ? body.input : undefined,
    });
    if ("error" in saved) return c.json({ error: saved.error }, 400);
    const record = await readAppByAgentId(c.env, agentId);
    if (!record) return c.json({ error: "Agent not found." }, 404);
    return c.json({ interface: await interfaceTurnBody(c.env, record, ownerAccess) });
  });

  app.post("/api/agents/:agentId/interface/versions/:versionId/restore", async (c) => {
    const user = c.get("user");
    const agentId = c.req.param("agentId");
    const access = await getAgentAccess(c.env, user.id, agentId);
    if (!access || access.role !== "owner") return c.json({ error: "Agent not found." }, 404);
    const record = await readAppByAgentId(c.env, agentId);
    if (!record) return c.json({ error: "Agent not found." }, 404);
    const editing = appEditingLockedError(record);
    if (editing) return c.json({ error: editing.error }, 403);
    const version = await readAppVersion(c.env, record.id, c.req.param("versionId"));
    if (!version) return c.json({ error: "Version not found." }, 404);
    const compiled = compileInterfaceSource(version.source);
    if (failure(compiled)) return c.json({ error: compiled.error }, 400);
    const saved = await restoreAppVersion(c.env, user.id, record.id, version.id, compiled.compiled);
    if (!saved) return c.json({ error: "Agent not found." }, 404);
    return c.json({ interface: await interfaceTurnBody(c.env, saved, ownerAccess) });
  });

  app.get("/api/apps", async (c) => {
    const user = c.get("user");
    return c.json({ apps: await listVisibleApps(c.env, user.id) });
  });

  app.post("/api/apps", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ name?: unknown }>();
    const requested = typeof body.name === "string" ? body.name.trim() : "";
    const named = normalizeInterfaceName(
      requested || defaultInterfaceName((await listApps(c.env, user.id)).length),
    );
    if (failure(named)) return c.json({ error: named.error }, 400);
    const created = await insertInterface(c.env, user.id, {
      name: named.name,
      prompt: "",
      html: "",
      css: "",
      js: "",
      provider: "",
      model: "",
    });
    return c.json({ app: { ...created, ...ownerAccess } }, 201);
  });

  app.get("/api/apps/:appId/tools", async (c) => {
    const tools = await interfaceToolChoices(c.env, c.get("user").id, c.req.param("appId"));
    if (!tools) return c.json({ error: "App not found." }, 404);
    return c.json({ tools });
  });

  app.put("/api/apps/:appId/tools", async (c) => {
    const current = await readApp(c.env, c.get("user").id, c.req.param("appId"));
    if (!current) return c.json({ error: "App not found." }, 404);
    const editing = appEditingLockedError(current);
    if (editing) return c.json({ error: editing.error }, 403);
    const body = await c.req.json<{ tools?: unknown; keys?: unknown }>();
    const grants = readToolGrantsInput(body.tools !== undefined ? body.tools : body.keys);
    if (!grants) return c.json({ error: "Choose tools from the enabled list." }, 400);
    const tools = await saveInterfaceToolChoices(c.env, c.get("user").id, c.req.param("appId"), grants);
    if (!tools) return c.json({ error: "App not found." }, 404);
    return c.json({ tools });
  });

  app.get("/api/apps/:appId/agents", async (c) => {
    const agents = await interfaceAgentChoices(c.env, c.get("user").id, c.req.param("appId"));
    if (!agents) return c.json({ error: "App not found." }, 404);
    return c.json({ agents });
  });

  app.put("/api/apps/:appId/agents", async (c) => {
    const current = await readApp(c.env, c.get("user").id, c.req.param("appId"));
    if (!current) return c.json({ error: "App not found." }, 404);
    const editing = appEditingLockedError(current);
    if (editing) return c.json({ error: editing.error }, 403);
    const body = await c.req.json<{ agents?: unknown }>();
    const grants = readAgentGrants(body.agents);
    if (!grants) return c.json({ error: "Choose agents you can open." }, 400);
    const agents = await saveInterfaceAgentChoices(c.env, c.get("user").id, c.req.param("appId"), grants);
    if (!agents) return c.json({ error: "App not found." }, 404);
    return c.json({ agents });
  });

  app.get("/api/apps/:appId", async (c) => {
    const opened = await openInterface(c.env, c.get("user").id, c.req.param("appId"));
    if (!opened) return c.json({ error: "App not found." }, 404);
    if ("error" in opened) return c.json({ error: opened.error }, 400);
    const source = readAppAccessSource(c.req.query("source"), "apps");
    try {
      await recordAppAccess(c.env, { appId: opened.record.id, userId: c.get("user").id, source });
    } catch {
      // An access row does not block the page.
    }
    return c.json(await interfaceTurnBody(c.env, opened.record, opened));
  });

  app.post("/api/apps/:appId/activity", async (c) => {
    const opened = await openInterface(c.env, c.get("user").id, c.req.param("appId"));
    if (!opened) return c.json({ error: "App not found." }, 404);
    if ("error" in opened) return c.json({ error: opened.error }, 400);
    const body = await c.req.json().catch(() => null);
    const name = body && typeof body === "object" && "name" in body ? body.name : undefined;
    const sourceValue = body && typeof body === "object" && "source" in body ? body.source : undefined;
    const saved = await saveAppEvent(c.env, {
      appId: opened.record.id,
      userId: c.get("user").id,
      source: readTrackedSource(sourceValue),
      name,
    });
    if ("error" in saved) return c.json({ error: saved.error }, 400);
    return c.json(saved);
  });

  app.post("/api/apps/:appId/database-agent", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");
    const current = await readApp(c.env, user.id, appId);
    if (!current) return c.json({ error: "App not found." }, 404);
    const editing = appEditingLockedError(current);
    if (editing) return c.json({ error: editing.error }, 403);
    const body = await c.req.json<{ messageId?: unknown }>().catch(() => null);
    const messageId = body && typeof body.messageId === "string" ? body.messageId : "";
    const created = await confirmDatabaseProposal(c.env, user.id, appId, messageId);
    if (failure(created)) return c.json({ error: created.error }, 400);
    return c.json(created);
  });

  app.post("/api/apps/:appId/versions/:versionId/restore", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");
    const versionId = c.req.param("versionId");
    const current = await readApp(c.env, user.id, appId);
    if (!current) return c.json({ error: "App not found." }, 404);
    const editing = appEditingLockedError(current);
    if (editing) return c.json({ error: editing.error }, 403);
    const version = await readAppVersion(c.env, appId, versionId);
    if (!version) return c.json({ error: "Version not found." }, 404);
    const compiled = compileInterfaceSource(version.source);
    if (failure(compiled)) return c.json({ error: compiled.error }, 400);
    const saved = await restoreAppVersion(c.env, user.id, appId, versionId, compiled.compiled);
    if (!saved) return c.json({ error: "App not found." }, 404);
    return c.json(await interfaceTurnBody(c.env, saved, ownerAccess));
  });

  app.post("/api/apps/:appId/calls", async (c) => {
    const body = await c.req.json().catch(() => null);
    const result = await callFromApp(c.env, c.get("user").id, c.req.param("appId"), body);
    if (failure(result)) {
      return c.json({ error: result.error }, result.error === "App not found." ? 404 : 400);
    }
    return c.json(result);
  });

  app.patch("/api/apps/:appId", async (c) => {
    const user = c.get("user");
    const appId = c.req.param("appId");
    const body = await c.req.json<{
      name?: string;
      source?: unknown;
      public?: unknown;
      editingLocked?: unknown;
      folder?: unknown;
      starred?: unknown;
      archived?: unknown;
    }>();
    const hasSource = "source" in body;
    const hasName = typeof body.name === "string";
    if ("public" in body && typeof body.public !== "boolean") {
      return c.json({ error: "Public is on or off." }, 400);
    }
    if ("editingLocked" in body && typeof body.editingLocked !== "boolean") {
      return c.json({ error: "Editing locked is on or off." }, 400);
    }
    const hasPublic = typeof body.public === "boolean";
    const hasEditingLocked = typeof body.editingLocked === "boolean";
    const hasPlacement = body.folder !== undefined || body.starred !== undefined || body.archived !== undefined;
    if (!hasSource && !hasName && !hasPublic && !hasEditingLocked && !hasPlacement) {
      return c.json(
        { error: "Name the app, send the source, set public, editing locked, a folder, preferred, or archived." },
        400,
      );
    }
    if (hasEditingLocked && !hasSource && !hasName && !hasPublic && !hasPlacement) {
      const saved = await setAppEditingLocked(c.env, user.id, appId, body.editingLocked === true);
      if (!saved) return c.json({ error: "App not found." }, 404);
      return c.json({ app: { ...saved, ...ownerAccess } });
    }
    if (hasPlacement && !hasSource && !hasName && !hasPublic && !hasEditingLocked) {
      if (body.archived !== undefined && typeof body.archived !== "boolean") {
        return c.json({ error: "Archived is on or off." }, 400);
      }
      const saved = await updateAppPlacement(c.env, user.id, appId, {
        ...(body.folder !== undefined ? { folder: body.folder } : {}),
        ...(body.starred !== undefined ? { starred: body.starred } : {}),
        ...(body.archived !== undefined ? { archived: body.archived } : {}),
      });
      if (!saved) return c.json({ error: "App not found." }, 404);
      if ("error" in saved) return c.json({ error: saved.error }, 400);
      return c.json({ app: { ...saved, ...ownerAccess } });
    }
    if (hasPublic && !hasSource && !hasName && !hasEditingLocked) {
      const saved = await setAppPublic(c.env, user.id, appId, body.public === true);
      if (!saved) return c.json({ error: "App not found." }, 404);
      return c.json({ app: { ...saved, ...ownerAccess } });
    }

    if (hasSource) {
      if (typeof body.source !== "string") return c.json({ error: "Send the component source." }, 400);
      const current = await readApp(c.env, user.id, appId);
      if (!current) return c.json({ error: "App not found." }, 404);
      const editing = appEditingLockedError(current);
      if (editing) return c.json({ error: editing.error }, 403);
      if (body.source === current.source) {
        return c.json(await interfaceTurnBody(c.env, current, ownerAccess));
      }
      const compiled = compileInterfaceSource(body.source);
      if (failure(compiled)) return c.json({ error: compiled.error }, 400);
      const versions = await listAppVersions(c.env, appId);
      const plan = planVersionTurn(versions, current.headVersionId, current.source, true);
      const committed = await commitInterfaceTurn(c.env, user.id, current, {
        userContent: "Edited the source.",
        assistantContent: "Saved.",
        changed: true,
        source: body.source,
        compiled: compiled.compiled,
        provider: current.provider,
        model: current.model,
        priorSource: current.source,
        inputSchema: current.inputSchema,
        versions,
        dropFromMessageId: plan.dropFromMessageId,
        dropVersionIds: plan.dropVersionIds,
        snapshotPriorSource: plan.snapshotPriorSource,
        rewind: null,
      });
      if (!committed) return c.json({ error: "App not found." }, 404);
      if (hasName) {
        const named = normalizeInterfaceName(body.name ?? "");
        if (failure(named)) return c.json({ error: named.error }, 400);
        const renamed = await renameApp(c.env, user.id, appId, named.name);
        if (!renamed) return c.json({ error: "App not found." }, 404);
        return c.json(await interfaceTurnBody(c.env, renamed, ownerAccess));
      }
      return c.json(await interfaceTurnBody(c.env, committed.record, ownerAccess));
    }

    const named = normalizeInterfaceName(typeof body.name === "string" ? body.name : "");
    if (failure(named)) return c.json({ error: named.error }, 400);
    const saved = await renameApp(c.env, user.id, appId, named.name);
    if (!saved) return c.json({ error: "App not found." }, 404);
    return c.json({ app: { ...saved, ...ownerAccess } });
  });

  app.delete("/api/apps/:appId", async (c) => {
    const deleted = await deleteApp(c.env, c.get("user").id, c.req.param("appId"));
    if (!deleted) return c.json({ error: "App not found." }, 404);
    return c.json({ ok: true });
  });
}
