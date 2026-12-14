import { isToolEnabled, toolPickerClosed } from "../../tools/select.ts";
import { ACTIVITY_LIST_DEFAULT } from "./activity-args.ts";

export type ToolRunTrigger = "test" | "schedule" | "api" | "agent" | "app" | "mcp";

/** Activities keeps this much of a tool input or output. The call still returns the full result. */
export const MAX_TOOL_RUN_PAYLOAD = 100_000;

export type ToolActivityItem = {
  key: string;
  name: string;
  calls: number;
  errors: number;
  lastAt: string;
};

export type ToolRunRow = {
  id: string;
  userId: string;
  email: string;
  name: string;
  caller: string;
  trigger: string;
  status: string;
  error: string | null;
  input: string;
  output: string;
  createdAt: string;
  finishedAt: string | null;
  fromCache: boolean;
};

export type ToolTriggerTotal = {
  trigger: string;
  calls: number;
  errors: number;
};

export type ToolActivityDetail = {
  tool: { key: string; name: string };
  totals: { calls: number; errors: number; byTrigger: ToolTriggerTotal[] };
  runs: ToolRunRow[];
};

export type ToolRunRecord = {
  toolKey: string;
  userId: string;
  caller?: string;
  trigger: ToolRunTrigger;
  status: "done" | "error";
  error: string | null;
  input?: unknown;
  output?: string;
  /** ISO start time. Defaults to finish time when omitted. */
  startedAt?: string;
  costUsd?: number | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  id?: string;
  fromCache?: boolean;
};

type ToolListRow = {
  tool_key: string;
  calls: number;
  errors: number;
  last_at: string;
};

type RunRow = {
  id: string;
  user_id: string | null;
  email: string;
  name: string;
  caller: string;
  trigger: string;
  status: string;
  error: string | null;
  input: string;
  output: string;
  created_at: string;
  finished_at: string | null;
  from_cache: number;
};

const TRIGGERS = new Set<ToolRunTrigger>(["test", "schedule", "api", "agent", "app", "mcp"]);

export function isToolRunTrigger(value: string): value is ToolRunTrigger {
  return TRIGGERS.has(value as ToolRunTrigger);
}

/** JSON or plain text for Activities, clipped so a large Test payload does not fill D1. */
export function clipToolRunPayload(value: unknown): string {
  let text: string;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value ?? null);
  } catch {
    return "";
  }
  if (text.length <= MAX_TOOL_RUN_PAYLOAD) return text;
  return `${text.slice(0, MAX_TOOL_RUN_PAYLOAD)}…`;
}

export async function recordToolRun(env: Env, input: ToolRunRecord): Promise<string> {
  const finishedAt = new Date().toISOString();
  const started = (input.startedAt ?? "").trim();
  const createdAt = started && !Number.isNaN(Date.parse(started)) ? started : finishedAt;
  const id = input.id?.trim() || crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO tool_runs (
       id, tool_key, user_id, caller, trigger, status, error, input, output, created_at, finished_at,
       cost_usd, prompt_tokens, completion_tokens, from_cache
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      input.toolKey,
      input.userId || null,
      input.caller?.trim() || "",
      input.trigger,
      input.status,
      input.error ? input.error.slice(0, 500) : null,
      clipToolRunPayload(input.input ?? ""),
      clipToolRunPayload(input.output ?? ""),
      createdAt,
      finishedAt,
      input.costUsd ?? null,
      input.promptTokens ?? null,
      input.completionTokens ?? null,
      input.fromCache ? 1 : 0,
    )
    .run();
  return id;
}

/** A failed activity write does not change the tool result. */
export async function rememberToolRun(env: Env, input: ToolRunRecord): Promise<void> {
  try {
    await recordToolRun(env, input);
  } catch {
    // Recording is separate from the call.
  }
}

/** Cache hits still appear in Activities, without spend, webhooks, or running the tool. */
export async function rememberToolCacheHit(
  env: Env,
  input: Pick<ToolRunRecord, "toolKey" | "userId" | "caller" | "trigger" | "input" | "output">,
): Promise<void> {
  await rememberToolRun(env, {
    ...input,
    status: "done",
    error: null,
    fromCache: true,
  });
}

async function toolNames(env: Env): Promise<Map<string, string>> {
  const { loadToolCatalog } = await import("../tools/tools.ts");
  const catalog = await loadToolCatalog(env);
  return new Map(catalog.tools.map((plugin) => [plugin.key, plugin.name]));
}

export async function enabledToolKeys(env: Env): Promise<Set<string>> {
  const { loadToolCatalog } = await import("../tools/tools.ts");
  const catalog = await loadToolCatalog(env);
  const keys = catalog.tools
    .filter((plugin) => !toolPickerClosed(plugin.key) && isToolEnabled(catalog.enabled, plugin.key))
    .map((plugin) => plugin.key);
  return new Set(keys);
}

export async function listToolActivity(env: Env): Promise<ToolActivityItem[]> {
  const keys = await enabledToolKeys(env);
  const [result, names] = await Promise.all([
    env.DB.prepare(
      `SELECT
         tool_key,
         COUNT(*) AS calls,
         SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors,
         MAX(created_at) AS last_at
       FROM tool_runs
       GROUP BY tool_key
       ORDER BY last_at DESC`,
    ).all<ToolListRow>(),
    toolNames(env),
  ]);
  return result.results
    .filter((row) => keys.has(row.tool_key))
    .map((row) => ({
      key: row.tool_key,
      name: names.get(row.tool_key) ?? row.tool_key,
      calls: Number(row.calls),
      errors: Number(row.errors),
      lastAt: row.last_at,
    }));
}

export async function readToolActivity(
  env: Env,
  toolKey: string,
  limit = ACTIVITY_LIST_DEFAULT,
  since = "",
): Promise<ToolActivityDetail | null> {
  const exists = await env.DB.prepare("SELECT 1 AS ok FROM tool_runs WHERE tool_key = ? LIMIT 1")
    .bind(toolKey)
    .first<{ ok: number }>();
  if (!exists) return null;
  const sinceClause = since ? "AND created_at >= ?" : "";
  const sinceBinds = since ? [since] : [];
  const grouped = await env.DB.prepare(
    `SELECT trigger, status, COUNT(*) AS n
     FROM tool_runs
     WHERE tool_key = ? ${sinceClause}
     GROUP BY trigger, status`,
  )
    .bind(toolKey, ...sinceBinds)
    .all<{ trigger: string; status: string; n: number }>();
  const byTrigger = new Map<string, ToolTriggerTotal>();
  let calls = 0;
  let errors = 0;
  for (const row of grouped.results) {
    const count = Number(row.n);
    const current = byTrigger.get(row.trigger) ?? { trigger: row.trigger, calls: 0, errors: 0 };
    current.calls += count;
    if (row.status === "error") current.errors += count;
    byTrigger.set(row.trigger, current);
    calls += count;
    if (row.status === "error") errors += count;
  }
  const rows = await env.DB.prepare(
    `SELECT
       r.id AS id,
       r.user_id AS user_id,
       COALESCE(u.email, '') AS email,
       COALESCE(u.name, '') AS name,
       COALESCE(r.caller, '') AS caller,
       r.trigger AS trigger,
       r.status AS status,
       r.error AS error,
       COALESCE(r.input, '') AS input,
       COALESCE(r.output, '') AS output,
       r.created_at AS created_at,
       r.finished_at AS finished_at,
       r.from_cache AS from_cache
     FROM tool_runs r
     LEFT JOIN users u ON u.id = r.user_id
     WHERE r.tool_key = ? ${since ? "AND r.created_at >= ?" : ""}
     ORDER BY r.created_at DESC
     LIMIT ?`,
  )
    .bind(toolKey, ...sinceBinds, limit)
    .all<RunRow>();
  const names = await toolNames(env);
  return {
    tool: { key: toolKey, name: names.get(toolKey) ?? toolKey },
    totals: { calls, errors, byTrigger: [...byTrigger.values()] },
    runs: rows.results.map((row) => ({
      id: row.id,
      userId: row.user_id ?? "",
      email: row.email,
      name: row.name,
      caller: row.caller ?? "",
      trigger: row.trigger,
      status: row.status,
      error: row.error,
      input: row.input ?? "",
      output: row.output ?? "",
      createdAt: row.created_at,
      finishedAt: row.finished_at,
      fromCache: row.from_cache === 1,
    })),
  };
}
