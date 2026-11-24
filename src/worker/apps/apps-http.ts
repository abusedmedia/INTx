import { recordAppAccess, saveAppEvent } from "../activities/app-accesses-db";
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
import { reviseApp } from "./app-generate";
import { readAgentGrants, readChoiceKeys } from "./app-selection";
import { editMessageId } from "../chat/edit-message.ts";
import { getCodeApp } from "../../apps/index.ts";
import { userIsAdmin } from "../auth/auth";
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
import {
  interfacePageForModel,
  messagesThroughVersion,
  planMessageEdit,
  planVersionTurn,
  toVersionSummaries,
} from "./app-versions";
import { defaultInterfaceName, MAX_INTERFACE_PROMPT, normalizeInterfaceName } from "./app-source";

function failure(value: object): value is { error: string } {
  return "error" in value && typeof value.error === "string";
}

function readMessage(value: unknown): { content: string } | { error: string } {
  const content = typeof value === "string" ? value.trim() : "";
  if (content.length < 1 || content.length > MAX_INTERFACE_PROMPT) {
    return { error: `Write a message of ${MAX_INTERFACE_PROMPT} characters or fewer.` };
  }
  return { content };
}

type PublishedApp = AppRecord & Pick<InterfaceAccess, "kind" | "role">;

type AppTurnBody = {
  app: PublishedApp;
  messages: AppMessage[];
  versions: AppVersionSummary[];
};

function published(record: AppRecord, access: Pick<InterfaceAccess, "kind" | "role">): PublishedApp {
  const owner = access.kind === "record" && access.role === "owner";
  return {
    ...record,
    source: owner ? record.source : "",
    publicId: owner ? record.publicId : null,
    kind: access.kind,
    role: access.role,
  };
}

async function interfaceTurnBody(
  env: Env,
  record: AppRecord,
  access: Pick<InterfaceAccess, "kind" | "role">,
): Promise<AppTurnBody> {
  const body = published(record, access);
  if (access.kind === "code" || access.role !== "owner") {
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

const ownerAccess = { kind: "record" as const, role: "owner" as const };

function shipsWithDeployment(appId: string): boolean {
  return getCodeApp(appId) !== null;
}

function codeAppConfigure(env: Env, email: string, appId: string): { error: string; status: 403 } | null {
  if (!shipsWithDeployment(appId)) return null;
  if (!userIsAdmin(env, email)) {
    return { error: "This Google account is not an admin for this deployment.", status: 403 };
  }
  return null;
}

async function reply(
  env: Env,
  ownerId: string,
  record: AppRecord,
  content: string,
  messageId?: string,
  signal?: AbortSignal,
): Promise<AppTurnBody | { error: string }> {
  const [allMessages, versions] = await Promise.all([
    listAppMessages(env, record.id),
    listAppVersions(env, record.id),
  ]);
  const edit = messageId ? planMessageEdit(allMessages, versions, messageId) : null;
  if (edit && "error" in edit) return edit;

  const history = edit ? edit.history : messagesThroughVersion(allMessages, versions, record.headVersionId);
  const rewound = edit?.rewind ? compileRewind(edit.rewind) : null;
  if (rewound && "error" in rewound) return rewound;
  const page = rewound
    ? {
        source: rewound.source,
        compiled: rewound.compiled,
        html: "",
        css: "",
        js: "",
        inputSchema: rewound.inputSchema,
      }
    : interfacePageForModel(record);
  const revised = await reviseApp(
    env,
    ownerId,
    record.id,
    [...history.map((message) => ({ role: message.role, content: message.content })), { role: "user", content }],
    page,
    signal,
  );
  if (failure(revised)) return revised;
  if (signal?.aborted) return { error: "Stopped." };

  const plan = planVersionTurn(versions, record.headVersionId, record.source, revised.changed);
  const kept = edit ? versions.length - edit.dropVersionIds.length : versions.length;
  const priorSource = edit?.rewind?.source ?? record.source;
  const committed = await commitInterfaceTurn(env, ownerId, record, {
    userContent: content,
    assistantContent: revised.reply,
    changed: revised.changed,
    source: revised.source,
    compiled: revised.compiled,
    provider: revised.provider,
    model: revised.model,
    priorSource,
    inputSchema: revised.inputSchema,
    versions,
    dropFromMessageId: edit ? edit.dropFromMessageId : plan.dropFromMessageId,
    dropVersionIds: edit ? edit.dropVersionIds : plan.dropVersionIds,
    snapshotPriorSource: edit
      ? revised.changed && kept === 0 && priorSource.length > 0
      : plan.snapshotPriorSource,
    rewind: rewound,
  });
  if (!committed) return { error: "App not found." };
  return interfaceTurnBody(env, committed.record, ownerAccess);
}

function compileRewind(rewind: {
  source: string;
  inputSchema: string;
  headVersionId: string | null;
}): { source: string; compiled: string; inputSchema: string; headVersionId: string | null } | { error: string } {
  if (!rewind.source.trim()) {
    return { source: "", compiled: "", inputSchema: rewind.inputSchema, headVersionId: rewind.headVersionId };
  }
  const compiled = compileInterfaceSource(rewind.source);
  if ("error" in compiled) return compiled;
  return {
    source: rewind.source,
    compiled: compiled.compiled,
    inputSchema: rewind.inputSchema,
    headVersionId: rewind.headVersionId,
  };
}

export function mountAppRoutes(app: Hono<AppEnv>): void {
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
    const locked = codeAppConfigure(c.env, c.get("user").email, c.req.param("appId"));
    if (locked) return c.json({ error: locked.error }, locked.status);
    const tools = await interfaceToolChoices(c.env, c.get("user").id, c.req.param("appId"));
    if (!tools) return c.json({ error: "App not found." }, 404);
    return c.json({ tools });
  });

  app.put("/api/apps/:appId/tools", async (c) => {
    const locked = codeAppConfigure(c.env, c.get("user").email, c.req.param("appId"));
    if (locked) return c.json({ error: locked.error }, locked.status);
    if (!shipsWithDeployment(c.req.param("appId"))) {
      const current = await readApp(c.env, c.get("user").id, c.req.param("appId"));
      if (!current) return c.json({ error: "App not found." }, 404);
      const editing = appEditingLockedError(current);
      if (editing) return c.json({ error: editing.error }, 403);
    }
    const body = await c.req.json<{ keys?: unknown }>();
    const keys = readChoiceKeys(body.keys);
    if (!keys) return c.json({ error: "Choose tools from the enabled list." }, 400);
    const tools = await saveInterfaceToolChoices(c.env, c.get("user").id, c.req.param("appId"), keys);
    if (!tools) return c.json({ error: "App not found." }, 404);
    return c.json({ tools });
  });

  app.get("/api/apps/:appId/agents", async (c) => {
    const locked = codeAppConfigure(c.env, c.get("user").email, c.req.param("appId"));
    if (locked) return c.json({ error: locked.error }, locked.status);
    const agents = await interfaceAgentChoices(c.env, c.get("user").id, c.req.param("appId"));
    if (!agents) return c.json({ error: "App not found." }, 404);
    return c.json({ agents });
  });

  app.put("/api/apps/:appId/agents", async (c) => {
    const locked = codeAppConfigure(c.env, c.get("user").email, c.req.param("appId"));
    if (locked) return c.json({ error: locked.error }, locked.status);
    if (!shipsWithDeployment(c.req.param("appId"))) {
      const current = await readApp(c.env, c.get("user").id, c.req.param("appId"));
      if (!current) return c.json({ error: "App not found." }, 404);
      const editing = appEditingLockedError(current);
      if (editing) return c.json({ error: editing.error }, 403);
    }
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
    if (shipsWithDeployment(c.req.param("appId"))) {
      return c.json({ error: "This app ships with the deployment." }, 400);
    }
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

  app.post("/api/apps/:appId/messages", async (c) => {
    if (shipsWithDeployment(c.req.param("appId"))) {
      return c.json({ error: "This app ships with the deployment." }, 400);
    }
    const user = c.get("user");
    const current = await readApp(c.env, user.id, c.req.param("appId"));
    if (!current) return c.json({ error: "App not found." }, 404);
    const editing = appEditingLockedError(current);
    if (editing) return c.json({ error: editing.error }, 403);
    const body = await c.req.json<{ content?: string; messageId?: unknown }>();
    const message = readMessage(body.content);
    if (failure(message)) return c.json({ error: message.error }, 400);
    const edit = editMessageId(body.messageId);
    if (edit && typeof edit !== "string") return c.json({ error: edit.error }, 400);
    const turned = await reply(c.env, user.id, current, message.content, edit ?? undefined, c.req.raw.signal);
    if (failure(turned)) return c.json({ error: turned.error }, 400);
    return c.json(turned);
  });

  app.post("/api/apps/:appId/versions/:versionId/restore", async (c) => {
    if (shipsWithDeployment(c.req.param("appId"))) {
      return c.json({ error: "This app ships with the deployment." }, 400);
    }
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
    if (shipsWithDeployment(c.req.param("appId"))) {
      return c.json({ error: "This app ships with the deployment." }, 400);
    }
    const user = c.get("user");
    const appId = c.req.param("appId");
    const body = await c.req.json<{
      name?: string;
      source?: unknown;
      public?: unknown;
      editingLocked?: unknown;
      folder?: unknown;
      starred?: unknown;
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
    const hasPlacement = body.folder !== undefined || body.starred !== undefined;
    if (!hasSource && !hasName && !hasPublic && !hasEditingLocked && !hasPlacement) {
      return c.json(
        { error: "Name the app, send the source, set public, editing locked, a folder, or preferred." },
        400,
      );
    }
    if (hasEditingLocked && !hasSource && !hasName && !hasPublic && !hasPlacement) {
      const saved = await setAppEditingLocked(c.env, user.id, appId, body.editingLocked === true);
      if (!saved) return c.json({ error: "App not found." }, 404);
      return c.json({ app: { ...saved, ...ownerAccess } });
    }
    if (hasPlacement && !hasSource && !hasName && !hasPublic && !hasEditingLocked) {
      const saved = await updateAppPlacement(c.env, user.id, appId, {
        ...(body.folder !== undefined ? { folder: body.folder } : {}),
        ...(body.starred !== undefined ? { starred: body.starred } : {}),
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
    if (shipsWithDeployment(c.req.param("appId"))) {
      return c.json({ error: "This app ships with the deployment." }, 400);
    }
    const deleted = await deleteApp(c.env, c.get("user").id, c.req.param("appId"));
    if (!deleted) return c.json({ error: "App not found." }, 404);
    return c.json({ ok: true });
  });
}
