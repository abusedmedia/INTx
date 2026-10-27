import type { ToolPlugin } from "../types.ts";
import { queryWithPg } from "./client.ts";
import { describeConnection, runPostgresQuery } from "./query.ts";

const POSTGRES_PREFIX = "POSTGRES_";

const tool: ToolPlugin = {
  key: "postgres",
  name: "PG connector",
  description:
    "Runs one SQL statement on this database. Pass the statement and, when it uses $1 and $2, the values in that order. The result is at most 100 rows. Use when the person asks something this database can answer.",
  parameters: {
    type: "object",
    properties: {
      sql: {
        type: "string",
        description: "One SQL statement. Use $1, $2, and the rest for values, and pass those values in params.",
      },
      params: {
        type: "array",
        description: "Optional values for $1, $2, and the rest, in order. Each value is text, a number, yes or no, or null.",
      },
    },
    required: ["sql"],
  },
  settings: [
    {
      type: "secret",
      key: "connection",
      label: "Connection",
      description:
        "Name of a Hyperdrive binding, or of a Worker secret that holds the connection string. It starts with POSTGRES_. The value stays on the Worker.",
      prefix: POSTGRES_PREFIX,
      optional: true,
    },
  ],
  acceptSettings(values, mode) {
    if (mode === "enable" && values.connection === "") return { error: "Name the connection." };
    return { values };
  },
  code: `const result = await client.query(sql, params ?? []);
return { rows: result.rows.slice(0, 100), rowCount: result.rowCount };`,
  run(args, env, values) {
    const name = typeof values?.connection === "string" ? values.connection : "";
    const look = describeConnection(env, name, POSTGRES_PREFIX);
    console.log(`postgres ${look.detail}`);
    if (!look.connectionString) return JSON.stringify({ error: look.detail });
    return runPostgresQuery(args, look.connectionString, (sql, params) =>
      queryWithPg(look.connectionString ?? "", sql, params),
    );
  },
};

export default tool;
