import { ACTIVITY_LIST_MAX, readAppEventName } from "./activity-args.ts";

export type AppAccessSource = "apps" | "chat" | "public";

export type AppActivityItem = {
  id: string;
  name: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  builtIn: boolean;
  opens: number;
  people: number;
  publicOpens: number;
  lastAt: string;
};

export type AppAccessRow = {
  id: string;
  userId: string;
  email: string;
  name: string;
  source: string;
  /** Empty when the row is the page open. A name when the app sent intx.activity. */
  event: string;
  createdAt: string;
};

export type AppActivityTotals = {
  opens: number;
  people: number;
  publicOpens: number;
};

export type AppActivityDetail = {
  app: { id: string; name: string; ownerEmail: string; ownerName: string; builtIn: boolean };
  totals: AppActivityTotals;
  accesses: AppAccessRow[];
};

type AppListRow = {
  app_id: string;
  name: string;
  owner_id: string;
  owner_email: string;
  owner_name: string;
  opens: number;
  people: number;
  public_opens: number;
  last_at: string;
};

type AccessRow = {
  id: string;
  user_id: string | null;
  email: string;
  name: string;
  source: string;
  event: string;
  created_at: string;
};

type TotalsRow = {
  opens: number;
  people: number;
  public_opens: number;
};

async function appName(id: string, stored: string): Promise<{ name: string; builtIn: boolean }> {
  const { getCodeApp } = await import("../../apps/index.ts");
  const code = getCodeApp(id);
  if (code) return { name: code.name, builtIn: true };
  return { name: stored || id, builtIn: false };
}

/** Admin with an empty owner id sees every app, including built-ins. */
export function appActivityScope(admin: boolean, requestedOwnerId: string, userId: string): {
  clause: string;
  binds: string[];
} {
  if (!admin) return { clause: "ap.owner_id = ?", binds: [userId] };
  if (requestedOwnerId) return { clause: "ap.owner_id = ?", binds: [requestedOwnerId] };
  return { clause: "1 = 1", binds: [] };
}

export async function recordAppAccess(
  env: Env,
  input: { appId: string; userId: string; source: AppAccessSource; event?: string },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO app_accesses (id, app_id, user_id, source, event, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      input.appId,
      input.userId || null,
      input.source,
      input.event ?? "",
      new Date().toISOString(),
    )
    .run();
}

export async function saveAppEvent(
  env: Env,
  input: { appId: string; userId: string; source: AppAccessSource; name: unknown },
): Promise<{ result: string } | { error: string }> {
  const named = readAppEventName(input.name);
  if ("error" in named) return named;
  try {
    await recordAppAccess(env, {
      appId: input.appId,
      userId: input.userId,
      source: input.source,
      event: named.name,
    });
  } catch {
    return { error: "Could not record that activity." };
  }
  return { result: "ok" };
}

export async function listAppActivityOwners(env: Env): Promise<{ id: string; email: string; name: string }[]> {
  const result = await env.DB.prepare(
    `SELECT DISTINCT u.id AS id, u.email AS email, u.name AS name
     FROM app_accesses x
     JOIN apps ap ON ap.id = x.app_id
     JOIN users u ON u.id = ap.owner_id
     ORDER BY u.email COLLATE NOCASE`,
  ).all<{ id: string; email: string; name: string }>();
  return result.results;
}

export async function listAppActivity(
  env: Env,
  scope: { clause: string; binds: string[] },
): Promise<AppActivityItem[]> {
  const statement = env.DB.prepare(
    `SELECT
       x.app_id AS app_id,
       COALESCE(ap.name, '') AS name,
       COALESCE(ap.owner_id, '') AS owner_id,
       COALESCE(u.email, '') AS owner_email,
       COALESCE(u.name, '') AS owner_name,
       COUNT(*) AS opens,
       COUNT(DISTINCT CASE WHEN x.user_id IS NOT NULL AND x.user_id != '' THEN x.user_id END) AS people,
       SUM(CASE WHEN x.source = 'public' THEN 1 ELSE 0 END) AS public_opens,
       MAX(x.created_at) AS last_at
     FROM app_accesses x
     LEFT JOIN apps ap ON ap.id = x.app_id
     LEFT JOIN users u ON u.id = ap.owner_id
     WHERE ${scope.clause}
     GROUP BY x.app_id
     ORDER BY last_at DESC`,
  );
  const result = await (scope.binds.length > 0 ? statement.bind(...scope.binds) : statement).all<AppListRow>();
  return Promise.all(result.results.map(async (row) => {
    const named = await appName(row.app_id, row.name);
    return {
      id: row.app_id,
      name: named.name,
      ownerId: row.owner_id,
      ownerEmail: row.owner_email,
      ownerName: row.owner_name,
      builtIn: named.builtIn,
      opens: Number(row.opens),
      people: Number(row.people),
      publicOpens: Number(row.public_opens),
      lastAt: row.last_at,
    };
  }));
}

async function appVisible(
  env: Env,
  appId: string,
  scope: { clause: string; binds: string[] },
): Promise<boolean> {
  const statement = env.DB.prepare(
    `SELECT 1 AS ok
     FROM app_accesses x
     LEFT JOIN apps ap ON ap.id = x.app_id
     WHERE x.app_id = ? AND ${scope.clause}
     LIMIT 1`,
  );
  const row = await statement.bind(appId, ...scope.binds).first<{ ok: number }>();
  return Boolean(row);
}

export async function readAppActivity(
  env: Env,
  appId: string,
  scope: { clause: string; binds: string[] },
  limit = ACTIVITY_LIST_MAX,
  since = "",
): Promise<AppActivityDetail | null> {
  if (!(await appVisible(env, appId, scope))) return null;
  const sinceClause = since ? "AND x.created_at >= ?" : "";
  const totalsStatement = env.DB.prepare(
    `SELECT
       COUNT(*) AS opens,
       COUNT(DISTINCT CASE WHEN x.user_id IS NOT NULL AND x.user_id != '' THEN x.user_id END) AS people,
       SUM(CASE WHEN x.source = 'public' THEN 1 ELSE 0 END) AS public_opens
     FROM app_accesses x
     LEFT JOIN apps ap ON ap.id = x.app_id
     WHERE x.app_id = ? AND ${scope.clause} ${sinceClause}`,
  );
  const totals = await totalsStatement
    .bind(appId, ...scope.binds, ...(since ? [since] : []))
    .first<TotalsRow>();
  const rowsStatement = env.DB.prepare(
    `SELECT
       x.id AS id,
       x.user_id AS user_id,
       COALESCE(u.email, '') AS email,
       COALESCE(u.name, '') AS name,
       x.source AS source,
       COALESCE(x.event, '') AS event,
       x.created_at AS created_at
     FROM app_accesses x
     LEFT JOIN apps ap ON ap.id = x.app_id
     LEFT JOIN users u ON u.id = x.user_id
     WHERE x.app_id = ? AND ${scope.clause} ${sinceClause}
     ORDER BY x.created_at DESC
     LIMIT ?`,
  );
  const rows = await rowsStatement
    .bind(appId, ...scope.binds, ...(since ? [since] : []), limit)
    .all<AccessRow>();
  const stored = await env.DB.prepare("SELECT name, owner_id FROM apps WHERE id = ?")
    .bind(appId)
    .first<{ name: string; owner_id: string }>();
  const owner = stored
    ? await env.DB.prepare("SELECT email, name FROM users WHERE id = ?")
        .bind(stored.owner_id)
        .first<{ email: string; name: string }>()
    : null;
  const named = await appName(appId, stored?.name ?? "");
  return {
    app: {
      id: appId,
      name: named.name,
      ownerEmail: owner?.email ?? "",
      ownerName: owner?.name ?? "",
      builtIn: named.builtIn,
    },
    totals: {
      opens: Number(totals?.opens ?? 0),
      people: Number(totals?.people ?? 0),
      publicOpens: Number(totals?.public_opens ?? 0),
    },
    accesses: rows.results.map((row) => ({
      id: row.id,
      userId: row.user_id ?? "",
      email: row.email,
      name: row.name,
      source: row.source,
      event: row.event ?? "",
      createdAt: row.created_at,
    })),
  };
}

/** Recent accesses across the apps this scope can see. */
export async function readOwnedAppActivity(
  env: Env,
  ownerId: string,
  filter: { id: string; limit: number; since: string },
): Promise<{ totals: AppActivityTotals; accesses: (AppAccessRow & { appId: string; appName: string })[] }> {
  const scope = appActivityScope(false, "", ownerId);
  const appClause = filter.id ? "AND x.app_id = ?" : "";
  const sinceClause = filter.since ? "AND x.created_at >= ?" : "";
  const extra = [...(filter.id ? [filter.id] : []), ...(filter.since ? [filter.since] : [])];
  const totals = await env.DB.prepare(
    `SELECT
       COUNT(*) AS opens,
       COUNT(DISTINCT CASE WHEN x.user_id IS NOT NULL AND x.user_id != '' THEN x.user_id END) AS people,
       SUM(CASE WHEN x.source = 'public' THEN 1 ELSE 0 END) AS public_opens
     FROM app_accesses x
     LEFT JOIN apps ap ON ap.id = x.app_id
     WHERE ${scope.clause} ${appClause} ${sinceClause}`,
  )
    .bind(...scope.binds, ...extra)
    .first<TotalsRow>();
  const rows = await env.DB.prepare(
    `SELECT
       x.id AS id,
       x.app_id AS app_id,
       COALESCE(ap.name, '') AS app_name,
       x.user_id AS user_id,
       COALESCE(u.email, '') AS email,
       COALESCE(u.name, '') AS name,
       x.source AS source,
       COALESCE(x.event, '') AS event,
       x.created_at AS created_at
     FROM app_accesses x
     LEFT JOIN apps ap ON ap.id = x.app_id
     LEFT JOIN users u ON u.id = x.user_id
     WHERE ${scope.clause} ${appClause} ${sinceClause}
     ORDER BY x.created_at DESC
     LIMIT ?`,
  )
    .bind(...scope.binds, ...extra, filter.limit)
    .all<AccessRow & { app_id: string; app_name: string }>();
  return {
    totals: {
      opens: Number(totals?.opens ?? 0),
      people: Number(totals?.people ?? 0),
      publicOpens: Number(totals?.public_opens ?? 0),
    },
    accesses: await Promise.all(rows.results.map(async (row) => ({
      id: row.id,
      appId: row.app_id,
      appName: (await appName(row.app_id, row.app_name)).name,
      userId: row.user_id ?? "",
      email: row.email,
      name: row.name,
      source: row.source,
      event: row.event ?? "",
      createdAt: row.created_at,
    }))),
  };
}
