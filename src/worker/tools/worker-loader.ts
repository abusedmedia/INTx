type WorkerLoaderBinding = {
  load(code: unknown): {
    getEntrypoint(
      name?: string,
      options?: { limits?: { cpuMs?: number; subRequests?: number } },
    ): {
      fetch(input: Request | string, init?: RequestInit): Promise<Response>;
    };
  };
};

/** Present when wrangler.jsonc includes worker_loaders (Workers Paid). */
export function workerLoader(env: Env): WorkerLoaderBinding | undefined {
  const loader = (env as { LOADER?: unknown }).LOADER;
  if (!loader || typeof loader !== "object") return undefined;
  if (typeof (loader as WorkerLoaderBinding).load !== "function") return undefined;
  return loader as WorkerLoaderBinding;
}

export function workerLoadersEnabled(env: Env): boolean {
  return workerLoader(env) !== undefined;
}

export const WORKER_LOADERS_REQUIRED =
  "This deployment has no Worker Loader. Code tools and transforms need Workers Paid." as const;
