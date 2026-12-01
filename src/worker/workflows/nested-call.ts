import { MAX_WORKFLOW_NEST_DEPTH } from "./steps.ts";

/** Wall time a parent step spends waiting for the child job. The step timeout is longer. */
export const NESTED_WAIT_MS = 25 * 60 * 1000;
export const NESTED_POLL_MS = 2000;

export type NestedJobView = {
  status: "running" | "done" | "error";
  output: unknown;
  error: string | null;
};

export type NestedCallOutput = {
  jobId: string;
  status: string;
  output: unknown;
  error: string | null;
};

/** Refuse a call that would repeat a workflow already on the stack or pass the depth limit. */
export function nestStartError(depth: number, visited: readonly string[], workflowId: string): string | null {
  if (visited.includes(workflowId)) {
    return "A workflow cannot call itself, including through another workflow.";
  }
  if (depth >= MAX_WORKFLOW_NEST_DEPTH) {
    return `A workflow call can nest at most ${MAX_WORKFLOW_NEST_DEPTH} workflows.`;
  }
  return null;
}

/**
 * Start a child job and poll until it leaves `running`.
 * A child error is retryable: the parent step starts a new job on the next attempt.
 * A cycle, a depth limit, or a refused start is not.
 */
export async function runWorkflowCall(options: {
  workflowId: string;
  depth: number;
  visited: readonly string[];
  start: () => Promise<{ jobId: string } | { error: string }>;
  read: (jobId: string) => Promise<NestedJobView | null>;
  sleep?: (ms: number) => Promise<void>;
  limitMs?: number;
  pollMs?: number;
  now?: () => number;
}): Promise<{ ok: true; output: NestedCallOutput } | { ok: false; error: string; retry: boolean }> {
  const blocked = nestStartError(options.depth, options.visited, options.workflowId);
  if (blocked) return { ok: false, error: blocked, retry: false };
  const started = await options.start();
  if ("error" in started) return { ok: false, error: started.error, retry: false };
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const limit = options.limitMs ?? NESTED_WAIT_MS;
  const poll = options.pollMs ?? NESTED_POLL_MS;
  const began = now();
  for (;;) {
    const job = await options.read(started.jobId);
    if (!job) return { ok: false, error: "Job not found.", retry: false };
    if (job.status === "done") {
      return {
        ok: true,
        output: { jobId: started.jobId, status: job.status, output: job.output, error: job.error },
      };
    }
    if (job.status === "error") {
      const message = job.error?.trim() ? job.error.trim().slice(0, 500) : "The workflow failed.";
      return { ok: false, error: message, retry: true };
    }
    if (now() - began >= limit) return { ok: false, error: "The workflow is still running.", retry: true };
    await sleep(poll);
  }
}
