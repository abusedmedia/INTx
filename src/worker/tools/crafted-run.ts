import { CRAFTED_CPU_MS, CRAFTED_MAX_RESULT, CRAFTED_SUBREQUESTS, craftedWorkerCode } from "./crafted-source.ts";
import { WORKER_LOADERS_REQUIRED } from "./worker-loader.ts";

type CraftedLoader = {
  load(code: ReturnType<typeof craftedWorkerCode>): {
    getEntrypoint(
      name?: string,
      options?: { limits?: { cpuMs?: number; subRequests?: number } },
    ): {
      fetch(input: Request | string, init?: RequestInit): Promise<Response>;
    };
  };
};

export async function executeCraftedTool(
  loader: CraftedLoader | undefined,
  source: string,
  args: Record<string, unknown>,
  outbound: Fetcher | null,
  secrets: Record<string, string> = {},
): Promise<string> {
  if (source.trim().length < 1) return JSON.stringify({ error: "The tool has no code." });
  if (!loader || typeof loader.load !== "function") {
    return JSON.stringify({ error: WORKER_LOADERS_REQUIRED });
  }
  let body = "";
  try {
    body = JSON.stringify({ args: args ?? {}, secrets });
  } catch {
    return JSON.stringify({ error: "The tool arguments are not JSON." });
  }
  if (body.length > CRAFTED_MAX_RESULT) return JSON.stringify({ error: "The tool arguments are too long." });

  const workerCode = craftedWorkerCode(source, outbound);
  try {
    const worker = loader.load(workerCode);
    const response = await worker
      .getEntrypoint(undefined, { limits: { cpuMs: CRAFTED_CPU_MS, subRequests: CRAFTED_SUBREQUESTS } })
      .fetch(
      new Request("https://tool.invalid/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
    );
    const text = await response.text();
    if (!response.ok) return JSON.stringify({ error: text.slice(0, 300) || "The tool failed." });
    if (!text || text.length > CRAFTED_MAX_RESULT) return JSON.stringify({ error: "The tool result is too long." });
    try {
      JSON.parse(text);
    } catch {
      return JSON.stringify({ error: "The tool result is not JSON." });
    }
    return text;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The tool failed.";
    return JSON.stringify({ error: message.slice(0, 300) });
  }
}
