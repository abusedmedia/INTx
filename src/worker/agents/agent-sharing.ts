export type AgentSharing = "shared" | "personal";

export function agentSharing(value: unknown): AgentSharing {
  return value === "personal" ? "personal" : "shared";
}

/** Person whose chat and private database this use belongs to. */
export function interactionUserId(sharing: AgentSharing, ownerId: string, personId: string): string {
  if (sharing !== "personal") return ownerId;
  const person = personId.trim();
  return person || ownerId;
}

/**
 * Store for a run already started.
 * A schedule, an API call, and a turn with no person stay on the owner.
 */
export function storeUserForRun(
  sharing: AgentSharing,
  ownerId: string,
  trigger: string,
  launcherUserId: string,
): string {
  if (sharing !== "personal") return ownerId;
  if (trigger === "schedule" || trigger === "api") return ownerId;
  return interactionUserId(sharing, ownerId, launcherUserId);
}

export function runMatchesStore(
  sharing: AgentSharing,
  ownerId: string,
  storeUserId: string,
  run: { trigger: string; launcherUserId: string },
): boolean {
  return storeUserForRun(sharing, ownerId, run.trigger, run.launcherUserId) === storeUserId;
}
