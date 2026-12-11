import { isAdminEmail } from "../auth/admins.ts";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Super admins (`ADMIN_EMAILS`) are changed on the user list only by that same signed-in account. */
export function mayChangeListedUser(
  env: Env,
  actorUserId: string,
  targetUserId: string,
  targetEmail: string,
): boolean {
  if (!isAdminEmail(env.ADMIN_EMAILS, targetEmail)) return true;
  return actorUserId === targetUserId;
}

export function mayDeleteListedUser(env: Env, targetEmail: string): boolean {
  return !isAdminEmail(env.ADMIN_EMAILS, targetEmail);
}

export function normalizeEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (email.length > 320 || !EMAIL.test(email)) return null;
  return email;
}

export function normalizePersonName(value: string): { name: string } | { error: string } {
  const name = value.trim().replace(/[\r\n]+/g, " ");
  if (!name) return { error: "Enter the person's name." };
  if (name.length > 80) return { error: "Enter a name of 80 characters or fewer." };
  return { name };
}

/** A Google sign-in proceeds for an address already on the user list, or for an admin on a first visit. */
export function signInDecision(listed: boolean, admin: boolean): "listed" | "admin" | "refused" {
  if (listed) return "listed";
  if (admin) return "admin";
  return "refused";
}

export function listedUserInput(input: {
  name: string;
  email: string;
  groupIds: string[] | null;
}): { name: string; email: string; groupIds: string[] } | { error: string } {
  const named = normalizePersonName(input.name);
  if ("error" in named) return named;
  const email = normalizeEmail(input.email);
  if (!email) return { error: "Enter the person's Google email." };
  if (!input.groupIds) return { error: "Choose groups for this person." };
  if (input.groupIds.length < 1) return { error: "Choose at least one group." };
  return { name: named.name, email, groupIds: input.groupIds };
}
