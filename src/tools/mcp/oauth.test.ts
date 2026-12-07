import assert from "node:assert/strict";
import test from "node:test";
import {
  authorizationRequest,
  authorizationServerMetadataUrls,
  canonicalUrl,
  challengeScope,
  clientRegistrationPlan,
  createPkce,
  mcpClientDocument,
  metadataCandidates,
  oauthScope,
  readAuthorizationServer,
  readProtectedResource,
  readRegistration,
  oauthTokenErrorMessage,
  readToken,
  resourceMetadataUrl,
  sanitizeOauthDetail,
  toolsReturnPath,
} from "./oauth.ts";

const SERVER = "https://mcp.firecrawl.dev/v2/mcp-oauth";
const HEADER =
  'Bearer resource_metadata="https://mcp.firecrawl.dev/.well-known/oauth-protected-resource/v2/mcp-oauth", error="invalid_token", error_description="Firecrawl credentials required: OAuth access token (Authorization: Bearer fco_example) or API key"';

test("discovery uses the protected resource header, then the well-known paths", () => {
  assert.equal(
    resourceMetadataUrl(HEADER),
    "https://mcp.firecrawl.dev/.well-known/oauth-protected-resource/v2/mcp-oauth",
  );
  assert.equal(challengeScope(HEADER), null);
  assert.deepEqual(metadataCandidates(SERVER, HEADER), {
    urls: ["https://mcp.firecrawl.dev/.well-known/oauth-protected-resource/v2/mcp-oauth"],
  });
  assert.deepEqual(metadataCandidates(SERVER, null), {
    urls: [
      "https://mcp.firecrawl.dev/.well-known/oauth-protected-resource/v2/mcp-oauth",
      "https://mcp.firecrawl.dev/.well-known/oauth-protected-resource",
    ],
  });
  assert.equal(
    metadataCandidates(SERVER, 'Bearer resource_metadata="https://evil.example/meta"').error,
    "The MCP server did not describe its sign-in.",
  );
  assert.deepEqual(authorizationServerMetadataUrls("https://www.firecrawl.dev"), [
    "https://www.firecrawl.dev/.well-known/oauth-authorization-server",
    "https://www.firecrawl.dev/.well-known/openid-configuration",
  ]);
  assert.deepEqual(authorizationServerMetadataUrls("https://auth.example.com/tenant1"), [
    "https://auth.example.com/.well-known/oauth-authorization-server/tenant1",
    "https://auth.example.com/.well-known/openid-configuration/tenant1",
    "https://auth.example.com/tenant1/.well-known/openid-configuration",
  ]);
});

test("a quoted challenge parameter can contain a comma", () => {
  const header = 'Bearer error_description="a, b", scope="files:read"';
  assert.equal(challengeScope(header), "files:read");
});

test("protected resource metadata must name this server and an authorization server", () => {
  const read = readProtectedResource(
    {
      resource: "https://mcp.firecrawl.dev/v2/mcp-oauth",
      authorization_servers: ["https://www.firecrawl.dev"],
      scopes_supported: ["firecrawl:global"],
    },
    SERVER,
  );
  assert.deepEqual(read, {
    resource: "https://mcp.firecrawl.dev/v2/mcp-oauth",
    authorizationServer: "https://www.firecrawl.dev",
    scopes: ["firecrawl:global"],
  });
  assert.equal(readProtectedResource({ resource: "https://evil.example/mcp", authorization_servers: ["https://evil.example"] }, SERVER).error, "This server described a different address.");
  assert.equal(canonicalUrl("https://mcp.firecrawl.dev/v2/mcp-oauth/"), "https://mcp.firecrawl.dev/v2/mcp-oauth");
});

test("authorization server metadata must offer S256 and same-origin endpoints", () => {
  const read = readAuthorizationServer(
    {
      issuer: "https://www.firecrawl.dev",
      authorization_endpoint: "https://www.firecrawl.dev/api/oauth/authorize",
      token_endpoint: "https://www.firecrawl.dev/api/oauth/token",
      registration_endpoint: "https://www.firecrawl.dev/api/oauth/register",
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
      scopes_supported: ["firecrawl:global", "offline_access"],
    },
    "https://www.firecrawl.dev",
  );
  assert.equal("error" in read, false);
  if ("error" in read) return;
  assert.equal(read.authorizationEndpoint, "https://www.firecrawl.dev/api/oauth/authorize");
  assert.equal(read.clientIdMetadata, true);
  assert.equal(
    readAuthorizationServer(
      {
        issuer: "https://www.firecrawl.dev",
        authorization_endpoint: "https://www.firecrawl.dev/api/oauth/authorize",
        token_endpoint: "https://www.firecrawl.dev/api/oauth/token",
        code_challenge_methods_supported: ["plain"],
      },
      "https://www.firecrawl.dev",
    ).error,
    "This server does not support PKCE.",
  );
  const offOriginToken = readAuthorizationServer(
    {
      issuer: "https://www.firecrawl.dev",
      authorization_endpoint: "https://www.firecrawl.dev/api/oauth/authorize",
      token_endpoint: "http://127.0.0.1/token",
      code_challenge_methods_supported: ["S256"],
    },
    "https://www.firecrawl.dev",
  );
  assert.equal(offOriginToken.error, "The sign-in server did not describe itself.");
  const xApi = readAuthorizationServer(
    {
      issuer: "https://api.x.com",
      authorization_endpoint: "https://x.com/i/oauth2/authorize",
      token_endpoint: "https://api.x.com/2/oauth2/token",
      code_challenge_methods_supported: ["S256"],
    },
    "https://api.x.com",
  );
  assert.equal("error" in xApi, false);
  if ("error" in xApi) return;
  assert.equal(xApi.authorizationEndpoint, "https://x.com/i/oauth2/authorize");
});

test("scope keeps the challenge and adds offline access when the server offers it", () => {
  assert.equal(oauthScope("files:read", ["other"], ["files:read", "offline_access"]), "files:read offline_access");
  assert.equal(oauthScope(null, ["firecrawl:global"], ["firecrawl:global", "offline_access"]), "firecrawl:global offline_access");
  assert.equal(oauthScope(null, ["firecrawl:global"], ["firecrawl:global"]), "firecrawl:global");
  assert.equal(clientRegistrationPlan("https://intx.example", { clientIdMetadata: true, registrationEndpoint: "https://www.firecrawl.dev/register" }), "metadata");
  assert.equal(clientRegistrationPlan("http://localhost:8787", { clientIdMetadata: true, registrationEndpoint: "https://www.firecrawl.dev/register" }), "dynamic");
  const missing = clientRegistrationPlan("https://intx.example", { clientIdMetadata: false, registrationEndpoint: null });
  assert.equal(
    "error" in missing && missing.error,
    "This server does not register clients automatically. Enter an OAuth client ID in Settings and register this deployment's callback URL on the server.",
  );
});

test("the client document identifies itself by its own URL", () => {
  const document = mcpClientDocument("https://intx.example");
  assert.equal(document.url, "https://intx.example/oauth/mcp-client");
  assert.equal(document.document.client_id, document.url);
  assert.deepEqual(document.document.redirect_uris, ["https://intx.example/oauth/mcp/callback"]);
});

test("registration and token responses do not echo secrets back in errors", () => {
  const secret = "super-secret-value";
  const registered = readRegistration({ client_id: "client-1", redirect_uris: ["https://intx.example/oauth/mcp/callback"] }, "https://intx.example/oauth/mcp/callback");
  assert.deepEqual(registered, { clientId: "client-1", clientSecret: "" });
  const rejected = readRegistration({ error: "invalid_client", client_secret: secret }, "https://intx.example/cb");
  assert.equal(rejected.error?.includes(secret), false);
  const token = readToken({ access_token: "access-token", token_type: "Bearer", expires_in: 3600, refresh_token: "refresh-token" });
  assert.deepEqual(token, { accessToken: "access-token", refreshToken: "refresh-token", expiresIn: 3600 });
  assert.deepEqual(readToken({ access_token: "access-token", token_type: "Bearer", expires_in: 3600 }), {
    accessToken: "access-token",
    refreshToken: "",
    expiresIn: 3600,
  });
  assert.equal(
    oauthTokenErrorMessage({ error: "invalid_grant", error_description: "redirect_uri mismatch" }, 400),
    "The authorization server returned invalid_grant: redirect_uri mismatch",
  );
  assert.equal(sanitizeOauthDetail("ok detail"), "ok detail");
  assert.equal(toolsReturnPath("t0123456789abcdef0123", "failed", "invalid_grant").includes("oauth_detail="), true);
  const bad = readToken({ access_token: `bad\n${secret}`, token_type: "Bearer" });
  assert.equal(bad.error, "The authorization server refused the sign-in.");
  assert.equal(bad.error?.includes(secret), false);
});

test("the authorization request uses PKCE and the resource, and the return path stays on Tools", async () => {
  const pkce = await createPkce();
  assert.equal(pkce.verifier.includes("\n"), false);
  assert.notEqual(pkce.challenge, pkce.verifier);
  const url = authorizationRequest({
    endpoint: "https://www.firecrawl.dev/api/oauth/authorize",
    clientId: "client-1",
    redirectUri: "https://intx.example/oauth/mcp/callback",
    challenge: pkce.challenge,
    state: "state-value",
    resource: "https://mcp.firecrawl.dev/v2/mcp-oauth",
    scope: "firecrawl:global offline_access",
  });
  assert.equal(url?.includes(pkce.verifier), false);
  assert.equal(url?.includes("code_challenge_method=S256"), true);
  assert.equal(url?.includes("resource=https%3A%2F%2Fmcp.firecrawl.dev%2Fv2%2Fmcp-oauth"), true);
  assert.equal(toolsReturnPath("t0123456789abcdef0123", "ok"), "/tools?t=t0123456789abcdef0123");
  assert.equal(toolsReturnPath("t0123456789abcdef0123", "denied"), "/tools?t=t0123456789abcdef0123&oauth=denied");
  assert.equal(toolsReturnPath("../admin", "state"), "/tools?oauth=state");
});
