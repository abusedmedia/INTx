import { CRAFTED_CPU_MS, CRAFTED_SUBREQUESTS } from "./crafted-source.ts";
import { readFollowupCode } from "./followup-db.ts";
import {
  FOLLOWUP_MAX_INPUT,
  FOLLOWUP_MAX_RESULT,
  followupWorkerCode,
  isIdentityFollowup,
  serviceData,
} from "./followup-source.ts";
import { WORKER_LOADERS_REQUIRED, workerLoader } from "./worker-loader.ts";

type FollowupLoader = {
  load(code: ReturnType<typeof followupWorkerCode>): {
    getEntrypoint(
      name?: string,
      options?: { limits?: { cpuMs?: number; subRequests?: number } },
    ): {
      fetch(input: Request | string, init?: RequestInit): Promise<Response>;
    };
  };
};

const followKeys = new WeakMap<object, string>();

export function bindFollowKey(plugin: object, key: string): void {
  followKeys.set(plugin, key);
}

export function resolveFollowKey(plugin: object, fallback: string): string {
  return followKeys.get(plugin) ?? fallback;
}

export async function applyFollowup(
  env: Env,
  key: string,
  serviceResult: string,
  outbound: Fetcher | null,
): Promise<string> {
  const code = await readFollowupCode(env, key);
  if (code === null || isIdentityFollowup(code)) return serviceResult;
  return executeFollowup(workerLoader(env), code, serviceData(serviceResult), outbound);
}

export async function executeFollowup(
  loader: FollowupLoader | undefined,
  source: string,
  data: unknown,
  outbound: Fetcher | null,
): Promise<string> {
  if (!loader || typeof loader.load !== "function") {
    return JSON.stringify({ error: WORKER_LOADERS_REQUIRED });
  }
  let body = "";
  try {
    body = JSON.stringify({ data });
  } catch {
    return JSON.stringify({ error: "The service response is not JSON." });
  }
  if (body.length > FOLLOWUP_MAX_INPUT) return JSON.stringify({ error: "The service response is too long." });

  try {
    const worker = loader.load(followupWorkerCode(source, outbound));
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
    if (!response.ok) return JSON.stringify({ error: text.slice(0, 300) || "The follow-up failed." });
    if (!text || text.length > FOLLOWUP_MAX_RESULT) return JSON.stringify({ error: "The tool result is too long." });
    try {
      JSON.parse(text);
    } catch {
      return JSON.stringify({ error: "The tool result is not JSON." });
    }
    return text;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The follow-up failed.";
    return JSON.stringify({ error: message.slice(0, 300) });
  }
}
