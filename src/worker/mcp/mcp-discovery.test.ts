import assert from "node:assert/strict";
import test from "node:test";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import {
  completeDiscoveryEnvelope,
  discoveryResponse,
  jsonFromEventStream,
  prepareDiscoveryRequest,
} from "./mcp-discovery.ts";

const PROTOCOL_VERSION = "io.modelcontextprotocol/protocolVersion";
const CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";

test("a ChatGPT discover probe receives the fields the server requires", () => {
  const bare = completeDiscoveryEnvelope({
    jsonrpc: "2.0",
    id: "openai-mcp-discover",
    method: "server/discover",
    params: {},
  }) as { params: { _meta: Record<string, unknown> } };
  assert.equal(bare.params._meta[PROTOCOL_VERSION], "2026-07-28");
  assert.deepEqual(bare.params._meta[CLIENT_CAPABILITIES], {});

  const partial = completeDiscoveryEnvelope({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {
      cursor: "next",
      _meta: { [PROTOCOL_VERSION]: "2026-07-28", "x-trace": "a" },
    },
  }) as { params: { cursor: string; _meta: Record<string, unknown> } };
  assert.equal(partial.params.cursor, "next");
  assert.equal(partial.params._meta["x-trace"], "a");
  assert.deepEqual(partial.params._meta[CLIENT_CAPABILITIES], {});
});

test("a finished envelope and a legacy initialize stay as they were", () => {
  const finished = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: { _meta: { [PROTOCOL_VERSION]: "2026-07-28", [CLIENT_CAPABILITIES]: { tools: {} } } },
  };
  assert.equal(completeDiscoveryEnvelope(finished), finished);
  const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "claude", version: "1.0.0" } },
  };
  assert.equal(completeDiscoveryEnvelope(initialize), initialize);
});

test("one event-stream message becomes a JSON body", () => {
  const payload = '{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}';
  assert.equal(jsonFromEventStream(`event: message\ndata: ${payload}\n\n`), payload);
  assert.equal(jsonFromEventStream(`data: ${payload}\n\ndata: ${payload}\n`), null);
});

test("ChatGPT discovery gets a JSON tool list", async () => {
  const handler = createMcpHandler(server, { route: "/mcp" });
  const discover = await post(handler, {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  }, {
    jsonrpc: "2.0",
    id: "openai-mcp-discover",
    method: "server/discover",
    params: {},
  });
  assert.equal(discover.status, 200);
  assert.match(discover.type, /application\/json/);
  assert.deepEqual(discover.body.result.supportedVersions, ["2026-07-28"]);

  const listed = await post(handler, {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": "tools/list",
  }, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: { _meta: { [PROTOCOL_VERSION]: "2026-07-28" } },
  });
  assert.equal(listed.status, 200);
  assert.match(listed.type, /application\/json/);
  assert.equal(listed.body.result.tools[0].name, "notes");

  const legacy = await post(handler, {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2025-11-25",
  }, {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/list",
    params: {},
  });
  assert.equal(legacy.status, 200);
  assert.match(legacy.type, /application\/json/);
  assert.equal(legacy.body.result.protocolVersion, undefined);
  assert.equal(legacy.body.result.tools[0].name, "notes");
});

function server() {
  const mcp = new McpServer({ name: "INTx", version: "1.0.0" });
  mcp.registerTool(
    "notes",
    { title: "Notes", description: "Ask the notes agent.", inputSchema: z.object({ input: z.string() }) },
    async () => ({ content: [{ type: "text" as const, text: "ok" }] }),
  );
  return mcp;
}

async function post(
  handler: { fetch: (request: Request) => Promise<Response> },
  headers: Record<string, string>,
  body: unknown,
): Promise<{ status: number; type: string; body: { result: { supportedVersions?: string[]; tools?: { name: string }[]; protocolVersion?: string } } }> {
  const request = new Request("https://intx.example.workers.dev/mcp", {
    method: "POST",
    headers: { ...headers, host: "intx.example.workers.dev" },
    body: JSON.stringify(body),
  });
  const prepared = await prepareDiscoveryRequest(request);
  assert.equal(prepared.headers.get("host"), "intx.example.workers.dev");
  const response = await discoveryResponse(await handler.fetch(prepared));
  return {
    status: response.status,
    type: response.headers.get("content-type") ?? "",
    body: (await response.json()) as { result: { supportedVersions?: string[]; tools?: { name: string }[]; protocolVersion?: string } },
  };
}
