import { PICKER_LIMIT, pickerKind, type PickerRecord } from "../../tools/google-access.ts";

export type StoredGrant = {
  provider: string;
  resource: string;
  issuer: string;
  token_endpoint: string;
  client_id: string;
  client_secret: string;
  refresh_token: string;
  access_token: string;
  access_expires_at: string;
  scope: string;
  connected_by_user_id: string;
};

export type PendingOauth = {
  state: string;
  tool_key: string;
  user_id: string;
  subject: string;
  provider: string;
  verifier: string;
  resource: string;
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  client_id: string;
  client_secret: string;
  redirect_uri: string;
  scope: string;
  return_path: string;
  expires_at: string;
};

export async function readStoredGrant(env: Env, toolKey: string, subject: string): Promise<StoredGrant | null> {
  return env.DB.prepare(
    `SELECT provider, resource, issuer, token_endpoint, client_id, client_secret, refresh_token, access_token,
            access_expires_at, scope, connected_by_user_id
     FROM tool_oauth_grants WHERE tool_key = ? AND subject = ?`,
  )
    .bind(toolKey, subject)
    .first<StoredGrant>();
}

export async function writeStoredGrant(
  env: Env,
  toolKey: string,
  subject: string,
  grant: StoredGrant,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO tool_oauth_grants (
       tool_key, subject, provider, resource, issuer, token_endpoint, client_id, client_secret,
       refresh_token, access_token, access_expires_at, scope, connected_by_user_id, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tool_key, subject) DO UPDATE SET
       provider = excluded.provider,
       resource = excluded.resource,
       issuer = excluded.issuer,
       token_endpoint = excluded.token_endpoint,
       client_id = excluded.client_id,
       client_secret = excluded.client_secret,
       refresh_token = excluded.refresh_token,
       access_token = excluded.access_token,
       access_expires_at = excluded.access_expires_at,
       scope = excluded.scope,
       connected_by_user_id = excluded.connected_by_user_id,
       updated_at = excluded.updated_at`,
  )
    .bind(
      toolKey,
      subject,
      grant.provider,
      grant.resource,
      grant.issuer,
      grant.token_endpoint,
      grant.client_id,
      grant.client_secret,
      grant.refresh_token,
      grant.access_token,
      grant.access_expires_at,
      grant.scope,
      grant.connected_by_user_id,
      new Date().toISOString(),
    )
    .run();
}

export async function deleteStoredGrant(env: Env, toolKey: string, subject: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM tool_oauth_grants WHERE tool_key = ? AND subject = ?").bind(toolKey, subject),
    env.DB.prepare("DELETE FROM tool_oauth_pending WHERE tool_key = ? AND subject = ?").bind(toolKey, subject),
    env.DB.prepare("DELETE FROM tool_oauth_picker_items WHERE tool_key = ? AND subject = ?").bind(toolKey, subject),
  ]);
}

export async function deleteToolOauth(env: Env, toolKey: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM tool_oauth_grants WHERE tool_key = ?").bind(toolKey),
    env.DB.prepare("DELETE FROM tool_oauth_pending WHERE tool_key = ?").bind(toolKey),
    env.DB.prepare("DELETE FROM tool_oauth_picker_items WHERE tool_key = ?").bind(toolKey),
  ]);
}

type PickerRow = { file_id: string; name: string; mime_type: string; kind: string };

export async function listPickerItems(env: Env, toolKey: string, subject: string): Promise<PickerRecord[]> {
  const listed = await env.DB.prepare(
    `SELECT file_id, name, mime_type, kind
     FROM tool_oauth_picker_items
     WHERE tool_key = ? AND subject = ?
     ORDER BY added_at
     LIMIT 64`,
  )
    .bind(toolKey, subject)
    .all<PickerRow>();
  return (listed.results ?? []).map((row) => ({
    id: row.file_id,
    name: row.name,
    mimeType: row.mime_type,
    kind: row.kind === "folder" ? "folder" : "file",
  }));
}

export async function insertPickerItem(
  env: Env,
  toolKey: string,
  subject: string,
  item: PickerRecord,
  userId: string,
): Promise<{ ok: true } | { error: string }> {
  const existing = await env.DB.prepare(
    "SELECT file_id FROM tool_oauth_picker_items WHERE tool_key = ? AND subject = ? AND file_id = ?",
  )
    .bind(toolKey, subject, item.id)
    .first<{ file_id: string }>();
  if (!existing) {
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM tool_oauth_picker_items WHERE tool_key = ? AND subject = ?",
    )
      .bind(toolKey, subject)
      .first<{ total: number }>();
    if ((count?.total ?? 0) >= PICKER_LIMIT) return { error: "Choose at most 64 files." };
  }
  const kind = item.kind === "folder" || pickerKind(item.mimeType) === "folder" ? "folder" : "file";
  await env.DB.prepare(
    `INSERT INTO tool_oauth_picker_items (
       tool_key, subject, file_id, name, mime_type, kind, added_at, added_by_user_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tool_key, subject, file_id) DO UPDATE SET
       name = excluded.name,
       mime_type = excluded.mime_type,
       kind = excluded.kind,
       added_at = excluded.added_at,
       added_by_user_id = excluded.added_by_user_id`,
  )
    .bind(
      toolKey,
      subject,
      item.id,
      item.name.slice(0, 255),
      item.mimeType.slice(0, 200),
      kind,
      new Date().toISOString(),
      userId.slice(0, 80),
    )
    .run();
  return { ok: true };
}

export async function deletePickerItem(env: Env, toolKey: string, subject: string, fileId: string): Promise<void> {
  await env.DB.prepare("DELETE FROM tool_oauth_picker_items WHERE tool_key = ? AND subject = ? AND file_id = ?")
    .bind(toolKey, subject, fileId)
    .run();
}

export async function replacePending(env: Env, row: PendingOauth): Promise<void> {
  await env.DB.prepare("DELETE FROM tool_oauth_pending WHERE expires_at <= ? OR (tool_key = ? AND subject = ?)")
    .bind(new Date().toISOString(), row.tool_key, row.subject)
    .run();
  await env.DB.prepare(
    `INSERT INTO tool_oauth_pending (
       state, tool_key, user_id, subject, provider, verifier, resource, issuer, authorization_endpoint,
       token_endpoint, client_id, client_secret, redirect_uri, scope, return_path, expires_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      row.state,
      row.tool_key,
      row.user_id,
      row.subject,
      row.provider,
      row.verifier,
      row.resource,
      row.issuer,
      row.authorization_endpoint,
      row.token_endpoint,
      row.client_id,
      row.client_secret,
      row.redirect_uri,
      row.scope,
      row.return_path,
      row.expires_at,
    )
    .run();
}

export async function takePending(env: Env, state: string): Promise<PendingOauth | null> {
  const row = await env.DB.prepare(
    `SELECT state, tool_key, user_id, subject, provider, verifier, resource, issuer, authorization_endpoint,
            token_endpoint, client_id, client_secret, redirect_uri, scope, return_path, expires_at
     FROM tool_oauth_pending WHERE state = ?`,
  )
    .bind(state)
    .first<PendingOauth>();
  await env.DB.prepare("DELETE FROM tool_oauth_pending WHERE state = ?").bind(state).run();
  if (!row || row.expires_at <= new Date().toISOString()) return null;
  return row;
}
