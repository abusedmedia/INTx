export const ACTIVITY_LIST_DEFAULT = 50;
export const ACTIVITY_LIST_MAX = 100;

export type ActivityListArgs = {
  id: string;
  limit: number;
  since: string;
};

/** Optional Bridge filters: one id, a limit, and an ISO since time. */
export function readActivityListArgs(
  args: Record<string, unknown> | undefined,
  idKey: "agentId" | "appId" | "toolKey",
): ActivityListArgs | { error: string } {
  const raw = args ?? {};
  const idValue = raw[idKey];
  const id = typeof idValue === "string" ? idValue.trim() : idValue == null ? "" : null;
  if (id === null || id.length > 255) return { error: "Name the item to read." };
  let limit = ACTIVITY_LIST_DEFAULT;
  if (raw.limit !== undefined) {
    if (typeof raw.limit !== "number" || !Number.isInteger(raw.limit) || raw.limit < 1 || raw.limit > ACTIVITY_LIST_MAX) {
      return { error: "Limit is a whole number from 1 to 100." };
    }
    limit = raw.limit;
  }
  let since = "";
  if (raw.since !== undefined && raw.since !== "") {
    if (typeof raw.since !== "string" || Number.isNaN(Date.parse(raw.since))) return { error: "Since is an ISO time." };
    since = new Date(raw.since).toISOString();
  }
  return { id, limit, since };
}

export type AppAccessSource = "apps" | "chat" | "public";

export function readAppAccessSource(value: string | undefined, fallback: AppAccessSource): AppAccessSource {
  if (value === "apps" || value === "chat" || value === "public") return value;
  return fallback;
}

export const MAX_APP_EVENT = 80;

/** A name the app sends for one activity, such as a tab. Opening the page stays unnamed. */
export function readAppEventName(value: unknown): { name: string } | { error: string } {
  if (typeof value !== "string") return { error: "Name the activity." };
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) return { error: "Name the activity." };
  if (name.length > MAX_APP_EVENT) return { error: `Name the activity in ${MAX_APP_EVENT} characters or fewer.` };
  return { name };
}

/** Signed-in activity stays on Apps or Chat. A public page forces public on the server. */
export function readTrackedSource(value: unknown): "apps" | "chat" {
  return value === "chat" ? "chat" : "apps";
}
