import { Hono } from "hono";
import { mountAccessRoutes } from "./access/access-http";
import { mountAppRoutes } from "./apps/apps-http";
import { mountPublicAppRoutes } from "./apps/public-http";
import { mountActivityRoutes } from "./activities/activities-http";
import { mountCostRoutes } from "./cost/cost-http";
import { mountImportRoutes } from "./import/http";
import { mountPromoteRoutes } from "./promote/http";
import { mountWorkflowRoutes } from "./workflows/http";
import { mountSidebarOrderRoutes } from "./shell/sidebar-order-http";
import { parseAdminEmails } from "./auth/admins";
import { readAgentDbCalls, writeAgentDbCalls } from "./agents/agent-db-call-db";
import { readAgentDbCallInput, readAgentDbCallsInput } from "./agents/agent-db-call";
import { confirmAgentDatabaseProposal } from "./agents/agent-database-confirm";
import { runAgentDbContract } from "./agents/agent-db-run";
import { readAgentFileCallInput, readAgentFileCallsInput } from "./agents/agent-file-call";
import { readAgentFileCalls, writeAgentFileCalls } from "./agents/agent-file-call-db";
import { runAgentFileContract } from "./agents/agent-file-run";
import { deleteOwnedAgent, ensureAgentChat, readAgentStoreTables, startAgentTurn } from "./agents/agent-stub";
import { readChatActivity, readRun, readViewerTurn } from "./activities/runs-db";
import {
  createAgent,
  getAgentAccess,
  getAgentById,
  getAgentForOwner,
  listAgentsForOwner,
  listAgentsForUser,
  MAX_AGENT_INSTRUCTIONS,
  toAgentView,
  updateAgentForOwner,
} from "./agents/agents-db";
import {
  handleGoogleCallback,
  logout,
  requireAuth,
  startGoogleLogin,
  userIsAdmin,
  type AppEnv,
} from "./auth/auth";
import {
  acceptChatTurn,
  CHAT_PAGE_SIZE,
  clearChatMessages,
  listChatMessagePage,
  readChatDocument,
  stopChatTurn,
} from "./chat/chat";
import { editMessageId } from "./chat/edit-message";
import {
  readAgentModel,
  readAgentPrompt,
  readStoredAgentPrompt,
  resolveStoredAgentModel,
  writeAgentModel,
  writeAgentPrompt,
} from "./agents/agent-settings";
import { forkAgentChat } from "./agents/fork-agent";
import { listAgentCallableChoices, saveAgentCallableChoices } from "./agents/agent-callables";
import { replyAgentInstructionsAssist } from "./agents/agent-prompt-assist";
import { readAgentGrants } from "./apps/app-selection";
import { transcribeAudio } from "./chat/dictate";
import { extractDocument } from "./chat/extract";
import { openNovaDictationSocket } from "./chat/live-dictation";
import { MAX_CRAFTED_MESSAGE } from "./tools/crafted-source";
import { replyToolBuilder } from "./tools/followup-turn";
import { artifactsEnabled } from "../tools/artifacts/binding";
import { browserRunEnabled } from "../tools/browser/binding";
import { workerLoadersEnabled } from "./tools/worker-loader";
import {
  createCraftedTool,
  createInstanceTool,
  deleteCraftedTool,
  listAdminTools,
  listAgentToolViews,
  loadToolCatalog,
  readCraftedTurn,
  readFollowupTurn,
  saveCraftedToolCode,
  saveCraftedToolSettings,
  saveFollowupToolCode,
  saveInstanceTool,
  saveToolPlacement,
  saveAgentTools,
  setToolEnabled,
  setToolMcp,
  readMcpServerTools,
} from "./tools/tools";
import { readTestArgs, testTool } from "./tools/tool-test";
import {
  presetCapable,
  readToolPresets,
  readToolPresetsInput,
  writeToolPresets,
} from "./tools/tool-preset.ts";
import { readToolGrantsInput } from "./tools/tool-preset-grants.ts";
import { readToolInstance } from "./tools/tool-instances-db";
import { readToolTriggerRow } from "./tools/tool-triggers-db";
import { readToolCaller, toolApiResponse } from "./tools/tool-triggers";
import {
  issueToolApiToken,
  readToolTriggerView,
  runDueToolSchedules,
  runTriggeredTool,
  saveToolTriggers,
  shareableTool,
} from "./tools/tool-trigger-run";
import { purgeToolCache, readCachePatch, writeToolCacheSettings } from "./tools/tool-cache.ts";
import { runDueWorkflowSchedules } from "./workflows/execute";
import { findOffer, isLlmProviderId } from "../llm-providers";
import { LLM_MODEL_CATALOG } from "../llm-model-catalog";
import {
  liveDictationEnabled,
  readAccent,
  readCompanyLogo,
  readCompanyName,
} from "./settings/deployment";
import {
  readAppModel,
  readLlmOffers,
  readLlmPublic,
  writeAppModel,
  writeLlmSettings,
} from "./llm/llm-config";
import { saveAndSyncTriggers } from "./triggers/trigger-settings";
import { readTriggerRow, readTriggers, rotateApiToken } from "./triggers/triggers-db";
import {
  editingForUser,
  listGroupsForUser,
  sectionsForUser,
  settingsEditingForUser,
  settingsPagesForUser,
} from "./access/groups-db";
import { editSection, sectionForPath } from "./access/sections";
import {
  editSettingsPageForPath,
  editSettingsPagesForSettingsPut,
  openSettingsPagesForPath,
} from "./access/settings-pages";
import { isToolKey } from "../tools/select.ts";
import { mountMcpRoutes } from "./mcp/mcp";
import { mountGmailOauth } from "./tools/gmail-oauth";
import { mountGoogleToolOauth } from "./tools/google-tool-oauth";
import { beginMcpOauth, disconnectMcpOauth, mountMcpClientOauth } from "./tools/mcp-client-oauth";
import { readConnection, startConnection, stopConnection } from "./tools/tool-connection";
import { removePickerItem, savePickerItems, startPickerSession } from "./tools/google-picker";
import { bearerToken, isTriggerInput, MAX_TRIGGER_INPUT, tokenHashMatches } from "./triggers/triggers";

const app = new Hono<AppEnv>();
mountMcpRoutes(app);
mountMcpClientOauth(app);
mountGmailOauth(app);
mountGoogleToolOauth(app);

app.get("/auth/login", (c) => startGoogleLogin(c));
app.get("/auth/callback", (c) => handleGoogleCallback(c));
app.post("/auth/logout", (c) => logout(c));

app.get("/api/theme", (c) => {
  return c.json({
    accent: readAccent(c.env),
    companyName: readCompanyName(c.env),
    companyLogo: readCompanyLogo(c.env),
  });
});

mountPublicAppRoutes(app);

app.use("/api/*", requireAuth);
app.use("/api/*", async (c, next) => {
  const method = c.req.method;
  const path = c.req.path;
  const needed = sectionForPath(method, path);
  const edited = editSection(method, path);
  const settingsPagesNeeded = openSettingsPagesForPath(method, path);
  const settingsPageEdit = editSettingsPageForPath(method, path);
  if (!needed && !edited && settingsPagesNeeded.length < 1 && !settingsPageEdit) return next();
  const user = c.get("user");
  if (!user) return c.json({ error: "Sign in with Google." }, 401);
  const admin = userIsAdmin(c.env, user.email);
  if (needed && needed !== "settings") {
    const sections = await sectionsForUser(c.env, user.id, admin);
    if (!sections.includes(needed)) return c.json({ error: "This section is not open to you." }, 403);
  }
  if (settingsPagesNeeded.length > 0) {
    const pages = await settingsPagesForUser(c.env, user.id, admin);
    const grantable = settingsPagesNeeded.filter(
      (page): page is Exclude<typeof page, "promote"> => page !== "promote",
    );
    if (grantable.length > 0 && !grantable.some((page) => pages.includes(page))) {
      return c.json({ error: "This settings page is not open to you." }, 403);
    }
    if (settingsPagesNeeded.includes("promote") && !admin) {
      return c.json({ error: "This settings page is not open to you." }, 403);
    }
  }
  if (settingsPageEdit === "promote") {
    if (!admin) return c.json({ error: "Editing is not open for this settings page." }, 403);
  } else if (settingsPageEdit) {
    const settingsEditing = await settingsEditingForUser(c.env, user.id, admin);
    if (!settingsEditing.includes(settingsPageEdit)) {
      return c.json({ error: "Editing is not open for this settings page." }, 403);
    }
  }
  if (edited && edited !== "settings" && !(await editingForUser(c.env, user.id, admin)).includes(edited)) {
    return c.json({ error: "Editing is not open for this section." }, 403);
  }
  await next();
});
mountAccessRoutes(app);
mountAppRoutes(app);
mountActivityRoutes(app);
mountCostRoutes(app);
mountWorkflowRoutes(app);
mountImportRoutes(app);
mountPromoteRoutes(app);
mountSidebarOrderRoutes(app);

app.get("/api/session", async (c) => {
  const user = c.get("user");
  const admin = userIsAdmin(c.env, user.email);
  return c.json({
    user,
    admin,
    sections: await sectionsForUser(c.env, user.id, admin),
    editing: await editingForUser(c.env, user.id, admin),
    settingsPages: await settingsPagesForUser(c.env, user.id, admin),
    settingsEditing: await settingsEditingForUser(c.env, user.id, admin),
    workerLoaders: workerLoadersEnabled(c.env),
    browserRun: browserRunEnabled(c.env),
    artifactsEnabled: artifactsEnabled(c.env),
    liveDictation: liveDictationEnabled(c.env),
  });
});

app.get("/api/me/profile", async (c) => {
  const sessionUser = c.get("user");
  const admin = userIsAdmin(c.env, sessionUser.email);
  const row = await c.env.DB.prepare(
    "SELECT id, email, name, picture_url, created_at, last_login_at, last_access_at FROM users WHERE id = ?",
  )
    .bind(sessionUser.id)
    .first<{
      id: string;
      email: string;
      name: string;
      picture_url: string | null;
      created_at: string;
      last_login_at: string;
      last_access_at: string;
    }>();
  if (!row) return c.json({ error: "User not found." }, 404);
  const groups = await listGroupsForUser(c.env, sessionUser.id);
  return c.json({
    id: row.id,
    email: row.email,
    name: row.name,
    pictureUrl: row.picture_url ?? "",
    admin,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at || null,
    lastAccessAt: row.last_access_at || null,
    groups,
    sections: await sectionsForUser(c.env, sessionUser.id, admin),
    settingsPages: await settingsPagesForUser(c.env, sessionUser.id, admin),
    settingsEditing: await settingsEditingForUser(c.env, sessionUser.id, admin),
  });
});

app.get("/api/llm", async (c) => {
  return c.json({ models: await readLlmOffers(c.env) });
});

app.get("/api/models", async (c) => {
  const [llm, appModel, agentModel] = await Promise.all([
    readLlmPublic(c.env),
    readAppModel(c.env),
    readAgentModel(c.env),
  ]);
  return c.json({ catalog: LLM_MODEL_CATALOG, llm, appModel, agentModel });
});

app.put("/api/models", async (c) => {
  const body = await c.req
    .json<{
      llm?: {
        provider?: string;
        models?: Array<string | { id?: string; model?: string; inputPerMillion?: unknown; outputPerMillion?: unknown; tokensPerCall?: unknown }>;
      };
      appModel?: { provider?: string; model?: string };
      agentModel?: { provider?: string; model?: string };
    }>()
    .catch(() => null);
  if (!body || (body.llm === undefined && body.appModel === undefined && body.agentModel === undefined)) {
    return c.json({ error: "Send a model list." }, 400);
  }
  if (body.appModel !== undefined || body.agentModel !== undefined) {
    return c.json({ error: "Default models are saved in Settings." }, 400);
  }
  if (body.llm !== undefined) {
    if (!Array.isArray(body.llm.models)) {
      return c.json({ error: "Send the full model list for this provider." }, 400);
    }
    const error = await writeLlmSettings(c.env, {
      provider: body.llm.provider ?? "",
      models: body.llm.models.flatMap((item) => (typeof item === "string" || (item && typeof item === "object") ? [item] : [])),
    });
    if (error) return c.json({ error }, 400);
  }
  return c.json({
    llm: await readLlmPublic(c.env),
    appModel: await readAppModel(c.env),
    agentModel: await readAgentModel(c.env),
  });
});

app.get("/api/agents", async (c) => {
  const user = c.get("user");
  const agents = await listAgentsForUser(c.env, user.id);
  return c.json({
    agents: agents.map((agent) => ({
      ...toAgentView(agent),
      role: agent.role,
      triggers: agent.triggers,
    })),
  });
});

app.get("/api/agents/defaults", async (c) => {
  return c.json({ instructions: await readAgentPrompt(c.env) });
});

app.post("/api/agents/prompt-assist", async (c) => {
  const body = await c.req.json<{
    name?: string;
    instructions?: string;
    message?: string;
    history?: { role?: string; content?: string }[];
  }>();
  if (typeof body.message !== "string") {
    return c.json({ error: "Write a message for the assistant." }, 400);
  }
  const history: { role: "user" | "assistant"; content: string }[] = [];
  for (const row of body.history ?? []) {
    if ((row.role !== "user" && row.role !== "assistant") || typeof row.content !== "string") continue;
    history.push({ role: row.role, content: row.content });
  }
  const result = await replyAgentInstructionsAssist(
    c.env,
    {
      name: typeof body.name === "string" ? body.name : "",
      instructions: typeof body.instructions === "string" ? body.instructions : "",
      message: body.message,
      history,
    },
    c.req.raw.signal,
    c.get("user").id,
  );
  if ("error" in result) return c.json({ error: result.error }, 400);
  return c.json({ reply: result.reply, instructions: result.instructions ?? undefined });
});

app.post("/api/agents", async (c) => {
  const user = c.get("user");
  const body = await c.req.json<{ name?: string; instructions?: string }>();
  let name = body.name?.trim() ?? "";
  if (name.length < 1) {
    const count = (await listAgentsForOwner(c.env, user.id)).length;
    name = `Agent ${count + 1}`;
  }
  if (name.length > 80) {
    return c.json({ error: "Name the agent in 80 characters or fewer." }, 400);
  }
  const initial = await resolveStoredAgentModel(c.env);
  let instructions: string;
  if (body.instructions !== undefined) {
    const trimmed = body.instructions.trim();
    if (trimmed.length < 1) {
      return c.json({ error: "Write instructions for the agent." }, 400);
    }
    if (trimmed.length > MAX_AGENT_INSTRUCTIONS) {
      return c.json({ error: `Keep instructions within ${MAX_AGENT_INSTRUCTIONS} characters.` }, 400);
    }
    instructions = trimmed;
  } else {
    instructions = await readAgentPrompt(c.env);
  }
  const agent = await createAgent(
    c.env,
    user.id,
    name,
    instructions,
    initial.model ? initial.provider : "",
    initial.model,
  );
  try {
    await ensureAgentChat(c.env, user.id, agent.id);
  } catch (error) {
    await deleteOwnedAgent(c.env, user.id, agent.id).catch(() => false);
    const message = error instanceof Error ? error.message : "The agent could not be created.";
    return c.json({ error: message }, 400);
  }
  return c.json({ agent: { ...toAgentView(agent), role: "owner" } }, 201);
});

app.patch("/api/agents/:agentId", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const body = await c.req.json<{
    name?: string;
    instructions?: string;
    provider?: string;
    model?: string;
    folder?: unknown;
    starred?: unknown;
    archived?: unknown;
    sharing?: unknown;
  }>();
  const hasName = body.name !== undefined;
  const hasInstructions = body.instructions !== undefined;
  const hasModel = body.model !== undefined || body.provider !== undefined;
  const hasPlacement = body.folder !== undefined || body.starred !== undefined;
  const hasArchived = body.archived !== undefined;
  const hasSharing = body.sharing !== undefined;
  if (!hasName && !hasInstructions && !hasModel && !hasPlacement && !hasArchived && !hasSharing) {
    return c.json({ error: "Send a name, instructions, a model, a folder, preferred, archived, and/or sharing." }, 400);
  }

  const patch: {
    name?: string;
    instructions?: string;
    provider?: string;
    model?: string;
    folder?: unknown;
    starred?: unknown;
    archived?: boolean;
    sharing?: "shared" | "personal";
  } = {};
  if (hasName) {
    const name = body.name?.trim() ?? "";
    if (name.length < 1) {
      return c.json({ error: "Name the agent." }, 400);
    }
    if (name.length > 80) {
      return c.json({ error: "Name the agent in 80 characters or fewer." }, 400);
    }
    patch.name = name;
  }
  if (hasInstructions) {
    const instructions = body.instructions?.trim() ?? "";
    if (instructions.length < 1) {
      return c.json({ error: "Write instructions for the agent." }, 400);
    }
    if (instructions.length > MAX_AGENT_INSTRUCTIONS) {
      return c.json(
        { error: `Keep instructions within ${MAX_AGENT_INSTRUCTIONS} characters.` },
        400,
      );
    }
    patch.instructions = instructions;
  }
  if (hasModel) {
    if (typeof body.provider !== "string" || typeof body.model !== "string") {
      return c.json({ error: "Choose a model from the available list." }, 400);
    }
    const provider = body.provider.trim();
    const model = body.model.trim();
    if (!isLlmProviderId(provider) || !model) {
      return c.json({ error: "Choose a model from the available list." }, 400);
    }
    const offers = await readLlmOffers(c.env);
    if (!findOffer(offers, provider, model)) {
      return c.json({ error: "Choose a model from the available list." }, 400);
    }
    patch.provider = provider;
    patch.model = model;
  }
  if (body.folder !== undefined) patch.folder = body.folder;
  if (body.starred !== undefined) patch.starred = body.starred;
  if (hasArchived) {
    if (typeof body.archived !== "boolean") {
      return c.json({ error: "Archived is on or off." }, 400);
    }
    patch.archived = body.archived;
  }
  if (hasSharing) {
    if (body.sharing !== "shared" && body.sharing !== "personal") {
      return c.json({ error: "Choose shared or personal." }, 400);
    }
    patch.sharing = body.sharing;
  }

  const agent = await updateAgentForOwner(c.env, user.id, agentId, patch);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  if ("error" in agent) return c.json({ error: agent.error }, 400);
  return c.json({ agent: { ...toAgentView(agent), role: "owner" } });
});

app.get("/api/agents/:agentId/tools", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  return c.json({ tools: await listAgentToolViews(c.env, agentId, user.id) });
});

app.put("/api/agents/:agentId/tools", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const body = await c.req.json<{ tools?: unknown; keys?: unknown }>();
  const grants = readToolGrantsInput(body.tools !== undefined ? body.tools : body.keys);
  if (!grants) {
    return c.json({ error: "Choose tools from the enabled list." }, 400);
  }
  await saveAgentTools(c.env, agentId, grants, user.id);
  return c.json({ tools: await listAgentToolViews(c.env, agentId, user.id) });
});

app.get("/api/agents/:agentId/agents", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  return c.json({ agents: await listAgentCallableChoices(c.env, user.id, agentId) });
});

app.put("/api/agents/:agentId/agents", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const body = await c.req.json<{ agents?: unknown }>();
  const grants = readAgentGrants(body.agents);
  if (!grants) return c.json({ error: "Choose agents from the open list." }, 400);
  return c.json({ agents: await saveAgentCallableChoices(c.env, user.id, agentId, grants) });
});

app.get("/api/agents/:agentId/database", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const tables = await readAgentStoreTables(c.env, user.id, agentId);
  return c.json({
    database: await readAgentDbCalls(c.env, agentId),
    tables: tables ?? [],
    ...(tables === null ? { tablesError: "The private database could not be read." } : {}),
  });
});

app.put("/api/agents/:agentId/database", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const body = await c.req.json().catch(() => null);
  const read = readAgentDbCallsInput(body);
  if ("error" in read) return c.json({ error: read.error }, 400);
  await writeAgentDbCalls(c.env, agentId, read.calls);
  return c.json({ database: read.calls });
});

app.post("/api/agents/:agentId/database/test", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ error: "Send the database call and the input." }, 400);
  }
  const record = body as Record<string, unknown>;
  const read = readAgentDbCallInput({
    name: typeof record.name === "string" ? record.name : "",
    enabled: true,
    inputSchema: record.inputSchema,
    outputSchema: record.outputSchema,
    statement: typeof record.statement === "string" ? record.statement : "",
    params: Array.isArray(record.params) ? record.params : [],
  });
  if ("error" in read) return c.json({ error: read.error }, 400);
  const input = record.input === undefined ? {} : record.input;
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return c.json({ error: "The database input must be an object." }, 400);
  }
  const ran = await runAgentDbContract(
    c.env,
    user.id,
    agentId,
    read.call,
    input as Record<string, unknown>,
  );
  if ("error" in ran) return c.json({ error: ran.error }, 400);
  return c.json({ output: ran.result });
});

app.get("/api/agents/:agentId/files", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  return c.json({ files: await readAgentFileCalls(c.env, agentId) });
});

app.put("/api/agents/:agentId/files", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const body = await c.req.json().catch(() => null);
  const read = readAgentFileCallsInput(body);
  if ("error" in read) return c.json({ error: read.error }, 400);
  await writeAgentFileCalls(c.env, agentId, read.calls);
  return c.json({ files: read.calls });
});

app.post("/api/agents/:agentId/files/run", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json({ error: "Send the file call and the input." }, 400);
  }
  const record = body as Record<string, unknown>;
  const read = readAgentFileCallInput({
    name: typeof record.name === "string" ? record.name : "",
    enabled: true,
    operation: record.operation,
    inputSchema: record.inputSchema,
    outputSchema: record.outputSchema,
    literals: record.literals,
    params: record.params,
  });
  if ("error" in read) return c.json({ error: read.error }, 400);
  const input = record.input === undefined ? {} : record.input;
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return c.json({ error: "The file input must be an object." }, 400);
  }
  const ran = await runAgentFileContract(c.env, user.id, agentId, read.call, input as Record<string, unknown>);
  if ("error" in ran) return c.json({ error: ran.error }, 400);
  return c.json({ output: ran.result });
});

app.post("/api/agents/:agentId/database-proposal", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const body = await c.req.json<{ messageId?: unknown }>().catch(() => null);
  const messageId = body && typeof body.messageId === "string" ? body.messageId : "";
  const saved = await confirmAgentDatabaseProposal(c.env, user.id, agentId, messageId);
  if ("error" in saved) return c.json({ error: saved.error }, 400);
  return c.json(saved);
});

app.get("/api/agents/:agentId/triggers", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  return c.json({ triggers: await readTriggers(c.env, agentId) });
});

app.put("/api/agents/:agentId/triggers", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const body = await c.req.json().catch(() => null);
  if (!isTriggerInput(body)) return c.json({ error: "Send the agent trigger settings." }, 400);
  const saved = await saveAndSyncTriggers(c.env, user.id, agentId, body);
  if ("error" in saved) {
    return c.json(
      {
        error: saved.error,
        ...(saved.apiToken ? { apiToken: saved.apiToken } : {}),
        ...(saved.triggers ? { triggers: saved.triggers } : {}),
      },
      400,
    );
  }
  return c.json(saved);
});

app.post("/api/agents/:agentId/schedule/test", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || typeof (body as { input?: unknown }).input !== "string") {
    return c.json({ error: "Send the schedule input as text." }, 400);
  }
  const input = (body as { input: string }).input;
  if (input.trim().length > MAX_TRIGGER_INPUT) {
    return c.json({ error: `Write an input of ${MAX_TRIGGER_INPUT} characters or fewer.` }, 400);
  }
  const started = await startAgentTurn(c.env, user.id, agentId, {
    trigger: "schedule",
    input,
    visited: [],
    scheduleTest: true,
  });
  if (!started.started) {
    const status = started.reason === "This agent is already running." ? 409 : 400;
    return c.json(
      {
        error: started.reason ?? "The run did not start.",
        ...(started.runId ? { runId: started.runId } : {}),
      },
      status,
    );
  }
  return c.json({ runId: started.runId, status: started.queued ? "queued" : "running" }, 202);
});

app.post("/api/agents/:agentId/api-token", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const agent = await getAgentForOwner(c.env, user.id, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const row = await readTriggerRow(c.env, agentId);
  if (!row || row.api_enabled !== 1) {
    return c.json({ error: "Turn on the API and save before creating a token." }, 400);
  }
  const rotated = await rotateApiToken(c.env, agentId);
  return c.json(rotated);
});

app.post("/api/agents/:agentId/run", async (c) => {
  const agentId = c.req.param("agentId");
  const agent = await getAgentById(c.env, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const row = await readTriggerRow(c.env, agentId);
  if (!row || row.api_enabled !== 1) {
    return c.json({ error: "This agent does not accept API calls." }, 403);
  }
  const token = bearerToken(c.req.header("authorization"));
  if (!token || !(await tokenHashMatches(row.api_token_hash, token))) {
    return c.json({ error: "Send the agent API token as a bearer token." }, 401);
  }

  const text = await c.req.text();
  let input = "";
  if (text.trim()) {
    try {
      const body = JSON.parse(text) as { input?: unknown };
      if (body.input !== undefined && typeof body.input !== "string") {
        return c.json({ error: "Send input as text." }, 400);
      }
      input = typeof body.input === "string" ? body.input : "";
    } catch {
      return c.json({ error: "Send a JSON object with an input string." }, 400);
    }
  }
  if (input.length > MAX_TRIGGER_INPUT) {
    return c.json({ error: `Write an input of ${MAX_TRIGGER_INPUT} characters or fewer.` }, 400);
  }

  const started = await startAgentTurn(c.env, agent.owner_id, agentId, {
    trigger: "api",
    input,
    visited: [],
  });
  if (!started.started) {
    const status = started.reason === "This agent is already running." ? 409 : 400;
    return c.json(
      {
        error: started.reason ?? "The run did not start.",
        ...(started.runId ? { runId: started.runId } : {}),
      },
      status,
    );
  }
  return c.json({ runId: started.runId, status: started.queued ? "queued" : "running" }, 202);
});

app.get("/api/agents/:agentId/runs/:runId", async (c) => {
  const agentId = c.req.param("agentId");
  const runId = c.req.param("runId");
  const agent = await getAgentById(c.env, agentId);
  if (!agent) return c.json({ error: "Agent not found." }, 404);
  const row = await readTriggerRow(c.env, agentId);
  if (!row || row.api_enabled !== 1) {
    return c.json({ error: "This agent does not accept API calls." }, 403);
  }
  const token = bearerToken(c.req.header("authorization"));
  if (!token || !(await tokenHashMatches(row.api_token_hash, token))) {
    return c.json({ error: "Send the agent API token as a bearer token." }, 401);
  }
  const run = await readRun(c.env, runId);
  if (!run || run.agentId !== agentId) return c.json({ error: "Run not found." }, 404);
  return c.json({
    runId: run.id,
    status: run.status,
    input: run.input,
    output: run.output,
    error: run.error,
  });
});

app.delete("/api/agents/:agentId", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const deleted = await deleteOwnedAgent(c.env, user.id, agentId);
  if (!deleted) return c.json({ error: "Agent not found." }, 404);
  return c.json({ ok: true });
});

app.post("/api/dictate", async (c) => {
  const form = await c.req.formData();
  const audio = form.get("audio");
  if (!isUpload(audio)) {
    return c.json({ error: "Send a recording as audio." }, 400);
  }
  try {
    const bytes = new Uint8Array(await audio.arrayBuffer());
    const text = await transcribeAudio(c.env, bytes);
    if (!text) return c.json({ error: "No speech was detected." }, 400);
    return c.json({ text });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The recording could not be transcribed.";
    return c.json({ error: message }, 400);
  }
});

app.post("/api/extract", async (c) => {
  const form = await c.req.formData();
  const upload = form.get("file");
  if (!isUpload(upload)) {
    return c.json({ error: "Send a file to convert." }, 400);
  }
  const named = upload as Blob & { name?: unknown };
  const name = typeof named.name === "string" && named.name.trim() ? named.name : "document";
  try {
    const document = await extractDocument(c.env, {
      name,
      type: upload.type,
      size: upload.size,
      blob: upload,
    });
    return c.json(document);
  } catch (error) {
    const message = error instanceof Error ? error.message : "The file could not be converted.";
    return c.json({ error: message }, 400);
  }
});

app.get("/api/dictate/stream", async (c) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    return c.json({ error: "Expected a WebSocket upgrade." }, 426);
  }
  if (!liveDictationEnabled(c.env)) {
    return c.json({ error: "Live dictation is off." }, 403);
  }
  try {
    return await openNovaDictationSocket(c.env);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Live dictation could not start.";
    return c.json({ error: message }, 400);
  }
});

app.get("/api/agents/:agentId/messages", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const access = await getAgentAccess(c.env, user.id, agentId);
  if (!access) return c.json({ error: "Agent not found." }, 404);
  const limitRaw = c.req.query("limit");
  const beforeId = c.req.query("before")?.trim() || undefined;
  const limit =
    limitRaw === undefined || limitRaw === ""
      ? CHAT_PAGE_SIZE
      : Number.parseInt(limitRaw, 10);
  if (!Number.isFinite(limit) || limit < 1) {
    return c.json({ error: "Choose how many messages to load." }, 400);
  }
  const page = await listChatMessagePage(c.env, agentId, { limit, beforeId }, user.id);
  if ("error" in page) return c.json({ error: page.error }, 400);
  const turn = await readViewerTurn(c.env, agentId, user.id);
  return c.json({
    agent: { ...toAgentView(access.agent), role: access.role },
    messages: page.messages,
    hasMore: page.hasMore,
    running: turn.running,
    queued: turn.queued,
    queuePosition: turn.queuePosition,
    activity: turn.running && !turn.queued ? await readChatActivity(c.env, agentId, user.id) : null,
  });
});

app.post("/api/agents/:agentId/fork", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const body = await c.req.json<{ messageId?: unknown }>().catch(() => null);
  const messageId = body && typeof body.messageId === "string" ? body.messageId.trim() : "";
  if (messageId.length < 1 || messageId.length > 80) {
    return c.json({ error: "Choose a message to fork." }, 400);
  }
  try {
    const result = await forkAgentChat(c.env, user.id, agentId, messageId);
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json(
      {
        agent: { ...toAgentView(result.agent), role: "owner" },
        messages: result.messages,
        hasMore: result.hasMore,
      },
      201,
    );
  } catch {
    return c.json({ error: "The conversation could not be forked." }, 400);
  }
});

app.delete("/api/agents/:agentId/messages", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const cleared = await clearChatMessages(c.env, user.id, agentId);
  if ("error" in cleared) return c.json({ error: cleared.error }, cleared.status);
  return c.json({ messages: cleared.messages, hasMore: cleared.hasMore });
});

app.post("/api/agents/:agentId/messages", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const access = await getAgentAccess(c.env, user.id, agentId);
  if (!access) return c.json({ error: "Agent not found." }, 404);

  const body = await c.req.json<{ content?: string; messageId?: unknown; documents?: unknown }>();
  const edit = editMessageId(body.messageId);
  if (edit && typeof edit !== "string") return c.json({ error: edit.error }, 400);
  const accepted = await acceptChatTurn(
    c.env,
    user.id,
    agentId,
    body.content ?? "",
    edit ?? undefined,
    body.documents,
  );
  if ("error" in accepted) return c.json({ error: accepted.error }, accepted.status);
  if (c.req.raw.signal.aborted) {
    await stopChatTurn(c.env, user.id, agentId);
    return c.json({ error: "Stopped." }, 400);
  }
  return c.json(
    {
      messages: accepted.messages,
      hasMore: accepted.hasMore,
      running: true,
      queued: accepted.queued,
      queuePosition: accepted.queuePosition,
    },
    202,
  );
});

app.get("/api/agents/:agentId/documents/:documentId", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const documentId = c.req.param("documentId");
  const document = await readChatDocument(c.env, user.id, agentId, documentId);
  if ("error" in document) return c.json({ error: document.error }, document.status);
  return c.json({ document });
});

app.post("/api/agents/:agentId/stop", async (c) => {
  const user = c.get("user");
  const agentId = c.req.param("agentId");
  const stopped = await stopChatTurn(c.env, user.id, agentId);
  if ("error" in stopped) return c.json({ error: stopped.error }, stopped.status);
  return c.json({ messages: stopped.messages, hasMore: stopped.hasMore, running: false });
});

app.get("/api/admin/tools", async (c) => {
  return c.json({ tools: await listAdminTools(c.env) });
});

app.put("/api/admin/tools", async (c) => {
  const body = await c.req.json<{ key?: string; enabled?: boolean; mcpEnabled?: boolean }>();
  if (typeof body.key !== "string" || (typeof body.enabled !== "boolean" && typeof body.mcpEnabled !== "boolean")) {
    return c.json({ error: "Choose a tool to enable or disable." }, 400);
  }
  if (typeof body.enabled === "boolean") {
    const error = await setToolEnabled(c.env, body.key, body.enabled);
    if (error) return c.json({ error }, 400);
  }
  if (typeof body.mcpEnabled === "boolean") {
    const error = await setToolMcp(c.env, body.key, body.mcpEnabled);
    if (error) return c.json({ error }, 400);
  }
  return c.json({ tools: await listAdminTools(c.env) });
});

app.post("/api/admin/tools", async (c) => {
  const body = await c.req.json<{ plugin?: unknown }>().catch(() => null);
  if (body && typeof body.plugin === "string") {
    const created = await createInstanceTool(c.env, body.plugin);
    if ("error" in created) return c.json({ error: created.error }, 400);
    return c.json(created, 201);
  }
  const created = await createCraftedTool(c.env);
  if ("error" in created) return c.json({ error: created.error }, 400);
  return c.json(created, 201);
});

app.get("/api/admin/tools/:key/triggers", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const triggers = await readToolTriggerView(c.env, key);
  if (!triggers) return c.json({ error: "That tool is not on this deployment." }, 404);
  return c.json({ triggers });
});

app.put("/api/admin/tools/:key/triggers", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const body = await c.req.json().catch(() => null);
  const saved = await saveToolTriggers(c.env, key, body);
  if ("error" in saved) {
    return c.json(
      {
        error: saved.error,
        ...(saved.apiToken ? { apiToken: saved.apiToken } : {}),
        ...(saved.triggers ? { triggers: saved.triggers } : {}),
      },
      saved.error === "That tool is not on this deployment." ? 404 : 400,
    );
  }
  return c.json(saved);
});

app.post("/api/admin/tools/:key/api-token", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const rotated = await issueToolApiToken(c.env, key);
  if ("error" in rotated) {
    const status = rotated.error === "That tool is not on this deployment." ? 404 : 400;
    return c.json({ error: rotated.error }, status);
  }
  return c.json(rotated);
});

app.post("/api/tools/:key/run", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 404);
  if (await shareableTool(c.env, key)) return c.json({ error: "That tool is not on this deployment." }, 404);
  const row = await readToolTriggerRow(c.env, key);
  if (!row || row.api_enabled !== 1) return c.json({ error: "This tool does not accept API calls." }, 403);
  const token = bearerToken(c.req.header("authorization"));
  if (!token || !(await tokenHashMatches(row.api_token_hash, token))) {
    return c.json({ error: "Send the tool API token as a bearer token." }, 401);
  }
  const caller = readToolCaller(c.req.header("x-intx-caller"));
  const result = await runTriggeredTool(c.env, key, await c.req.text(), "api", caller);
  if ("error" in result) return c.json({ error: result.error }, result.status as 400 | 403 | 404 | 500);
  const response = toolApiResponse(result.output);
  return c.body(response.body, 200, { "content-type": response.contentType });
});

app.get("/api/admin/tools/:key", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const turned = await readCraftedTurn(c.env, key);
  if (turned) return c.json(turned);
  const follow = await readFollowupTurn(c.env, key);
  if (follow) return c.json(follow);
  const tools = await listAdminTools(c.env);
  const tool = tools.find((item) => item.key === key);
  if (!tool) return c.json({ error: "That tool is not on this deployment." }, 404);
  return c.json({ tool, messages: [], tools });
});

app.patch("/api/admin/tools/:key", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const body = await c.req.json<{
    key?: unknown;
    name?: unknown;
    description?: unknown;
    settings?: unknown;
    secrets?: unknown;
    code?: unknown;
    folder?: unknown;
    starred?: unknown;
    cacheEnabled?: unknown;
    cacheTtlSeconds?: unknown;
  }>().catch(() => null);
  const cachePatch = readCachePatch(body);
  if (cachePatch && "error" in cachePatch) return c.json({ error: cachePatch.error }, 400);
  const cache = cachePatch && !("error" in cachePatch) ? cachePatch : undefined;
  const defines =
    body?.name !== undefined ||
    body?.description !== undefined ||
    body?.settings !== undefined ||
    body?.secrets !== undefined ||
    body?.code !== undefined ||
    body?.key !== undefined;
  if (body && (body.folder !== undefined || body.starred !== undefined) && !defines) {
    const saved = await saveToolPlacement(c.env, key, {
      ...(body.folder !== undefined ? { folder: body.folder } : {}),
      ...(body.starred !== undefined ? { starred: body.starred } : {}),
    });
    if ("error" in saved) {
      const status = saved.error === "That tool is not on this deployment." ? 404 : 400;
      return c.json({ error: saved.error }, status);
    }
    if (!cache) return c.json(saved);
    const wrote = await writeToolCacheSettings(c.env, key, cache);
    if (!wrote) return c.json({ error: "That tool is not on this deployment." }, 404);
    const tools = await listAdminTools(c.env);
    const tool = tools.find((item) => item.key === key);
    if (!tool) return c.json({ error: "That tool is not on this deployment." }, 404);
    return c.json({ tool });
  }
  if (cache && !defines) {
    const wrote = await writeToolCacheSettings(c.env, key, cache);
    if (!wrote) return c.json({ error: "That tool is not on this deployment." }, 404);
    const tools = await listAdminTools(c.env);
    const tool = tools.find((item) => item.key === key);
    if (!tool) return c.json({ error: "That tool is not on this deployment." }, 404);
    return c.json({ tool });
  }
  if (typeof body?.code === "string") {
    const current = await readCraftedTurn(c.env, key);
    if (current) {
      const saved = await saveCraftedToolCode(c.env, key, body.code);
      if ("error" in saved) return c.json({ error: saved.error }, 400);
      return c.json(saved);
    }
    const saved = await saveFollowupToolCode(c.env, key, body.code);
    if ("error" in saved) {
      const status = saved.error === "That tool is not on this deployment." ? 404 : 400;
      return c.json({ error: saved.error }, status);
    }
    return c.json(saved);
  }
  const instance = await readToolInstance(c.env, key);
  if (instance) {
    const saved = await saveInstanceTool(c.env, key, {
      name: typeof body?.name === "string" ? body.name : instance.name,
      description: typeof body?.description === "string" ? body.description : instance.description,
      settings: body && "settings" in body ? body.settings : parseSettings(instance.settings),
      ...(cache ? { cache } : {}),
    });
    if ("error" in saved) return c.json({ error: saved.error }, 400);
    return c.json(saved);
  }
  const current = await readCraftedTurn(c.env, key);
  if (!current) return c.json({ error: "That tool is not on this deployment." }, 404);
  const saved = await saveCraftedToolSettings(c.env, key, {
    name: typeof body?.name === "string" ? body.name : current.tool.name,
    description: typeof body?.description === "string" ? body.description : current.tool.description,
    secrets: body && "secrets" in body ? body.secrets : current.tool.secrets,
    ...(cache ? { cache } : {}),
  });
  if ("error" in saved) return c.json({ error: saved.error }, 400);
  return c.json(saved);
});

app.post("/api/admin/tools/:key/cache/purge", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const purged = await purgeToolCache(c.env, key);
  if (!purged) return c.json({ error: "That tool is not on this deployment." }, 404);
  const tools = await listAdminTools(c.env);
  const tool = tools.find((item) => item.key === key);
  if (!tool) return c.json({ error: "That tool is not on this deployment." }, 404);
  return c.json({ tool });
});

app.get("/api/admin/tools/:key/presets", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const catalog = await loadToolCatalog(c.env);
  const plugin = catalog.tools.find((item) => item.key === key);
  if (!plugin || !presetCapable(catalog.instances.get(key))) {
    return c.json({ error: "This tool does not support presets." }, 404);
  }
  return c.json({ presets: await readToolPresets(c.env, key) });
});

app.put("/api/admin/tools/:key/presets", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const catalog = await loadToolCatalog(c.env);
  const plugin = catalog.tools.find((item) => item.key === key);
  if (!plugin || !presetCapable(catalog.instances.get(key))) {
    return c.json({ error: "This tool does not support presets." }, 404);
  }
  const body = await c.req.json().catch(() => null);
  const read = readToolPresetsInput(body, plugin.parameters);
  if ("error" in read) return c.json({ error: read.error }, 400);
  await writeToolPresets(c.env, key, read.presets);
  return c.json({ presets: read.presets });
});

app.post("/api/admin/tools/:key/test", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const body = await c.req.json<{ input?: unknown; name?: unknown; preset?: unknown }>().catch(() => null);
  if (body && "name" in body && body.name !== undefined && typeof body.name !== "string") {
    return c.json({ error: "Choose a tool." }, 400);
  }
  if (body && "preset" in body && body.preset !== undefined && typeof body.preset !== "string") {
    return c.json({ error: "Choose a preset." }, 400);
  }
  const read = readTestArgs(body?.input);
  if ("error" in read) return c.json({ error: read.error }, 400);
  const name = typeof body?.name === "string" ? body.name : "";
  const preset = typeof body?.preset === "string" ? body.preset : "";
  const result = await testTool(c.env, c.get("user").id, key, read.args, name, preset);
  if ("error" in result) {
    const status = result.error === "That tool is not on this deployment." ? 404 : 400;
    return c.json({ error: result.error }, status);
  }
  return c.json({ output: result.output });
});

app.get("/api/admin/tools/:key/mcp", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const listed = await readMcpServerTools(c.env, key, c.get("user").id);
  if ("error" in listed) {
    const status = listed.error === "That tool is not an MCP server." ? 404 : 400;
    return c.json({ error: listed.error, oauth: listed.oauth }, status);
  }
  return c.json(listed);
});

app.get("/api/connection/:key", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not available." }, 404);
  const user = c.get("user");
  const result = await readConnection(c.env, user, key, c.req.query("appId") ?? "", c.req.query("agentId") ?? "");
  if ("error" in result) return c.json({ error: result.error }, result.status as 400 | 403 | 404);
  return c.json(result);
});

app.post("/api/connection/:key", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not available." }, 404);
  const body = await c.req.json<{ appId?: unknown; agentId?: unknown; returnPath?: unknown }>().catch(() => null);
  const user = c.get("user");
  const result = await startConnection(c.env, user, key, c.req.url, {
    appId: typeof body?.appId === "string" ? body.appId : "",
    agentId: typeof body?.agentId === "string" ? body.agentId : "",
    returnPath: typeof body?.returnPath === "string" ? body.returnPath : "",
  });
  if ("error" in result) return c.json({ error: result.error }, result.status as 400 | 403 | 404);
  return c.json(result);
});

app.post("/api/connection/:key/picker-session", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not available." }, 404);
  const body = await c.req.json<{ appId?: unknown; agentId?: unknown }>().catch(() => null);
  const result = await startPickerSession(
    c.env,
    c.get("user"),
    key,
    typeof body?.appId === "string" ? body.appId : "",
    typeof body?.agentId === "string" ? body.agentId : "",
  );
  if ("error" in result) return c.json({ error: result.error }, result.status as 400 | 403 | 404);
  return c.json(result);
});

app.post("/api/connection/:key/picker-items", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not available." }, 404);
  const body = await c.req.json<{ appId?: unknown; agentId?: unknown; items?: unknown }>().catch(() => null);
  const result = await savePickerItems(
    c.env,
    c.get("user"),
    key,
    typeof body?.appId === "string" ? body.appId : "",
    typeof body?.agentId === "string" ? body.agentId : "",
    body?.items,
  );
  if ("error" in result) return c.json({ error: result.error }, result.status as 400 | 403 | 404);
  return c.json(result);
});

app.delete("/api/connection/:key/picker-items", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not available." }, 404);
  const body = await c.req.json<{ appId?: unknown; agentId?: unknown; fileId?: unknown }>().catch(() => null);
  const result = await removePickerItem(
    c.env,
    c.get("user"),
    key,
    typeof body?.appId === "string" ? body.appId : "",
    typeof body?.agentId === "string" ? body.agentId : "",
    typeof body?.fileId === "string" ? body.fileId : "",
  );
  if ("error" in result) return c.json({ error: result.error }, result.status as 400 | 403 | 404);
  return c.json(result);
});

app.delete("/api/connection/:key", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not available." }, 404);
  const body = await c.req.json<{ appId?: unknown; agentId?: unknown }>().catch(() => null);
  const user = c.get("user");
  const result = await stopConnection(
    c.env,
    user,
    key,
    typeof body?.appId === "string" ? body.appId : "",
    typeof body?.agentId === "string" ? body.agentId : "",
  );
  if ("error" in result) return c.json({ error: result.error }, result.status as 400 | 403 | 404);
  return c.json(result);
});

app.post("/api/admin/tools/:key/oauth", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const started = await beginMcpOauth(c.env, c.get("user").id, key, c.req.url);
  if ("error" in started) {
    const status = started.error === "That tool is not an MCP server." || started.error === "That tool is not on this deployment." ? 404 : 400;
    return c.json({ error: started.error }, status);
  }
  return c.json({ url: started.url });
});

app.delete("/api/admin/tools/:key/oauth", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const cleared = await disconnectMcpOauth(c.env, key, c.get("user").id);
  if ("error" in cleared) {
    const status = cleared.error === "That tool is not an MCP server." || cleared.error === "That tool is not on this deployment." ? 404 : 400;
    return c.json({ error: cleared.error }, status);
  }
  return c.json(cleared);
});

app.post("/api/admin/tools/:key/messages", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const body = await c.req.json<{ content?: unknown; messageId?: unknown }>().catch(() => null);
  const content = body && typeof body.content === "string" ? body.content.trim() : "";
  if (content.length < 1 || content.length > MAX_CRAFTED_MESSAGE) {
    return c.json({ error: `Write a message of ${MAX_CRAFTED_MESSAGE} characters or fewer.` }, 400);
  }
  const edit = editMessageId(body?.messageId);
  if (edit && typeof edit !== "string") return c.json({ error: edit.error }, 400);
  const turned = await replyToolBuilder(c.env, key, content, edit ?? undefined, c.req.raw.signal, c.get("user").id);
  if ("error" in turned) {
    const status = turned.error === "That tool is not on this deployment." ? 404 : 400;
    return c.json({ error: turned.error }, status);
  }
  const saved = (await readCraftedTurn(c.env, key)) ?? (await readFollowupTurn(c.env, key));
  if (!saved) return c.json({ error: "That tool is not on this deployment." }, 404);
  return c.json(saved);
});

app.delete("/api/admin/tools/:key", async (c) => {
  const key = c.req.param("key");
  if (!isToolKey(key)) return c.json({ error: "That tool is not on this deployment." }, 400);
  const deleted = await deleteCraftedTool(c.env, key);
  if ("error" in deleted) {
    const status = deleted.error === "That tool is not on this deployment." ? 404 : 400;
    return c.json({ error: deleted.error }, status);
  }
  return c.json(deleted);
});

function parseSettings(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

app.get("/api/admin/settings", async (c) => {
  return c.json({
    admins: parseAdminEmails(c.env.ADMIN_EMAILS),
    llm: await readLlmPublic(c.env),
    appModel: await readAppModel(c.env),
    agentPrompt: await readStoredAgentPrompt(c.env),
    agentModel: await readAgentModel(c.env),
  });
});

app.put("/api/admin/settings", async (c) => {
  const user = c.get("user");
  const admin = userIsAdmin(c.env, user.email);
  const body = await c.req.json<{
    llm?: unknown;
    appModel?: { provider?: string; model?: string };
    agentPrompt?: string;
    agentModel?: { provider?: string; model?: string };
  }>();
  if (body.llm !== undefined) {
    return c.json({ error: "Model lists are saved in Models." }, 400);
  }
  const neededPages = editSettingsPagesForSettingsPut(body);
  const settingsEditing = await settingsEditingForUser(c.env, user.id, admin);
  if (!neededPages.every((page) => settingsEditing.includes(page))) {
    return c.json({ error: "Editing is not open for this settings page." }, 403);
  }
  if (body.appModel !== undefined) {
    const provider = body.appModel.provider ?? "";
    const model = (body.appModel.model ?? "").trim();
    if (!isLlmProviderId(provider) || !model) {
      return c.json({ error: "Choose a model from the ones this deployment offers." }, 400);
    }
    const error = await writeAppModel(c.env, { provider, model });
    if (error) return c.json({ error }, 400);
  }
  if (body.agentModel !== undefined) {
    const provider = body.agentModel.provider ?? "";
    const model = (body.agentModel.model ?? "").trim();
    if (!isLlmProviderId(provider) || !model) {
      return c.json({ error: "Choose a model from the ones this deployment offers." }, 400);
    }
    const error = await writeAgentModel(c.env, { provider, model });
    if (error) return c.json({ error }, 400);
  }
  if (body.agentPrompt !== undefined) {
    if (typeof body.agentPrompt !== "string") {
      return c.json({ error: "Write a prompt for new agents." }, 400);
    }
    const error = await writeAgentPrompt(c.env, body.agentPrompt);
    if (error) return c.json({ error }, 400);
  }
  return c.json({
    llm: await readLlmPublic(c.env),
    appModel: await readAppModel(c.env),
    agentPrompt: await readStoredAgentPrompt(c.env),
    agentModel: await readAgentModel(c.env),
  });
});

function isUpload(value: unknown): value is Blob {
  return (
    typeof value === "object" &&
    value !== null &&
    "arrayBuffer" in value &&
    typeof value.arrayBuffer === "function"
  );
}

export { PlatformAgent } from "./agents/agent";
export { AgentTurnGate } from "./agents/agent-turn-gate";
export { ToolOutbound } from "./tools/tool-outbound";
export { TurnWorkflow } from "./agents/turn-workflow";
export { JobWorkflow } from "./workflows/job-workflow";

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx);
  },
  scheduled(controller: { scheduledTime: number }, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(Promise.all([
      runDueToolSchedules(env, new Date(controller.scheduledTime)),
      runDueWorkflowSchedules(env, new Date(controller.scheduledTime)),
    ]));
  },
};
