const PROTOCOL_VERSION = "io.modelcontextprotocol/protocolVersion";
const CLIENT_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const MODERN = "2026-07-28";
const MAX_BODY = 4_194_304;

type RpcRequest = {
  jsonrpc: "2.0";
  method: string;
  id: string | number;
  params?: unknown;
};

export function completeDiscoveryEnvelope(body: unknown): unknown {
  const message = rpcRequest(body);
  if (!message) return body;
  const params = objectRecord(message.params);
  if (message.params !== undefined && !params) return body;
  const current = params ?? {};
  const meta = objectRecord(current._meta);
  if (current._meta !== undefined && !meta) return body;
  const fields = meta ?? {};
  const version = fields[PROTOCOL_VERSION];
  if (typeof version === "string" && version !== MODERN) return body;
  const discover = message.method === "server/discover";
  if (!discover && version !== MODERN) return body;
  const capabilities = fields[CLIENT_CAPABILITIES];
  const missingVersion = version !== MODERN;
  const missingCapabilities = !objectRecord(capabilities);
  if (!missingVersion && !missingCapabilities) return body;
  return {
    ...message,
    params: {
      ...current,
      _meta: {
        ...fields,
        ...(missingVersion ? { [PROTOCOL_VERSION]: MODERN } : {}),
        ...(missingCapabilities ? { [CLIENT_CAPABILITIES]: {} } : {}),
      },
    },
  };
}

export async function prepareDiscoveryRequest(request: Request): Promise<Request> {
  if (request.method.toUpperCase() !== "POST") return request;
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) return request;
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_BODY) return new Request(request, { body: raw });
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return new Request(request, { body: raw });
  }
  const completed = completeDiscoveryEnvelope(parsed);
  const changed = completed !== parsed;
  if (!changed && !claimsModern(completed)) return new Request(request, { body: raw });
  const headers = new Headers(request.headers);
  const host = request.headers.get("host");
  if (host) headers.set("host", host);
  if (claimsModern(completed)) {
    if (!headers.has("mcp-protocol-version")) headers.set("mcp-protocol-version", MODERN);
    const method = rpcRequest(completed)?.method;
    if (method && !headers.has("mcp-method")) headers.set("mcp-method", method);
  }
  return new Request(request, { headers, body: changed ? JSON.stringify(completed) : raw });
}

export function jsonFromEventStream(body: string): string | null {
  const payloads: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (line === "" || line.startsWith(":")) continue;
    if (line.startsWith("event:") || line.startsWith("id:") || line.startsWith("retry:")) continue;
    if (!line.startsWith("data:")) return null;
    payloads.push(line.slice("data:".length).trimStart());
  }
  if (payloads.length !== 1) return null;
  const payload = payloads[0];
  if (!payload) return null;
  try {
    const parsed = JSON.parse(payload) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
  } catch {
    return null;
  }
  return payload;
}

export async function discoveryResponse(response: Response): Promise<Response> {
  const type = response.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("text/event-stream") || !response.body) return response;
  const text = await response.text();
  const json = jsonFromEventStream(text);
  if (!json) {
    return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
  }
  const headers = new Headers(response.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  return new Response(json, { status: response.status, statusText: response.statusText, headers });
}

function claimsModern(body: unknown): boolean {
  const message = rpcRequest(body);
  const params = message ? objectRecord(message.params) : null;
  const meta = params ? objectRecord(params._meta) : null;
  return meta?.[PROTOCOL_VERSION] === MODERN;
}

function rpcRequest(value: unknown): RpcRequest | null {
  const body = objectRecord(value);
  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") return null;
  if (typeof body.id !== "string" && typeof body.id !== "number") return null;
  return body as RpcRequest;
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
