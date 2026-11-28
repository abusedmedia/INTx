import { isToolEnabled, toolPickerClosed } from "../../tools/select.ts";
import { ACTIVITY_LIST_MAX } from "./activity-args.ts";

export type ToolRunTrigger = "test" | "schedule" | "api" | "agent" | "app" | "mcp";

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
  createdAt: string;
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
  created_at: string;
};

const TRIGGERS = new Set<ToolRunTrigger>(["test", "schedule", "api", "agent", "app", "mcp"]);

export function isToolRunTrigger(value: string): value is ToolRunTrigger {
  return TRIGGERS.has(value as ToolRunTrigger);
}

export async function recordToolRun(
  env: Env,
  input: {
    toolKey: string;
    userId: string;
    caller?: string;
    trigger: ToolRunTrigger;
    status: "done" | "error";
    error: string | null;
  },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO tool_runs (id, tool_key, user_id, caller, trigger, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      input.toolKey,
      input.userId || null,
      input.caller?.trim() || "",
      input.trigger,
      input.status,
      input.error ? input.error.slice(0, 500) : null,
      new Date().toISOString(),
    )
    .run();
}

/** A failed activity write does not change the tool result. */
export async function rememberToolRun(
  env: Env,
  input: {
    toolKey: string;
    userId: string;
    caller?: string;
    trigger: ToolRunTrigger;
    status: "done" | "error";
    error: string | null;
  },
): Promise<void> {
  try {
    await recordToolRun(env, input);
  } catch {
    // Recording is separate from the call.
  }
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
  limit = ACTIVITY_LIST_MAX,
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
       r.created_at AS created_at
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
      createdAt: row.created_at,
    })),
  };
}
