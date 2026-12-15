import { decryptSecret } from "../auth/crypto.ts";
import { accountMode, connectionRequired, grantSubject, type AccountMode } from "../../tools/connection.ts";
import { docsGrantCovers, docsWriteEnabled, runDocs } from "../../tools/docs/api.ts";
import { readDocsRefreshSecret, resolveDocsClient } from "../../tools/docs/tool.ts";
import { driveGrantCovers, runDrive } from "../../tools/drive/api.ts";
import { readDriveRefreshSecret, resolveDriveClient } from "../../tools/drive/tool.ts";
import { runSheets, sheetsGrantCovers, sheetsWriteEnabled } from "../../tools/sheets/api.ts";
import { readSheetsRefreshSecret, resolveSheetsClient } from "../../tools/sheets/tool.ts";
import type { ToolCallContext, ToolSettingValue } from "../../tools/types.ts";
import { deleteStoredGrant, readStoredGrant } from "./tool-oauth-store.ts";

export type RefreshPick = "grant" | "secret" | "connection";

type OptionalSecret = { token: string } | { empty: true } | { error: string };
type GoogleGrant = { refreshToken: string; scope: string };

export async function readGoogleGrant(
  env: Env,
  toolKey: string,
  subject: string,
  provider: string,
): Promise<GoogleGrant | null> {
  const row = await readStoredGrant(env, toolKey, subject);
  if (!row || row.provider !== provider || !row.refresh_token) return null;
  if (!env.SESSION_SECRET) return null;
  try {
    const refresh = await decryptSecret(env.SESSION_SECRET, row.refresh_token);
    return refresh.trim() ? { refreshToken: refresh, scope: row.scope } : null;
  } catch {
    await deleteStoredGrant(env, toolKey, subject);
    return null;
  }
}

/** Personal uses only a grant. Shared uses a grant, then a Worker refresh token. A short scope asks to connect again. */
export function pickRefreshSource(input: {
  mode: AccountMode;
  userId: string;
  grant: { scope: string } | null;
  scopeOk: boolean;
  workerReady: boolean;
}): RefreshPick {
  if (input.mode === "personal" && !input.userId.trim()) return "connection";
  if (input.grant) return input.scopeOk ? "grant" : "connection";
  if (input.mode === "personal") return "connection";
  return input.workerReady ? "secret" : "connection";
}

export async function runDriveTool(
  env: Env,
  toolKey: string,
  name: string,
  values: Record<string, ToolSettingValue>,
  args: Record<string, unknown>,
  context?: ToolCallContext,
): Promise<string> {
  const client = resolveDriveClient(env, values);
  if ("error" in client) return JSON.stringify(client);
  const refresh = await fileRefresh(env, toolKey, name, values, context, "drive", driveGrantCovers, readDriveRefreshSecret);
  if ("result" in refresh) return refresh.result;
  return runDrive(args, { ...client, refreshToken: refresh.refreshToken });
}

export async function runSheetsTool(
  env: Env,
  toolKey: string,
  name: string,
  values: Record<string, ToolSettingValue>,
  args: Record<string, unknown>,
  context?: ToolCallContext,
): Promise<string> {
  const client = resolveSheetsClient(env, values);
  if ("error" in client) return JSON.stringify(client);
  const write = sheetsWriteEnabled(values);
  const refresh = await fileRefresh(
    env,
    toolKey,
    name,
    values,
    context,
    "sheets",
    (scope) => sheetsGrantCovers(scope, write),
    readSheetsRefreshSecret,
  );
  if ("result" in refresh) return refresh.result;
  return runSheets(args, { ...client, refreshToken: refresh.refreshToken }, write);
}

export async function runDocsTool(
  env: Env,
  toolKey: string,
  name: string,
  values: Record<string, ToolSettingValue>,
  args: Record<string, unknown>,
  context?: ToolCallContext,
): Promise<string> {
  const client = resolveDocsClient(env, values);
  if ("error" in client) return JSON.stringify(client);
  const write = docsWriteEnabled(values);
  const refresh = await fileRefresh(
    env,
    toolKey,
    name,
    values,
    context,
    "docs",
    (scope) => docsGrantCovers(scope, write),
    readDocsRefreshSecret,
  );
  if ("result" in refresh) return refresh.result;
  return runDocs(args, { ...client, refreshToken: refresh.refreshToken }, write);
}

async function fileRefresh(
  env: Env,
  toolKey: string,
  name: string,
  values: Record<string, ToolSettingValue>,
  context: ToolCallContext | undefined,
  provider: "drive" | "sheets" | "docs",
  scopeCovers: (scope: string) => boolean,
  readSecret: (env: unknown, values: Record<string, ToolSettingValue> | undefined) => OptionalSecret,
): Promise<{ refreshToken: string } | { result: string }> {
  const mode = accountMode(values, "shared");
  const userId = context?.userId?.trim() ?? "";
  const ask = connectionRequired(toolKey, name, mode);
  if (mode === "personal" && !userId) return { result: ask };
  const subject = grantSubject(mode, userId);
  const grant = await readGoogleGrant(env, toolKey, subject, provider);
  const secret = mode === "shared" ? readSecret(env, values) : { empty: true as const };
  const decision = pickRefreshSource({
    mode,
    userId,
    grant: grant ? { scope: grant.scope } : null,
    scopeOk: grant ? scopeCovers(grant.scope) : false,
    workerReady: "token" in secret,
  });
  if (decision === "grant" && grant) return { refreshToken: grant.refreshToken };
  if (decision === "secret" && "token" in secret) return { refreshToken: secret.token };
  if (mode === "shared" && !grant && "error" in secret) return { result: JSON.stringify(secret) };
  return { result: ask };
}
