import assert from "node:assert/strict";
import test from "node:test";
import { buildMcpCatalog, type McpAgentSource, type McpToolSource } from "./mcp-catalog.ts";
import { consentPage, continuePage, escapeHtml } from "./mcp-page.ts";
import {
  authorizationServerMetadata,
  canonicalResource,
  deploymentOrigin,
  grantedScope,
  pkceMatches,
  protectedResourceMetadata,
  authorizeResumePath,
  readAuthorizeQuery,
  readClientRegistration,
  readGrantCookie,
  redirectUriError,
  resourceMatches,
  safeAuthorizePath,
  writeGrantCookie,
  wwwAuthenticate,
} from "./mcp-oauth.ts";

const weather: McpToolSource = {
  key: "current_datetime",
  name: "Current DateTime",
  description: "Returns the current time.",
  parameters: { type: "object", properties: {}, required: [] },
  mcpEnabled: true,
};

function agent(overrides: Partial<McpAgentSource> = {}): McpAgentSource {
  return {
    id: "agent-1",
    name: "Notes",
    instructions: "Keep the notes short.",
    ...overrides,
  };
}

test("the deployment origin is the request origin on https and loopback", () => {
  assert.equal(deploymentOrigin("https://intx.example.workers.dev/mcp"), "https://intx.example.workers.dev");
  assert.equal(deploymentOrigin("http://localhost:5173/authorize"), "http://localhost:5173");
  assert.equal(deploymentOrigin("http://203.0.113.5/mcp"), null);
});

test("a resource matches this deployment's MCP address", () => {
  const origin = "https://intx.example.workers.dev";
  assert.equal(resourceMatches(origin, null), true);
  assert.equal(resourceMatches(origin, "https://INTX.example.workers.dev/mcp/"), true);
  assert.equal(resourceMatches(origin, "https://intx.example.workers.dev/other"), false);
  assert.equal(canonicalResource("https://intx.example.workers.dev/mcp"), "https://intx.example.workers.dev/mcp");
});

test("metadata names the same origin as the authorization server", () => {
  const origin = "http://localhost:5173";
  const resource = protectedResourceMetadata(origin);
  const server = authorizationServerMetadata(origin);
  assert.equal(resource.resource, "http://localhost:5173/mcp");
  assert.deepEqual(resource.authorization_servers, [origin]);
  assert.equal(server.issuer, origin);
  assert.equal(server.authorization_endpoint, "http://localhost:5173/authorize");
  assert.equal(server.code_challenge_methods_supported[0], "S256");
  assert.match(wwwAuthenticate(origin, false), /resource_metadata="http:\/\/localhost:5173\/.well-known\/oauth-protected-resource\/mcp"/);
  assert.match(wwwAuthenticate(origin, true), /error="invalid_token"/);
});

test("S256 PKCE matches the RFC test vector", async () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
  assert.equal(await pkceMatches(verifier, challenge), true);
  assert.equal(await pkceMatches(`${verifier}x`, challenge), false);
  assert.equal(await pkceMatches("short", challenge), false);
});

test("redirect URIs stay on https, loopback, or a private app scheme", () => {
  assert.equal(redirectUriError("https://claude.ai/api/mcp/auth_callback"), null);
  assert.equal(redirectUriError("http://localhost:8787/callback"), null);
  assert.equal(redirectUriError("cursor://anysphere.cursor-mcp/oauth/callback"), null);
  assert.equal(redirectUriError("http://203.0.113.5/callback"), "Use an https redirect URI.");
  assert.equal(redirectUriError("javascript:alert(1)"), "Use an https redirect URI.");
  assert.equal(redirectUriError("https://user:pass@claude.ai/callback"), "Use an https redirect URI.");
  assert.equal(redirectUriError("https://claude.ai/callback#code"), "Use an https redirect URI.");
});

test("client registration keeps a public client", () => {
  const accepted = readClientRegistration({
    client_name: " Claude ",
    redirect_uris: ["https://claude.ai/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback"],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  });
  assert.deepEqual(accepted, {
    name: "Claude",
    redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
  });
  assert.equal("error" in readClientRegistration({ token_endpoint_auth_method: "client_secret_basic" }), true);
  assert.equal("error" in readClientRegistration({ redirect_uris: ["javascript:alert(1)"] }), true);
});

test("an authorize query requires a code response and S256", () => {
  const query = readAuthorizeQuery(
    "?response_type=code&client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcallback&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=xyz&scope=intx",
  );
  assert.equal("error" in query, false);
  const scope = grantedScope("intx intx");
  assert.equal("scope" in scope ? scope.scope : "", "intx");
  assert.equal("error" in grantedScope("drive"), true);
  assert.equal("error" in readAuthorizeQuery("?response_type=token&client_id=abc"), true);
});

test("the consent cookie round-trips the authorize query", () => {
  const query = "response_type=code&client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb";
  const packed = writeGrantCookie("csrf-token-value", query);
  assert.deepEqual(readGrantCookie(packed), { csrf: "csrf-token-value", query });
  assert.equal(readGrantCookie("nope"), null);
});

test("the Google return path is a short resume id", () => {
  const id = "a".repeat(32);
  assert.equal(authorizeResumePath(id), `/authorize?rid=${id}`);
  assert.equal(safeAuthorizePath(`/authorize?rid=${id}`), `/authorize?rid=${id}`);
  assert.equal(safeAuthorizePath("/authorize?client_id=abc"), null);
  assert.equal(safeAuthorizePath(`https://evil.example/authorize?rid=${id}`), null);
  assert.equal(safeAuthorizePath("//evil.example"), null);
  assert.equal(safeAuthorizePath(`/authorize?rid=${id}\nSet-Cookie`), null);
});

test("a long OAuth state is accepted", () => {
  const state = "s".repeat(3000);
  const query = readAuthorizeQuery(
    `?response_type=code&client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcallback&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=${state}`,
  );
  assert.equal("error" in query, false);
});

test("the consent page escapes the client name", () => {
  const page = consentPage({
    email: "a@example.com",
    clientName: '<img src=x onerror="alert(1)">',
    redirectLabel: "claude.ai",
    csrf: "csrf",
  });
  assert.equal(page.includes("<img"), false);
  assert.match(page, /&lt;img/);
  assert.match(page, /a@example.com/);
  assert.equal(escapeHtml(`"'&`), "&quot;&#039;&amp;");
});

test("the return page keeps the client address and escapes it", () => {
  const page = continuePage("https://www.cursor.com/callback?code=abc&state=a<b");
  assert.match(page, /http-equiv="refresh"/);
  assert.match(page, /https:\/\/www\.cursor\.com\/callback\?code=abc&amp;state=a&lt;b/);
  assert.equal(page.includes("a<b"), false);
});

test("the catalog lists tools and agents by name", () => {
  const catalog = buildMcpCatalog(
    [
      weather,
      {
        key: "t3f2a1b0c9d8e7f6a5b4",
        name: "Dropbox",
        description: "Reads files.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: true,
      },
      {
        key: "t9c8b7a6d5e4f3019283",
        name: "Dropbox",
        description: "Reads the other account.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: true,
      },
      {
        key: "t111aaaabbbbccccdddd",
        name: "GitHub: Search code",
        description: "Searches code.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: true,
      },
      {
        key: "lookup_notes",
        name: "Lookup",
        description: "Looks up notes.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: false,
      },
      {
        key: "intx_store",
        name: "INTx Store",
        description: "Stores JSON.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: true,
      },
      {
        key: "intx_agents",
        name: "INTx Agents",
        description: "Runs agents.",
        parameters: { type: "object", properties: {}, required: [] },
        mcpEnabled: true,
      },
    ],
    [
      agent(),
      agent({
        id: "agent-2",
        name: "Notes",
        instructions: "Review the notes.",
      }),
    ],
  );
  assert.deepEqual(
    catalog.map((tool) => tool.name),
    ["current_datetime", "dropbox", "dropbox_t9c8b7a6", "github_search_code", "notes", "notes_agent2"],
  );
  assert.equal(catalog[0]?.title, "Current DateTime");
  assert.deepEqual(catalog.find((tool) => tool.name === "dropbox")?.call, {
    kind: "tool",
    key: "t3f2a1b0c9d8e7f6a5b4",
  });
  assert.equal(catalog[4]?.parameters.properties.input?.type, "string");
  assert.equal(catalog[5]?.description.startsWith("Review the notes."), true);
  assert.deepEqual(catalog[5]?.call, { kind: "agent", agentId: "agent-2" });
});
