import type { Hono } from "hono";
import type { AppEnv } from "../auth/auth";
import { callFromInterface } from "./interface-call";
import {
  interfaceAgentChoices,
  interfaceToolChoices,
  saveInterfaceAgentChoices,
  saveInterfaceToolChoices,
} from "./interface-focus";
import { compileInterfaceSource } from "./interface-compile";
import { reviseInterface } from "./interface-generate";
import { readChoiceKeys } from "./interface-selection";
import { getCodeApp } from "../../apps/index.ts";
import { userIsAdmin } from "../auth/auth";
import {
  commitInterfaceTurn,
  deleteInterface,
  insertInterface,
  listInterfaceMessages,
  listInterfaceVersions,
  listInterfaces,
  listVisibleInterfaces,
  openInterface,
  readInterface,
  readInterfaceVersion,
  renameInterface,
  restoreInterfaceVersion,
  type InterfaceAccess,
  type InterfaceMessage,
  type InterfaceRecord,
  type InterfaceVersionSummary,
} from "./interfaces-db";
import {
  interfacePageForModel,
  messagesThroughVersion,
  planVersionTurn,
  toVersionSummaries,
} from "./interface-versions";
import { defaultInterfaceName, MAX_INTERFACE_PROMPT, normalizeInterfaceName } from "./interface-source";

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

type PublishedInterface = InterfaceRecord & Pick<InterfaceAccess, "kind" | "role">;

type InterfaceTurnBody = {
  interface: PublishedInterface;
  messages: InterfaceMessage[];
  versions: InterfaceVersionSummary[];
};

function published(record: InterfaceRecord, access: Pick<InterfaceAccess, "kind" | "role">): PublishedInterface {
  const hide = access.kind === "code" || access.role !== "owner";
  return {
    ...record,
    source: hide ? "" : record.source,
    kind: access.kind,
    role: access.role,
  };
}

async function interfaceTurnBody(
  env: Env,
  record: InterfaceRecord,
  access: Pick<InterfaceAccess, "kind" | "role">,
): Promise<InterfaceTurnBody> {
  const body = published(record, access);
  if (access.kind === "code" || access.role !== "owner") {
    return { interface: body, messages: [], versions: [] };
  }
  const [allMessages, versions] = await Promise.all([
    listInterfaceMessages(env, record.id),
    listInterfaceVersions(env, record.id),
  ]);
  const messages = messagesThroughVersion(allMessages, versions, record.headVersionId);
  return {
    interface: body,
    messages,
    versions: toVersionSummaries(versions, allMessages, record.headVersionId),
  };
}

const ownerAccess = { kind: "record" as const, role: "owner" as const };

function shipsWithDeployment(interfaceId: string): boolean {
  return getCodeApp(interfaceId) !== null;
}

function codeAppConfigure(env: Env, email: string, interfaceId: string): { error: string; status: 403 } | null {
  if (!shipsWithDeployment(interfaceId)) return null;
  if (!userIsAdmin(env, email)) {
    return { error: "This Google account is not an admin for this deployment.", status: 403 };
  }
  return null;
}

async function reply(
  env: Env,
  ownerId: string,
  record: InterfaceRecord,
  content: string,
): Promise<InterfaceTurnBody | { error: string }> {
  const [allMessages, versions] = await Promise.all([
    listInterfaceMessages(env, record.id),
    listInterfaceVersions(env, record.id),
  ]);
  const history = messagesThroughVersion(allMessages, versions, record.headVersionId);
  const revised = await reviseInterface(
    env,
    ownerId,
    record.id,
    [...history.map((message) => ({ role: message.role, content: message.content })), { role: "user", content }],
    interfacePageForModel(record),
  );
  if (failure(revised)) return revised;

  const plan = planVersionTurn(versions, record.headVersionId, record.source, revised.changed);
  const committed = await commitInterfaceTurn(env, ownerId, record, {
    userContent: content,
    assistantContent: revised.reply,
    changed: revised.changed,
    source: revised.source,
    compiled: revised.compiled,
    provider: revised.provider,
    model: revised.model,
    priorSource: record.source,
    inputSchema: revised.inputSchema,
    versions,
    dropFromMessageId: plan.dropFromMessageId,
    dropVersionIds: plan.dropVersionIds,
    snapshotPriorSource: plan.snapshotPriorSource,
  });
  if (!committed) return { error: "App not found." };
  return interfaceTurnBody(env, committed.record, ownerAccess);
}

export function mountInterfaceRoutes(app: Hono<AppEnv>): void {
  app.get("/api/interfaces", async (c) => {
    const user = c.get("user");
    return c.json({ interfaces: await listVisibleInterfaces(c.env, user.id) });
  });

  app.post("/api/interfaces", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ name?: unknown }>();
    const requested = typeof body.name === "string" ? body.name.trim() : "";
    const named = normalizeInterfaceName(
      requested || defaultInterfaceName((await listInterfaces(c.env, user.id)).length),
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
    return c.json({ interface: { ...created, ...ownerAccess } }, 201);
  });

  app.get("/api/interfaces/:interfaceId/tools", async (c) => {
    const locked = codeAppConfigure(c.env, c.get("user").email, c.req.param("interfaceId"));
    if (locked) return c.json({ error: locked.error }, locked.status);
    const tools = await interfaceToolChoices(c.env, c.get("user").id, c.req.param("interfaceId"));
    if (!tools) return c.json({ error: "App not found." }, 404);
    return c.json({ tools });
  });

  app.put("/api/interfaces/:interfaceId/tools", async (c) => {
    const locked = codeAppConfigure(c.env, c.get("user").email, c.req.param("interfaceId"));
    if (locked) return c.json({ error: locked.error }, locked.status);
    const body = await c.req.json<{ keys?: unknown }>();
    const keys = readChoiceKeys(body.keys);
    if (!keys) return c.json({ error: "Choose tools from the enabled list." }, 400);
    const tools = await saveInterfaceToolChoices(c.env, c.get("user").id, c.req.param("interfaceId"), keys);
    if (!tools) return c.json({ error: "App not found." }, 404);
    return c.json({ tools });
  });

  app.get("/api/interfaces/:interfaceId/agents", async (c) => {
    const locked = codeAppConfigure(c.env, c.get("user").email, c.req.param("interfaceId"));
    if (locked) return c.json({ error: locked.error }, locked.status);
    const agents = await interfaceAgentChoices(c.env, c.get("user").id, c.req.param("interfaceId"));
    if (!agents) return c.json({ error: "App not found." }, 404);
    return c.json({ agents });
  });

  app.put("/api/interfaces/:interfaceId/agents", async (c) => {
    const locked = codeAppConfigure(c.env, c.get("user").email, c.req.param("interfaceId"));
    if (locked) return c.json({ error: locked.error }, locked.status);
    const body = await c.req.json<{ ids?: unknown }>();
    const ids = readChoiceKeys(body.ids);
    if (!ids) return c.json({ error: "Choose agents you can open." }, 400);
    const agents = await saveInterfaceAgentChoices(c.env, c.get("user").id, c.req.param("interfaceId"), ids);
    if (!agents) return c.json({ error: "App not found." }, 404);
    return c.json({ agents });
  });

  app.get("/api/interfaces/:interfaceId", async (c) => {
    const opened = await openInterface(c.env, c.get("user").id, c.req.param("interfaceId"));
    if (!opened) return c.json({ error: "App not found." }, 404);
    if ("error" in opened) return c.json({ error: opened.error }, 400);
    return c.json(await interfaceTurnBody(c.env, opened.record, opened));
  });

  app.post("/api/interfaces/:interfaceId/messages", async (c) => {
    if (shipsWithDeployment(c.req.param("interfaceId"))) {
      return c.json({ error: "This app ships with the deployment." }, 400);
    }
    const user = c.get("user");
    const current = await readInterface(c.env, user.id, c.req.param("interfaceId"));
    if (!current) return c.json({ error: "App not found." }, 404);
    const body = await c.req.json<{ content?: string }>();
    const message = readMessage(body.content);
    if (failure(message)) return c.json({ error: message.error }, 400);
    const turned = await reply(c.env, user.id, current, message.content);
    if (failure(turned)) return c.json({ error: turned.error }, 400);
    return c.json(turned);
  });

  app.post("/api/interfaces/:interfaceId/versions/:versionId/restore", async (c) => {
    if (shipsWithDeployment(c.req.param("interfaceId"))) {
      return c.json({ error: "This app ships with the deployment." }, 400);
    }
    const user = c.get("user");
    const interfaceId = c.req.param("interfaceId");
    const versionId = c.req.param("versionId");
    const current = await readInterface(c.env, user.id, interfaceId);
    if (!current) return c.json({ error: "App not found." }, 404);
    const version = await readInterfaceVersion(c.env, interfaceId, versionId);
    if (!version) return c.json({ error: "Version not found." }, 404);
    const compiled = compileInterfaceSource(version.source);
    if (failure(compiled)) return c.json({ error: compiled.error }, 400);
    const saved = await restoreInterfaceVersion(c.env, user.id, interfaceId, versionId, compiled.compiled);
    if (!saved) return c.json({ error: "App not found." }, 404);
    return c.json(await interfaceTurnBody(c.env, saved, ownerAccess));
  });

  app.post("/api/interfaces/:interfaceId/calls", async (c) => {
    const body = await c.req.json().catch(() => null);
    const result = await callFromInterface(c.env, c.get("user").id, c.req.param("interfaceId"), body);
    if (failure(result)) {
      return c.json({ error: result.error }, result.error === "App not found." ? 404 : 400);
    }
    return c.json(result);
  });

  app.patch("/api/interfaces/:interfaceId", async (c) => {
    if (shipsWithDeployment(c.req.param("interfaceId"))) {
      return c.json({ error: "This app ships with the deployment." }, 400);
    }
    const body = await c.req.json<{ name?: string }>();
    const named = normalizeInterfaceName(typeof body.name === "string" ? body.name : "");
    if (failure(named)) return c.json({ error: named.error }, 400);
    const saved = await renameInterface(c.env, c.get("user").id, c.req.param("interfaceId"), named.name);
    if (!saved) return c.json({ error: "App not found." }, 404);
    return c.json({ interface: { ...saved, ...ownerAccess } });
  });

  app.delete("/api/interfaces/:interfaceId", async (c) => {
    if (shipsWithDeployment(c.req.param("interfaceId"))) {
      return c.json({ error: "This app ships with the deployment." }, 400);
    }
    const deleted = await deleteInterface(c.env, c.get("user").id, c.req.param("interfaceId"));
    if (!deleted) return c.json({ error: "App not found." }, 404);
    return c.json({ ok: true });
  });
}
