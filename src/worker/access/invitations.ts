export type InvitationKind = "member" | "guest";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INVITE_TOKEN = /^[A-Za-z0-9_-]{20,128}$/;

export function normalizeEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (email.length > 320 || !EMAIL.test(email)) return null;
  return email;
}

export function parseInvitationKind(value: unknown): InvitationKind | null {
  if (value === "member" || value === "guest") return value;
  return null;
}

export function invitationCreateError(input: {
  email: string | null;
  kind: InvitationKind | null;
  groupIds: string[] | null;
  guestAccess: boolean;
}): string | null {
  if (!input.email) return "Enter the person's Google email.";
  if (!input.kind) return "Say whether this person is a member or a guest.";
  if (!input.groupIds) return "Choose groups for this invitation.";
  if (input.groupIds.length < 1) return "Choose at least one group.";
  if (input.kind === "guest" && !input.guestAccess) {
    return "Guest access is off. Turn it on before inviting a guest.";
  }
  return null;
}

export function parseStoredGroupIds(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.length > 0)
      : [];
  } catch {
    return [];
  }
}

export function isInviteToken(value: string): boolean {
  return INVITE_TOKEN.test(value);
}

export function safeInvitePath(value: string): string | null {
  if (!value.startsWith("/invite?")) return null;
  let url: URL;
  try {
    url = new URL(value, "https://intx.local");
  } catch {
    return null;
  }
  if (url.origin !== "https://intx.local" || url.pathname !== "/invite") return null;
  const token = url.searchParams.get("token");
  if (!token || !isInviteToken(token)) return null;
  for (const key of url.searchParams.keys()) {
    if (key !== "token") return null;
  }
  return `/invite?token=${encodeURIComponent(token)}`;
}
