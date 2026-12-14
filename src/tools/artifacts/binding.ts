export const ARTIFACTS_PLUGIN_KEY = "artifacts";

export const ARTIFACTS_REQUIRED =
  "This deployment has no Artifacts binding. Add an artifacts binding named ARTIFACTS." as const;

/** Present when wrangler.jsonc includes an artifacts binding named ARTIFACTS. */
export function artifactsBinding(env: object): Artifacts | undefined {
  const artifacts = (env as { ARTIFACTS?: unknown }).ARTIFACTS;
  if (!artifacts || typeof artifacts !== "object") return undefined;
  if (typeof (artifacts as Artifacts).create !== "function") return undefined;
  if (typeof (artifacts as Artifacts).get !== "function") return undefined;
  return artifacts as Artifacts;
}

export function artifactsEnabled(env: object): boolean {
  return artifactsBinding(env) !== undefined;
}
