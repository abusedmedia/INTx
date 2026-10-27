import { exports, WorkerEntrypoint } from "cloudflare:workers";
import { outboundUrlError } from "./outbound-url.ts";

export const MAX_TOOL_RESPONSE = 1_000_000;

export class ToolOutbound extends WorkerEntrypoint {
  async fetch(request: Request): Promise<Response> {
    const blocked = outboundUrlError(request.url);
    if (blocked) return Response.json({ error: blocked }, { status: 400 });
    const response = await fetch(request);
    return limitedResponse(response);
  }
}

export function toolOutbound(): Fetcher {
  return exports.ToolOutbound;
}

async function limitedResponse(response: Response): Promise<Response> {
  if (!response.body) return response;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.byteLength;
    if (total > MAX_TOOL_RESPONSE) {
      await reader.cancel();
      return Response.json({ error: "The response is too long." }, { status: 502 });
    }
    chunks.push(next.value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const headers = new Headers(response.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}
