export const BROWSER_PLUGIN_KEY = "browser";

export const BROWSER_RUN_REQUIRED =
  "This deployment has no Browser Run binding. Add a browser binding named BROWSER." as const;

/** Present when wrangler.jsonc includes a browser binding named BROWSER. */
export function browserBinding(env: object): BrowserRun | undefined {
  const browser = (env as { BROWSER?: unknown }).BROWSER;
  if (!browser || typeof browser !== "object") return undefined;
  if (typeof (browser as BrowserRun).quickAction !== "function") return undefined;
  return browser as BrowserRun;
}

export function browserRunEnabled(env: object): boolean {
  return browserBinding(env) !== undefined;
}
