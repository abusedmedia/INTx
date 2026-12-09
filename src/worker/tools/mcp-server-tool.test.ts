import assert from "node:assert/strict";
import test from "node:test";
import { isSecretName } from "../../tools/instance-settings.ts";
import { mcpCallTool, mcpListTools, packMcpResult } from "../../tools/mcp/client.ts";
import { MCP_SECRET_PREFIX, MCP_SERVER_DESCRIPTION } from "../../tools/mcp/key.ts";
import { assignMcpTools, mcpToolPlugins, parametersFromSchema } from "../../tools/mcp/offer.ts";
import { acceptMcpSettings, mcpAuth, mcpOauthClientId } from "../../tools/mcp/settings.ts";
import { isToolKey } from "../../tools/select.ts";

const INSTANCE = "t0123456789abcdef0123";
const TOKEN = "secret-token-value";

test("an MCP server needs a fixed https URL and an MCP_ secret name", () => {
  assert.equal(acceptMcpSettings({ url: "", token: "" }, "enable").error, "Enter the server URL.");
  assert.equal(acceptMcpSettings({ url: "https://example.com/{id}", token: "" }, "save").error, "The server URL stays fixed.");
  assert.equal("error" in acceptMcpSettings({ url: "http://example.com/mcp", token: "" }, "save"), true);
  const local = acceptMcpSettings(
    { url: "http://127.0.0.1:9/mcp", token: "MCP_APP", oauth_client_id: "", oauth_client_secret: "" },
    "enable",
  );
  assert.deepEqual(local, {
    values: { url: "http://127.0.0.1:9/mcp", token: "MCP_APP", oauth_client_id: "", oauth_client_secret: "", account: "shared" },
  });
  assert.equal(mcpOauthClientId({ MCP_X_CLIENT_ID: "x-oauth-client-id" }, "MCP_X_CLIENT_ID"), "x-oauth-client-id");
  assert.equal(mcpOauthClientId({}, "MCP_X_CLIENT_ID"), "");
  assert.equal(mcpOauthClientId({}, "x-oauth-client-id"), "x-oauth-client-id");
  assert.equal(isSecretName("MCP_APP", MCP_SECRET_PREFIX), true);
  assert.equal(isSecretName("APP", MCP_SECRET_PREFIX), false);
  assert.deepEqual(mcpAuth({ MCP_APP: `Bearer ${TOKEN}` }, { url: "https://example.com/mcp", token: "MCP_APP" }), {
    url: "https://example.com/mcp",
    token: TOKEN,
  });
  assert.equal(mcpAuth({}, { url: "https://example.com/mcp", token: "MCP_APP" }).error, "The MCP secret is not set on the Worker.");
  assert.equal(mcpAuth({ MCP_APP: "bad\ntoken" }, { url: "https://example.com/mcp", token: "MCP_APP" }).error?.includes("bad"), false);
});

test("listed tools become callable names and keep their arguments", () => {
  const parameters = parametersFromSchema({
    type: "object",
    properties: {
      text: { type: "string", description: "The note" },
      count: { type: "integer" },
      "bad name": { type: "string" },
      kind: { type: "string", enum: ["a", "b"] },
    },
    required: ["text", "missing"],
  });
  assert.equal(parameters.properties.text?.type, "string");
  assert.equal(parameters.properties.count?.type, "number");
  assert.equal("bad name" in parameters.properties, false);
  assert.deepEqual(parameters.required, ["text"]);
  assert.match(parameters.properties.kind?.description ?? "", /One of: a, b/);

  const assigned = assignMcpTools(INSTANCE, [
    { name: "add-note", title: "Add note", description: "Append a note", inputSchema: parameters },
    { name: "add_note", title: "Add note again", description: "", inputSchema: {} },
  ]);
  const byRemote = new Map(assigned.map((tool) => [tool.remoteName, tool.key]));
  assert.notEqual(byRemote.get("add-note"), byRemote.get("add_note"));
  assert.equal([...byRemote.values()].every((key) => isToolKey(key ?? "")), true);
  assert.equal(assigned[0]?.remoteName === "add-note" || assigned[1]?.remoteName === "add-note", true);

  let called = "";
  const plugins = mcpToolPlugins(INSTANCE, "Notes", MCP_SERVER_DESCRIPTION, assignedToRemote(assigned), async (name) => {
    called = name;
    return "{}";
  });
  const note = plugins.find((plugin) => plugin.description.startsWith("add-note:"));
  assert.equal(note?.name, "Notes: Add note");
  void note?.run({ text: "hi" }, undefined as never);
  assert.equal(called, "add-note");
  const noted = mcpToolPlugins(INSTANCE, "Notes", "Use for notes.", assignedToRemote(assigned.slice(0, 1)), async () => "{}");
  assert.match(noted[0]?.description ?? "", /^Use for notes\./);
});

test("an agent call drops blank lists and turns string scalars into the schema types", async () => {
  const inputSchema = {
    type: "object",
    properties: {
      query: { type: "string" },
      max_results: { type: "integer" },
      include_images: { type: "boolean" },
      include_domains: { anyOf: [{ type: "array", items: { type: "string" } }, { type: "null" }] },
      exclude_domains: { type: "array", items: { type: "string" } },
      country: { type: "string" },
      exact_match: { type: "boolean" },
    },
    required: ["query"],
  };
  const parameters = parametersFromSchema(inputSchema);
  assert.equal(parameters.properties.include_domains?.type, "array");
  assert.equal(parameters.properties.max_results?.type, "number");

  let seen: Record<string, unknown> = {};
  const plugins = mcpToolPlugins(INSTANCE, "Tavily", MCP_SERVER_DESCRIPTION, [
    { name: "tavily_search", title: "Search", description: "Search", inputSchema },
  ], async (_name, args) => {
    seen = args;
    return "{}";
  });
  await plugins[0]?.run(
    {
      query: "ETF tracking difference",
      max_results: "8",
      include_images: "false",
      include_domains: "",
      exclude_domains: '["example.com"]',
      country: "",
      exact_match: "",
      note: "kept",
    },
    undefined as never,
  );
  assert.deepEqual(seen, {
    query: "ETF tracking difference",
    max_results: 8,
    include_images: false,
    exclude_domains: ["example.com"],
    note: "kept",
  });

  await plugins[0]?.run({ query: "ETF", include_domains: "example.com" }, undefined as never);
  assert.deepEqual(seen.include_domains, ["example.com"]);
});

test("the client lists tools over JSON and SSE and calls one without leaking the token", async () => {
  const seen: { url: string; authorization: string | null; session: string | null; version: string | null }[] = [];
  const listed = await mcpListTools({ url: "https://example.com/mcp", token: TOKEN }, async (url, init) => {
    const headers = new Headers(init.headers);
    const body = JSON.parse(String(init.body)) as { id?: number; method?: string; params?: { protocolVersion?: string } };
    seen.push({
      url,
      authorization: headers.get("authorization"),
      session: headers.get("mcp-session-id"),
      version: headers.get("mcp-protocol-version"),
    });
    if (body.method === "initialize" && body.params?.protocolVersion === "2025-06-18") {
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        error: { code: -32602, message: "Unsupported protocol version" },
      });
    }
    if (body.method === "initialize") {
      return Response.json(
        { jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26" } },
        { headers: { "mcp-session-id": "session-1" } },
      );
    }
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id: body.id,
      result: {
        tools: [
          {
            name: "add-note",
            title: "Add note",
            description: "Append a note",
            inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
          },
        ],
      },
    });
    return new Response(`event: message\ndata: ${payload}\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  assert.equal("error" in listed, false);
  if ("error" in listed) return;
  assert.equal(listed.tools[0]?.name, "add-note");
  assert.equal(seen[0]?.version, "2025-06-18");
  assert.equal(seen.at(-1)?.session, "session-1");
  assert.equal(seen.every((call) => call.authorization === `Bearer ${TOKEN}`), true);
  assert.equal(seen.every((call) => call.url === "https://example.com/mcp"), true);

  const output = await mcpCallTool({ url: "https://example.com/mcp", token: TOKEN }, "add-note", { text: "hi" }, async () => {
    throw new Error(`connect failed ${TOKEN} https://example.com/mcp`);
  });
  assert.equal(output.includes(TOKEN), false);
  assert.equal(output.includes("example.com"), false);
  assert.match(output, /could not be reached/);

  const timedOut = await mcpCallTool({ url: "https://example.com/mcp", token: TOKEN }, "research", { input: "q" }, async () => {
    throw new DOMException(`The operation was aborted due to timeout ${TOKEN}`, "TimeoutError");
  });
  assert.equal(timedOut.includes(TOKEN), false);
  assert.match(timedOut, /did not respond in time/);
  assert.doesNotMatch(timedOut, /could not be reached/);

  const packed = packMcpResult(
    { content: [{ type: "text", text: `ok ${TOKEN}` }, { type: "image", data: "aaaa" }], isError: true },
    TOKEN,
  );
  assert.equal(packed.includes(TOKEN), false);
  assert.equal(packed.includes("aaaa"), false);
  assert.match(packed, /isError/);

  const kept = packMcpResult({ content: [{ type: "text", text: "a".repeat(9_000) }] }, "");
  assert.equal(kept.includes("too long"), false);
  assert.equal(kept.includes("a".repeat(9_000)), true);
  const fitted = packMcpResult({ content: [{ type: "text", text: "b".repeat(30_000) }] }, "");
  assert.equal(fitted.includes("too long"), false);
  assert.equal(fitted.length <= 20_000, true);
});

test("a tool call waits longer than the handshake", async () => {
  const original = AbortSignal.timeout;
  const seen: number[] = [];
  AbortSignal.timeout = (ms: number) => {
    seen.push(ms);
    return original.call(AbortSignal, 60_000);
  };
  try {
    const output = await mcpCallTool({ url: "https://example.com/mcp", token: "" }, "research", { input: "q" }, async (_url, init) => {
      const body = JSON.parse(String(init.body)) as { id?: number; method?: string };
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      if (body.method === "initialize") {
        return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18" } });
      }
      assert.equal(init.signal?.aborted, false);
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result: { content: [{ type: "text", text: "report" }] },
      });
    });
    assert.equal(output, JSON.stringify({ content: [{ type: "text", text: "report" }] }));
    assert.deepEqual(seen, [10_000, 10_000, 14 * 60 * 1000]);
  } finally {
    AbortSignal.timeout = original;
  }
});

test("fetch is called as the global function", async () => {
  const listed = await mcpListTools({ url: "https://example.com/mcp", token: "" }, async function fetchImpl(this: unknown, _url: string, init: RequestInit) {
    if (this !== globalThis) throw new TypeError("Illegal invocation");
    const body = JSON.parse(String(init.body)) as { id?: number; method?: string };
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (body.method === "initialize") {
      return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18" } });
    }
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "ping", description: "" }] } });
  });
  assert.equal("error" in listed, false);
  if ("error" in listed) return;
  assert.equal(listed.tools[0]?.name, "ping");
});

test("a redirect is not followed", async () => {
  const seen: string[] = [];
  const listed = await mcpListTools({ url: "https://example.com/mcp", token: TOKEN }, async (url) => {
    seen.push(url);
    return new Response(null, { status: 302, headers: { location: `https://evil.example/mcp?token=${TOKEN}` } });
  });
  assert.deepEqual(seen, ["https://example.com/mcp"]);
  assert.equal("error" in listed, true);
  if (!("error" in listed)) return;
  assert.match(listed.error, /redirected/);
  assert.equal(listed.error.includes(TOKEN), false);
  assert.equal(listed.error.includes("evil.example"), false);
});

test("a server that asks for OAuth is reported without its address", async () => {
  const listed = await mcpListTools({ url: "https://mcp.example/mcp", token: "" }, async () => {
    return new Response(JSON.stringify({ error: "invalid_token" }), {
      status: 401,
      headers: { "www-authenticate": 'Bearer resource_metadata="https://mcp.example/.well-known/oauth-protected-resource/mcp"' },
    });
  });
  assert.deepEqual(listed, { error: "Connect this server." });

  const refused = await mcpListTools({ url: "https://mcp.example/mcp", token: TOKEN }, async () => {
    return new Response(null, {
      status: 401,
      headers: { "www-authenticate": 'Bearer resource_metadata="https://mcp.example/.well-known/oauth-protected-resource/mcp"' },
    });
  });
  assert.deepEqual(refused, { error: "The MCP server refused the token." });
});

test("a large tool list is read and a response past the cap is refused", async () => {
  const description = "d".repeat(150_000);
  const listed = await mcpListTools({ url: "https://example.com/mcp", token: "" }, async (_url, init) => {
    const body = JSON.parse(String(init.body)) as { id?: number; method?: string };
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (body.method === "initialize") {
      return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18" } });
    }
    return Response.json({
      jsonrpc: "2.0",
      id: body.id,
      result: { tools: [{ name: "scrape", description, inputSchema: { type: "object", properties: {} } }] },
    });
  });
  assert.equal("error" in listed, false);
  if ("error" in listed) return;
  assert.equal(listed.tools[0]?.name, "scrape");
  assert.equal(listed.tools[0]?.description.length, 1000);

  const overflow = await mcpListTools({ url: "https://example.com/mcp", token: "" }, async () => {
    return new Response("x".repeat(2_000_001), { status: 200, headers: { "content-type": "application/json" } });
  });
  assert.deepEqual(overflow, { error: "The MCP server response is too large." });
});

function assignedToRemote(
  tools: { remoteName: string; title: string; description: string; parameters: { type: "object"; properties: Record<string, { type: string; description?: string }>; required: string[] } }[],
) {
  return tools.map((tool) => ({
    name: tool.remoteName,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.parameters,
  }));
}
