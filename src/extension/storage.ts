import { deploymentOrigin } from "./origin.ts";

const ORIGIN_KEY = "origin";

export async function loadGrantedOrigin(): Promise<string | null> {
  const stored = await chrome.storage.local.get(ORIGIN_KEY);
  const value = stored[ORIGIN_KEY];
  const origin = typeof value === "string" ? deploymentOrigin(value) : null;
  if (!origin) return null;
  const granted = await chrome.permissions.contains({ origins: [`${origin}/*`] });
  return granted ? origin : null;
}

export async function saveOrigin(origin: string): Promise<boolean> {
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!granted) return false;
  await chrome.storage.local.set({ [ORIGIN_KEY]: origin });
  return true;
}
