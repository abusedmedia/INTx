import { randomToken } from "../auth/crypto";
import { groupIdsExist } from "./groups-db";
import {
  invitationCreateError,
  normalizeEmail,
  parseStoredGroupIds,
  type InvitationKind,
} from "./invitations";
import { hashToken } from "../triggers/triggers";

export type InvitationView = {
  id: string;
  email: string;
  kind: InvitationKind;
  groupIds: string[];
  status: "pending" | "accepted" | "revoked";
  createdAt: string;
  acceptedAt: string | null;
};

type InvitationRow = {
  id: string;
  email: string;
  kind: string;
  group_ids: string;
  status: string;
  created_at: string;
  accepted_at: string | null;
};

const GUEST_ACCESS_KEY = "guest_access";

function asKind(value: string): InvitationKind {
  return value === "guest" ? "guest" : "member";
}

function asStatus(value: string): InvitationView["status"] {
  if (value === "accepted" || value === "revoked") return value;
  return "pending";
}

function toView(row: InvitationRow): InvitationView {
  return {
    id: row.id,
    email: row.email,
    kind: asKind(row.kind),
    groupIds: parseStoredGroupIds(row.group_ids),
    status: asStatus(row.status),
    createdAt: row.created_at,
    acceptedAt: row.accepted_at,
  };
}

export async function readGuestAccess(env: Env): Promise<boolean> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind(GUEST_ACCESS_KEY)
    .first<{ value: string }>();
  return row?.value === "1";
}

export async function writeGuestAccess(env: Env, enabled: boolean): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(GUEST_ACCESS_KEY, enabled ? "1" : "0", now)
    .run();
}

export async function listInvitations(env: Env): Promise<InvitationView[]> {
  const result = await env.DB.prepare(
    `SELECT id, email, kind, group_ids, status, created_at, accepted_at
     FROM invitations
     ORDER BY created_at DESC`,
  ).all<InvitationRow>();
  return result.results.map(toView);
}

export async function createInvitation(
  env: Env,
  input: { email: string; kind: InvitationKind; groupIds: string[] },
): Promise<{ invitation: InvitationView; token: string } | { error: string }> {
  const guestAccess = await readGuestAccess(env);
  const error = invitationCreateError({ ...input, guestAccess });
  if (error) return { error };
  if (!(await groupIdsExist(env, input.groupIds))) return { error: "Choose groups that exist." };

  const id = crypto.randomUUID();
  const token = randomToken(32);
  const createdAt = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO invitations (id, email, kind, token_hash, group_ids, status, created_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, NULL)`,
  )
    .bind(id, input.email, input.kind, await hashToken(token), JSON.stringify(input.groupIds), createdAt)
    .run();

  return {
    token,
    invitation: {
      id,
      email: input.email,
      kind: input.kind,
      groupIds: input.groupIds,
      status: "pending",
      createdAt,
      acceptedAt: null,
    },
  };
}

export async function revokeInvitation(env: Env, invitationId: string): Promise<{ error: string } | { ok: true }> {
  const row = await env.DB.prepare("SELECT status FROM invitations WHERE id = ?")
    .bind(invitationId)
    .first<{ status: string }>();
  if (!row) return { error: "Invitation not found." };
  if (row.status !== "pending") return { error: "This invitation is no longer pending." };
  await env.DB.prepare("UPDATE invitations SET status = 'revoked' WHERE id = ? AND status = 'pending'")
    .bind(invitationId)
    .run();
  return { ok: true };
}

export async function acceptInvitation(
  env: Env,
  userId: string,
  email: string,
  token: string,
): Promise<{ ok: true } | { error: string }> {
  const row = await env.DB.prepare(
    `SELECT id, email, kind, group_ids, status, created_at, accepted_at
     FROM invitations
     WHERE token_hash = ?`,
  )
    .bind(await hashToken(token))
    .first<InvitationRow>();
  if (!row) return { error: "This invitation link is not valid." };
  const normalized = normalizeEmail(email);
  if (!normalized || row.email !== normalized) {
    return { error: "Sign in with the Google account named on this invitation." };
  }
  if (row.status === "revoked") return { error: "This invitation was revoked." };
  if (row.status === "accepted") return { ok: true };
  if (row.kind === "guest" && !(await readGuestAccess(env))) {
    return { error: "Guest access is off for this deployment." };
  }

  const groupIds = parseStoredGroupIds(row.group_ids);
  if (groupIds.length < 1) return { error: "This invitation does not name a group." };
  if (!(await groupIdsExist(env, groupIds))) {
    return { error: "A group on this invitation no longer exists." };
  }

  const now = new Date().toISOString();
  const statements = groupIds.map((groupId) =>
    env.DB.prepare(
      `INSERT INTO group_members (group_id, user_id, created_at) VALUES (?, ?, ?)
       ON CONFLICT(group_id, user_id) DO NOTHING`,
    ).bind(groupId, userId, now),
  );
  statements.push(
    env.DB.prepare(
      `UPDATE invitations SET status = 'accepted', accepted_at = ?
       WHERE id = ? AND status = 'pending'`,
    ).bind(now, row.id),
  );
  await env.DB.batch(statements);
  return { ok: true };
}
