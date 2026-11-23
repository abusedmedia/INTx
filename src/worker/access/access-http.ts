import type { Hono } from "hono";
import { listCodeApps } from "../../apps/index.ts";
import { chatWidgets } from "../../widgets/registry.ts";
import { TEXT_WIDGET } from "../../widgets/text/widget.ts";
import { listDeploymentAgents } from "../agents/agents-db";
import type { AppEnv } from "../auth/auth";
import {
  addGroupMember,
  createGroup,
  deleteGroup,
  groupIdsExist,
  listGroupAgentIds,
  listGroupAppIds,
  listGroupMembers,
  listGroupToolKeys,
  listGroupWidgetTypes,
  listGroups,
  readGroup,
  readGroupEditing,
  readGroupSections,
  removeGroupMember,
  renameGroup,
  replaceGroupAgentIds,
  replaceGroupAppIds,
  replaceGroupSections,
  replaceGroupToolKeys,
  replaceGroupWidgetTypes,
  setGroupAppBuilderMcp,
} from "./groups-db";
import {
  defaultGroupName,
  mergeToolGrants,
  normalizeGroupName,
  parseIdList,
  storedWidgetGrants,
  toolGrantError,
  widgetGrantError,
} from "./groups";
import { appIdsExist, listDeploymentInterfaces } from "../apps/apps-db";
import { parseSectionList } from "./sections";
import { normalizeEmail, parseInvitationKind } from "./invitations";
import { acceptInvitation, createInvitation, listInvitations, revokeInvitation } from "./invitations-db";
import { listAdminTools } from "../tools/tools";
import { deleteUser, listUserGroupIds, listUsers, readUser, replaceUserGroups } from "./users-db";

function failure(value: object): value is { error: string } {
  return "error" in value && typeof value.error === "string";
}

async function groupDetail(env: Env, groupId: string) {
  const group = await readGroup(env, groupId);
  if (!group) return null;
  const [members, toolKeys, agentIds, appIds, widgetTypes, sections, editing, catalog, agents, deploymentApps] =
    await Promise.all([
      listGroupMembers(env, groupId),
      listGroupToolKeys(env, groupId),
      listGroupAgentIds(env, groupId),
      listGroupAppIds(env, groupId),
      listGroupWidgetTypes(env, groupId),
      readGroupSections(env, groupId),
      readGroupEditing(env, groupId),
      listAdminTools(env),
      listDeploymentAgents(env),
      listDeploymentInterfaces(env),
    ]);
  return {
    group,
    members,
    sections,
    editing,
    tools: catalog
      .filter((tool) => tool.enabled)
      .map((tool) => ({
        key: tool.key,
        name: tool.name,
        granted: toolKeys.includes(tool.key),
      })),
    agents: agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      ownerEmail: agent.ownerEmail,
      granted: agentIds.includes(agent.id),
    })),
    apps: [
      ...listCodeApps().map((app) => ({
        id: app.id,
        name: app.name,
        ownerEmail: null as string | null,
        kind: "code" as const,
        granted: appIds.includes(app.id),
      })),
      ...deploymentApps.map((app) => ({
        id: app.id,
        name: app.name,
        ownerEmail: app.ownerEmail,
        kind: "record" as const,
        granted: appIds.includes(app.id),
      })),
    ],
    widgets: chatWidgets.map((widget) => ({
      type: widget.type,
      label: widget.label,
      granted: widget.type === TEXT_WIDGET || widgetTypes.includes(widget.type),
      required: widget.type === TEXT_WIDGET,
    })),
  };
}

async function userDetail(env: Env, userId: string) {
  const user = await readUser(env, userId);
  if (!user) return null;
  const [groups, groupIds] = await Promise.all([listGroups(env), listUserGroupIds(env, userId)]);
  const member = new Set(groupIds);
  return {
    user,
    groups: groups.map((group) => ({ id: group.id, name: group.name, member: member.has(group.id) })),
  };
}

export function mountAccessRoutes(app: Hono<AppEnv>): void {
  app.get("/api/admin/users", async (c) => {
    return c.json({ users: await listUsers(c.env) });
  });

  app.get("/api/admin/users/:userId", async (c) => {
    const detail = await userDetail(c.env, c.req.param("userId"));
    if (!detail) return c.json({ error: "User not found." }, 404);
    return c.json(detail);
  });

  app.patch("/api/admin/users/:userId", async (c) => {
    const userId = c.req.param("userId");
    const body = await c.req.json<{ groupIds?: unknown }>();
    const groupIds = parseIdList(body.groupIds);
    if (!groupIds) return c.json({ error: "Choose groups from this deployment." }, 400);
    if (!(await readUser(c.env, userId))) return c.json({ error: "User not found." }, 404);
    if (groupIds.length > 0 && !(await groupIdsExist(c.env, groupIds))) {
      return c.json({ error: "Choose groups from this deployment." }, 400);
    }
    await replaceUserGroups(c.env, userId, groupIds);
    const detail = await userDetail(c.env, userId);
    if (!detail) return c.json({ error: "User not found." }, 404);
    return c.json(detail);
  });

  app.delete("/api/admin/users/:userId", async (c) => {
    const userId = c.req.param("userId");
    if (userId === c.get("user").id) {
      return c.json({ error: "You cannot remove the signed-in account." }, 400);
    }
    const deleted = await deleteUser(c.env, userId);
    if (!deleted) return c.json({ error: "User not found." }, 404);
    return c.json({ ok: true });
  });

  app.get("/api/admin/groups", async (c) => {
    return c.json({ groups: await listGroups(c.env) });
  });

  app.post("/api/admin/groups", async (c) => {
    const body = await c.req.json<{ name?: unknown }>();
    const requested = typeof body.name === "string" ? body.name.trim() : "";
    const named = normalizeGroupName(requested || defaultGroupName((await listGroups(c.env)).length));
    if (failure(named)) return c.json({ error: named.error }, 400);
    const created = await createGroup(c.env, named.name);
    if (failure(created)) return c.json({ error: created.error }, 400);
    return c.json({ group: created }, 201);
  });

  app.get("/api/admin/groups/:groupId", async (c) => {
    const detail = await groupDetail(c.env, c.req.param("groupId"));
    if (!detail) return c.json({ error: "Group not found." }, 404);
    return c.json(detail);
  });

  app.patch("/api/admin/groups/:groupId", async (c) => {
    const groupId = c.req.param("groupId");
    const body = await c.req.json<{
      name?: string;
      toolKeys?: unknown;
      agentIds?: unknown;
      appIds?: unknown;
      widgetTypes?: unknown;
      sections?: unknown;
      editing?: unknown;
      appBuilderMcp?: unknown;
    }>();
    const hasName = body.name !== undefined;
    const hasTools = body.toolKeys !== undefined;
    const hasAgents = body.agentIds !== undefined;
    const hasApps = body.appIds !== undefined;
    const hasWidgets = body.widgetTypes !== undefined;
    const hasSections = body.sections !== undefined;
    const hasEditing = body.editing !== undefined;
    const hasAppBuilderMcp = body.appBuilderMcp !== undefined;
    if (
      !hasName &&
      !hasTools &&
      !hasAgents &&
      !hasApps &&
      !hasWidgets &&
      !hasSections &&
      !hasEditing &&
      !hasAppBuilderMcp
    ) {
      return c.json(
        { error: "Send a name, tools, agents, apps, widgets, sections, editing, or App Builder on MCP to update." },
        400,
      );
    }

    const current = await readGroup(c.env, groupId);
    if (!current) return c.json({ error: "Group not found." }, 404);

    if (hasName) {
      const named = normalizeGroupName(body.name ?? "");
      if (failure(named)) return c.json({ error: named.error }, 400);
      const renamed = await renameGroup(c.env, groupId, named.name);
      if (!renamed) return c.json({ error: "Group not found." }, 404);
      if (failure(renamed)) return c.json({ error: renamed.error }, 400);
    }

    if (hasTools) {
      const selected = parseIdList(body.toolKeys);
      if (!selected) return c.json({ error: "Choose tools from the enabled list." }, 400);
      const catalog = await listAdminTools(c.env);
      const knownKeys = catalog.map((tool) => tool.key);
      const enabledKeys = catalog.filter((tool) => tool.enabled).map((tool) => tool.key);
      const grantError = toolGrantError(selected, knownKeys, enabledKeys);
      if (grantError) return c.json({ error: grantError }, 400);
      const existing = await listGroupToolKeys(c.env, groupId);
      await replaceGroupToolKeys(c.env, groupId, mergeToolGrants(existing, enabledKeys, selected));
    }

    if (hasSections || hasEditing) {
      const sections = hasSections ? parseSectionList(body.sections) : await readGroupSections(c.env, groupId);
      if (!sections) return c.json({ error: "Choose sections from the main list." }, 400);
      const requested = hasEditing ? parseSectionList(body.editing) : sections;
      if (!requested) return c.json({ error: "Choose editing from the open sections." }, 400);
      const open = new Set(sections);
      await replaceGroupSections(
        c.env,
        groupId,
        sections,
        requested.filter((section) => open.has(section)),
      );
    }

    if (hasAgents) {
      const selected = parseIdList(body.agentIds);
      if (!selected) return c.json({ error: "Choose agents from this deployment." }, 400);
      const agents = await listDeploymentAgents(c.env);
      const known = new Set(agents.map((agent) => agent.id));
      if (selected.some((agentId) => !known.has(agentId))) {
        return c.json({ error: "Choose agents from this deployment." }, 400);
      }
      await replaceGroupAgentIds(c.env, groupId, selected);
    }

    if (hasApps) {
      const selected = parseIdList(body.appIds);
      if (!selected) return c.json({ error: "Choose apps from this deployment." }, 400);
      const codeIds = new Set(listCodeApps().map((app) => app.id));
      const recordIds = selected.filter((id) => !codeIds.has(id));
      if (!(await appIdsExist(c.env, recordIds))) {
        return c.json({ error: "Choose apps from this deployment." }, 400);
      }
      await replaceGroupAppIds(c.env, groupId, selected);
    }

    if (hasWidgets) {
      const selected = parseIdList(body.widgetTypes);
      if (!selected) return c.json({ error: "Choose widgets from this deployment." }, 400);
      const grantError = widgetGrantError(
        selected,
        chatWidgets.map((widget) => widget.type),
      );
      if (grantError) return c.json({ error: grantError }, 400);
      await replaceGroupWidgetTypes(c.env, groupId, storedWidgetGrants(selected));
    }

    if (hasAppBuilderMcp) {
      if (typeof body.appBuilderMcp !== "boolean") {
        return c.json({ error: "App Builder on MCP is on or off." }, 400);
      }
      const saved = await setGroupAppBuilderMcp(c.env, groupId, body.appBuilderMcp);
      if (!saved) return c.json({ error: "Group not found." }, 404);
    }

    const detail = await groupDetail(c.env, groupId);
    if (!detail) return c.json({ error: "Group not found." }, 404);
    return c.json(detail);
  });

  app.delete("/api/admin/groups/:groupId", async (c) => {
    const deleted = await deleteGroup(c.env, c.req.param("groupId"));
    if (!deleted) return c.json({ error: "Group not found." }, 404);
    return c.json({ ok: true });
  });

  app.post("/api/admin/groups/:groupId/members", async (c) => {
    const groupId = c.req.param("groupId");
    const group = await readGroup(c.env, groupId);
    if (!group) return c.json({ error: "Group not found." }, 404);
    const body = await c.req.json<{ email?: string }>();
    const email = normalizeEmail(body.email ?? "");
    if (!email) return c.json({ error: "Enter the person's Google email." }, 400);
    const added = await addGroupMember(c.env, groupId, email);
    if (failure(added)) return c.json({ error: added.error }, 400);
    return c.json({ members: await listGroupMembers(c.env, groupId) });
  });

  app.delete("/api/admin/groups/:groupId/members/:userId", async (c) => {
    const groupId = c.req.param("groupId");
    const group = await readGroup(c.env, groupId);
    if (!group) return c.json({ error: "Group not found." }, 404);
    const removed = await removeGroupMember(c.env, groupId, c.req.param("userId"));
    if (!removed) return c.json({ error: "That person is not in this group." }, 404);
    return c.json({ members: await listGroupMembers(c.env, groupId) });
  });

  app.get("/api/admin/invitations", async (c) => {
    return c.json({ invitations: await listInvitations(c.env) });
  });

  app.post("/api/admin/invitations", async (c) => {
    const body = await c.req.json<{ email?: string; kind?: unknown; groupIds?: unknown }>();
    const email = normalizeEmail(body.email ?? "");
    const kind = parseInvitationKind(body.kind);
    const groupIds = parseIdList(body.groupIds);
    if (!email) return c.json({ error: "Enter the person's Google email." }, 400);
    if (!kind) return c.json({ error: "Say whether this person is a member or a guest." }, 400);
    if (!groupIds || groupIds.length < 1) return c.json({ error: "Choose at least one group." }, 400);
    if (!(await groupIdsExist(c.env, groupIds))) return c.json({ error: "Choose groups that exist." }, 400);
    const created = await createInvitation(c.env, { email, kind, groupIds });
    if (failure(created)) return c.json({ error: created.error }, 400);
    const acceptUrl = new URL("/invite", c.req.url);
    acceptUrl.searchParams.set("token", created.token);
    return c.json({ invitation: created.invitation, acceptUrl: acceptUrl.toString() }, 201);
  });

  app.delete("/api/admin/invitations/:invitationId", async (c) => {
    const revoked = await revokeInvitation(c.env, c.req.param("invitationId"));
    if (failure(revoked)) {
      const status = revoked.error === "Invitation not found." ? 404 : 400;
      return c.json({ error: revoked.error }, status);
    }
    return c.json({ invitations: await listInvitations(c.env) });
  });

  app.post("/api/invitations/accept", async (c) => {
    const body = await c.req.json<{ token?: string }>();
    const token = body.token ?? "";
    const user = c.get("user");
    const accepted = await acceptInvitation(c.env, user.id, user.email, token);
    if (failure(accepted)) return c.json({ error: accepted.error }, 400);
    return c.json({ ok: true });
  });
}
