import { Client } from "pg";
import type { QueryParam, QueryResult } from "./query.ts";

export async function queryWithPg(connectionString: string, sql: string, params: QueryParam[]): Promise<QueryResult> {
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    const result = await client.query(sql, params);
    return { rows: result.rows, rowCount: result.rowCount };
  } finally {
    try {
      await client.end();
    } catch {
      // The connection is already closed.
    }
  }
}
