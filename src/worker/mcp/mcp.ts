import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createMcpHandler } from "agents/mcp/server";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { getSessionUser, type AppEnv } from "../auth/auth";
import { callMcpTool, listMcpAgents, listMcpWorkflows } from "./mcp-call";
import { registerAgentBuilderTools } from "./mcp-agent-builder";
import { registerAppBuilderTools } from "./mcp-app-builder";
import { registerPlatformBuilderTools } from "./mcp-platform-builder";
import { registerToolBuilderTools } from "./mcp-tool-builder";
import { registerWorkflowBuilderTools } from "./mcp-workflow-builder";
import { buildMcpCatalog, zodParameters, type McpAgentRow, type McpToolView } from "./mcp-catalog";
import { consentPage, continuePage, messagePage } from "./mcp-page";
import {
  authorizationServerMetadata,
  deploymentOrigin,
  exchangeAuthorizationCode,
  MCP_GRANT_COOKIE,
  MCP_NEXT_COOKIE,
  protectedResourceMetadata,
  authorizeResumePath,
  deleteOauthRequest,
  readAuthorizeQuery,
  readClientRegistration,
  readMcpClient,
  readOauthRequest,
  saveOauthRequest,
  redirectLabel,
  redirectWith,
  refreshMcpGrant,
  registerMcpClient,
  resourceMatches,
  revokeMcpToken,
  saveAuthorizationCode,
  userIdForAccessToken,
  wwwAuthenticate,
} from "./mcp-oauth";
import { discoveryResponse, prepareDiscoveryRequest } from "./mcp-discovery";
import { listMcpTools } from "../tools/tools";
import { bearerToken } from "../triggers/triggers";

const PAGE_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

type AppContext = Context<AppEnv>;

export function mountMcpRoutes(app: Hono<AppEnv>) {
  app.get("/.well-known/oauth-protected-resource", (c) => metadata(c.req.url, protectedResourceMetadata));
  app.get("/.well-known/oauth-protected-resource/mcp", (c) => metadata(c.req.url, protectedResourceMetadata));
  app.get("/.well-known/oauth-authorization-server", (c) => metadata(c.req.url, authorizationServerMetadata));
  app.get("/.well-known/oauth-authorization-server/mcp", (c) => metadata(c.req.url, authorizationServerMetadata));

  app.options("/oauth/register", () => cors(new Response(null, { status: 204 })));
  app.post("/oauth/register", (c) => registerClient(c.env, c.req.raw));
  app.options("/oauth/token", () => cors(new Response(null, { status: 204 })));
  app.post("/oauth/token", (c) => issueToken(c.env, c.req.raw));
  app.options("/oauth/revoke", () => cors(new Response(null, { status: 204 })));
  app.post("/oauth/revoke", (c) => revoke(c.env, c.req.raw));

  app.get("/authorize", (c) => authorizeGet(c));
  app.post("/authorize", (c) => authorizePost(c));
  app.all("/mcp", (c) => mcp(c));
}

async function authorizeGet(c: AppContext) {
  const origin = deploymentOrigin(c.req.url);
  if (!origin) return message(c, 400, "Use https", "Open this deployment over https.");
  const url = new URL(c.req.url);
  const loaded = await loadAuthorizeQuery(c.env, url);
  if ("error" in loaded) return message(c, 400, "Connection incomplete", loaded.error);
  const query = readAuthorizeQuery(loaded.query);
  if ("error" in query) return message(c, 400, "Connection incomplete", query.error);
  if (!resourceMatches(origin, query.resource)) {
    return message(c, 400, "Connection incomplete", "The client asked for a different resource.");
  }
  const client = await readMcpClient(c.env, query.clientId);
  if (!client || !client.redirectUris.includes(query.redirectUri)) {
    return message(c, 400, "Unknown client", "This client is not registered with this deployment.");
  }
  const resume = authorizeResumePath(loaded.id);
  if (!resume) return message(c, 400, "Connection incomplete", "Start the connection from the client again.");
  setCookie(c, MCP_GRANT_COOKIE, loaded.id, cookieOptions(c, 600));
  const user = await getSessionUser(c);
  if (!user) {
    rememberNext(c, resume);
    return c.redirect("/auth/login");
  }
  return c.html(
    consentPage({
      email: user.email,
      clientName: client.name,
      redirectLabel: redirectLabel(query.redirectUri),
      csrf: loaded.csrf,
    }),
    200,
    PAGE_HEADERS,
  );
}

async function authorizePost(c: AppContext) {
  const origin = deploymentOrigin(c.req.url);
  if (!origin) return message(c, 400, "Use https", "Open this deployment over https.");
  const user = await getSessionUser(c);
  if (!user) return c.redirect("/auth/login");
  const body = await c.req.parseBody().catch(() => ({}));
  const sent = field(body, "csrf");
  const decision = field(body, "decision");
  const requestId = getCookie(c, MCP_GRANT_COOKIE) ?? "";
  const saved = requestId ? await readOauthRequest(c.env, requestId) : null;
  if (!saved || !timingSafeEqual(saved.csrf, sent)) {
    return message(c, 400, "Connection incomplete", "Start the connection from the client again.");
  }
  await deleteOauthRequest(c.env, requestId);
  deleteCookie(c, MCP_GRANT_COOKIE, { path: "/" });
  deleteCookie(c, MCP_NEXT_COOKIE, { path: "/" });
  const query = readAuthorizeQuery(saved.query);
  if ("error" in query) return message(c, 400, "Connection incomplete", query.error);
  const client = await readMcpClient(c.env, query.clientId);
  if (!client || !client.redirectUris.includes(query.redirectUri) || !resourceMatches(origin, query.resource)) {
    return message(c, 400, "Unknown client", "This client is not registered with this deployment.");
  }
  if (decision !== "allow") {
    return continueTo(c, redirectWith(query.redirectUri, { error: "access_denied", state: query.state }));
  }
  const code = await saveAuthorizationCode(c.env, {
    clientId: client.id,
    userId: user.id,
    redirectUri: query.redirectUri,
    challenge: query.challenge,
  });
  return continueTo(c, redirectWith(query.redirectUri, { code, state: query.state }));
}

async function loadAuthorizeQuery(
  env: Env,
  url: URL,
): Promise<{ id: string; csrf: string; query: string } | { error: string }> {
  if (url.searchParams.has("response_type")) {
    const query = url.search.startsWith("?") ? url.search.slice(1) : url.search;
    if (query.length > 12_000) return { error: "The connection request is too long." };
    const parsed = readAuthorizeQuery(query);
    if ("error" in parsed) return parsed;
    try {
      return { ...(await saveOauthRequest(env, query)), query };
    } catch {
      return { error: "Apply the database migrations, then start the connection again." };
    }
  }
  const id = url.searchParams.get("rid") ?? "";
  try {
    const saved = await readOauthRequest(env, id);
    if (!saved) return { error: "Start the connection from the client again." };
    return { id, csrf: saved.csrf, query: saved.query };
  } catch {
    return { error: "Apply the database migrations, then start the connection again." };
  }
}

async function mcp(c: AppContext) {
  const origin = deploymentOrigin(c.req.url);
  if (!origin) return c.json({ error: "Use https." }, 400);
  const request = await prepareDiscoveryRequest(c.req.raw);
  if (request.method === "OPTIONS") {
    const handler = createMcpHandler(() => new McpServer({ name: "INTx", version: "1.0.0" }), { route: "/mcp" });
    return discoveryResponse(await handler.fetch(request));
  }
  const token = bearerToken(c.req.header("authorization"));
  const userId = token ? await userIdForAccessToken(c.env, token) : null;
  if (!userId) return unauthorized(origin, Boolean(token));
  const handler = createMcpHandler(() => serverFor(c.env, userId), { route: "/mcp" });
  return discoveryResponse(await handler.fetch(request));
}

async function serverFor(env: Env, userId: string) {
  const server = new McpServer({ name: "INTx", version: "1.0.0" });
  await registerAppBuilderTools(server, env, userId);
  await registerWorkflowBuilderTools(server, env, userId);
  await registerAgentBuilderTools(server, env, userId);
  await registerToolBuilderTools(server, env, userId);
  await registerPlatformBuilderTools(server, env, userId);
  const catalog = await loadCatalog(env, userId);
  for (const tool of catalog) addTool(server, env, userId, tool);
  return server;
}

function addTool(server: McpServer, env: Env, userId: string, tool: McpToolView) {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema:
        tool.call.kind === "workflow" && Object.keys(tool.parameters.properties).length === 0
          ? z.object({}).catchall(z.any())
          : zodParameters(tool.parameters),
    },
    async (args) => {
      try {
        const text = await callMcpTool(env, userId, tool.call, argsRecord(args));
        return { content: [{ type: "text" as const, text }] };
      } catch (error) {
        const text = error instanceof Error ? error.message : "The call failed.";
        return { isError: true, content: [{ type: "text" as const, text: text.slice(0, 2000) }] };
      }
    },
  );
}

async function loadCatalog(env: Env, userId: string) {
  const [tools, agents, workflows] = await Promise.all([
    listMcpTools(env, userId),
    listMcpAgents(env, userId),
    listMcpWorkflows(env, userId),
  ]);
  return buildMcpCatalog(
    tools.map((tool) => ({
      key: tool.key,
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      mcpEnabled: true,
    })),
    agents.map(agentSource),
    workflows,
  );
}

function agentSource(row: McpAgentRow) {
  return {
    id: row.id,
    name: row.name,
    instructions: row.instructions,
  };
}

async function registerClient(env: Env, request: Request): Promise<Response> {
  const origin = deploymentOrigin(request.url);
  if (!origin) return oauthError("invalid_request", "Use https.", 400);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return oauthError("invalid_client_metadata", "Send the client registration as JSON.", 400);
  }
  const registration = readClientRegistration(body);
  if ("error" in registration) return oauthError("invalid_client_metadata", registration.error, 400);
  const client = await registerMcpClient(env, registration);
  if ("error" in client) return oauthError("invalid_client_metadata", client.error, 400);
  return cors(
    Response.json(
      {
        client_id: client.id,
        client_name: client.name,
        redirect_uris: client.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    ),
  );
}

async function issueToken(env: Env, request: Request): Promise<Response> {
  const origin = deploymentOrigin(request.url);
  if (!origin) return oauthError("invalid_request", "Use https.", 400);
  const params = await readForm(request);
  if (!resourceMatches(origin, params.get("resource"))) {
    return oauthError("invalid_target", "Ask for this deployment's MCP resource.", 400);
  }
  const clientId = params.get("client_id")?.trim() ?? "";
  const client = clientId ? await readMcpClient(env, clientId) : null;
  if (!client) return oauthError("invalid_client", "This client is not registered.", 401);
  const grantType = params.get("grant_type");
  if (grantType === "authorization_code") {
    const issued = await exchangeAuthorizationCode(env, {
      code: params.get("code")?.trim() ?? "",
      clientId,
      redirectUri: params.get("redirect_uri")?.trim() ?? "",
      verifier: params.get("code_verifier")?.trim() ?? "",
    });
    if ("error" in issued) return oauthError("invalid_grant", issued.error, 400);
    return tokenResponse(issued);
  }
  if (grantType === "refresh_token") {
    const issued = await refreshMcpGrant(env, {
      refreshToken: params.get("refresh_token")?.trim() ?? "",
      clientId,
    });
    if ("error" in issued) return oauthError("invalid_grant", issued.error, 400);
    return tokenResponse(issued);
  }
  return oauthError("unsupported_grant_type", "Use an authorization code or a refresh token.", 400);
}

async function revoke(env: Env, request: Request): Promise<Response> {
  const origin = deploymentOrigin(request.url);
  if (!origin) return oauthError("invalid_request", "Use https.", 400);
  const params = await readForm(request);
  const tokenValue = params.get("token")?.trim() ?? "";
  if (tokenValue) await revokeMcpToken(env, tokenValue);
  return cors(new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } }));
}

function tokenResponse(issued: { accessToken: string; refreshToken: string; expiresIn: number }): Response {
  return cors(
    Response.json(
      {
        access_token: issued.accessToken,
        token_type: "Bearer",
        expires_in: issued.expiresIn,
        refresh_token: issued.refreshToken,
        scope: "intx",
      },
      { headers: { "Cache-Control": "no-store" } },
    ),
  );
}

function metadata(requestUrl: string, build: (origin: string) => unknown): Response {
  const origin = deploymentOrigin(requestUrl);
  if (!origin) return Response.json({ error: "Use https." }, { status: 400 });
  return cors(Response.json(build(origin), { headers: { "Cache-Control": "public, max-age=300" } }));
}

function unauthorized(origin: string, invalid: boolean): Response {
  return cors(
    Response.json(
      { error: "invalid_token", error_description: "Sign in to use this deployment." },
      { status: 401, headers: { "WWW-Authenticate": wwwAuthenticate(origin, invalid), "Cache-Control": "no-store" } },
    ),
  );
}

function oauthError(error: string, description: string, status: number): Response {
  return cors(
    Response.json(
      { error, error_description: description },
      { status, headers: { "Cache-Control": "no-store" } },
    ),
  );
}

function cors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization");
  headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function message(c: AppContext, status: 400, title: string, text: string) {
  return c.html(messagePage(title, text), status, PAGE_HEADERS);
}

function continueTo(c: AppContext, target: string) {
  return c.html(continuePage(target), 200, { ...PAGE_HEADERS, "Cache-Control": "no-store" });
}

function rememberNext(c: AppContext, next: string) {
  setCookie(c, MCP_NEXT_COOKIE, next, cookieOptions(c, 600));
}

function cookieOptions(c: AppContext, maxAge: number) {
  return {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax" as const,
    path: "/",
    maxAge,
  };
}

function field(body: unknown, name: string): string {
  if (!body || typeof body !== "object" || !(name in body)) return "";
  const value = (body as Record<string, unknown>)[name];
  return typeof value === "string" ? value : "";
}

async function readForm(request: Request): Promise<URLSearchParams> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await request.json().catch(() => null)) as unknown;
    const params = new URLSearchParams();
    if (body && typeof body === "object" && !Array.isArray(body)) {
      for (const [key, value] of Object.entries(body)) {
        if (typeof value === "string") params.set(key, value);
      }
    }
    return params;
  }
  return new URLSearchParams(await request.text());
}

function argsRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}
