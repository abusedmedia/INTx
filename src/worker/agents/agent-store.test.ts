import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import {
  AGENT_STORE_TOOLS,
  applyMissingSchema,
  ownedCreateStatements,
  planOwnedSchema,
  readOwnedSchema,
  readOwnedTables,
  runOwnedStatement,
  storeCall,
  storePrompt,
  type StoreSql,
} from "./agent-store.ts";

function memorySql(): StoreSql & { close(): void } {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...bindings) {
      const rows = db.prepare(query).all(...bindings) as Record<string, unknown>[];
      return {
        toArray: () => rows,
        get rowsWritten() {
          const changes = db.prepare("SELECT changes() AS n").get() as { n: number };
          return Number(changes.n);
        },
      };
    },
    close() {
      db.close();
    },
  };
}

function result(sql: StoreSql, kind: "schema" | "write" | "query", statement: string, params: (string | number | null)[] = []) {
  return JSON.parse(runOwnedStatement(sql, kind, statement, params)) as {
    error?: string;
    rows?: Record<string, string | number | null>[];
    written?: number;
    truncated?: boolean;
    schema?: string;
  };
}

describe("agent store", () => {
  it("copies missing tables without rows", () => {
    const source = memorySql();
    const copy = memorySql();
    try {
      result(source, "schema", "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
      result(source, "write", "INSERT INTO notes (id, body) VALUES (?, ?)", [1, "kept"]);
      source.exec("CREATE INDEX notes_body ON notes (body)");
      applyMissingSchema(copy, ownedCreateStatements(source));
      const tables = readOwnedTables(copy).map((table) => table.name);
      assert.deepEqual(tables, ["notes"]);
      const rows = copy.exec("SELECT id, body FROM notes").toArray();
      assert.deepEqual(rows, []);
      applyMissingSchema(copy, ownedCreateStatements(source));
      assert.deepEqual(readOwnedTables(copy).map((table) => table.name), ["notes"]);
    } finally {
      source.close();
      copy.close();
    }
  });

  it("creates a table, writes a row, and reads it back", () => {
    const sql = memorySql();
    try {
      const created = result(sql, "schema", "CREATE TABLE notes (id INTEGER PRIMARY KEY, name TEXT, body TEXT)");
      assert.equal(created.error, undefined);
      assert.match(created.schema ?? "", /CREATE TABLE notes/);

      const wrote = result(sql, "write", "INSERT INTO notes (name, body) VALUES (?, ?)", ["Ada", "Hello"]);
      assert.equal(wrote.written, 1);
      assert.match(wrote.schema ?? "", /body TEXT/);

      const read = result(sql, "query", "SELECT name, body FROM notes WHERE name = ?", ["Ada"]);
      assert.deepEqual(read.rows, [{ name: "Ada", body: "Hello" }]);
    } finally {
      sql.close();
    }
  });

  it("adds a column, fills existing rows, and drops a column", () => {
    const sql = memorySql();
    try {
      result(sql, "schema", "CREATE TABLE notes (id INTEGER PRIMARY KEY, name TEXT, body TEXT)");
      result(sql, "write", "INSERT INTO notes (name, body) VALUES (?, ?)", ["Ada", "Hello"]);

      const added = result(sql, "schema", "ALTER TABLE notes ADD COLUMN priority TEXT");
      assert.match(added.schema ?? "", /priority TEXT/);
      const before = result(sql, "query", "SELECT name, priority FROM notes");
      assert.deepEqual(before.rows, [{ name: "Ada", priority: null }]);

      result(sql, "write", "UPDATE notes SET priority = ? WHERE name = ?", ["high", "Ada"]);
      const filled = result(sql, "query", "SELECT priority FROM notes");
      assert.deepEqual(filled.rows, [{ priority: "high" }]);

      const dropped = result(sql, "schema", "ALTER TABLE notes DROP COLUMN body");
      assert.doesNotMatch(dropped.schema ?? "", /\bbody\b/);
      const after = result(sql, "query", "SELECT name, priority FROM notes");
      assert.deepEqual(after.rows, [{ name: "Ada", priority: "high" }]);
    } finally {
      sql.close();
    }
  });

  it("renames a column and keeps an index in the schema", () => {
    const sql = memorySql();
    try {
      result(sql, "schema", "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
      const index = result(sql, "schema", "CREATE INDEX notes_body ON notes (body)");
      assert.match(index.schema ?? "", /CREATE INDEX notes_body/);
      const renamed = result(sql, "schema", "ALTER TABLE notes RENAME COLUMN body TO content");
      assert.match(renamed.schema ?? "", /content TEXT/);
      assert.equal(readOwnedSchema(sql).includes("notes_body"), true);
    } finally {
      sql.close();
    }
  });

  it("leaves a string that mentions an internal table alone", () => {
    const sql = memorySql();
    try {
      result(sql, "schema", "CREATE TABLE notes (id INTEGER PRIMARY KEY, name TEXT)");
      result(sql, "write", "INSERT INTO notes (name) VALUES (?)", ["cf_agents_state"]);
      const read = result(sql, "query", "SELECT name FROM notes WHERE name = ?", ["cf_agents_state"]);
      assert.deepEqual(read.rows, [{ name: "cf_agents_state" }]);
    } finally {
      sql.close();
    }
  });

  it("refuses a second statement hidden beside the first", () => {
    const sql = memorySql();
    try {
      result(sql, "schema", "CREATE TABLE notes (id INTEGER PRIMARY KEY, name TEXT)");
      const hidden = result(sql, "query", "SELECT name FROM notes /*; DROP TABLE notes */");
      assert.equal(hidden.error, undefined);
      assert.match(readOwnedSchema(sql), /CREATE TABLE notes/);

      const second = result(sql, "query", "SELECT name FROM notes; DROP TABLE notes");
      assert.equal(second.error, "Use one SQL statement.");
      assert.match(readOwnedSchema(sql), /CREATE TABLE notes/);
    } finally {
      sql.close();
    }
  });

  it("lists custom tables and columns and skips reserved names", () => {
    const sql = memorySql();
    try {
      sql.exec("CREATE TABLE cf_intx_chat (id TEXT)");
      sql.exec('CREATE TABLE "odd name" (city TEXT, open INTEGER)');
      result(sql, "schema", "CREATE TABLE places (city TEXT, name TEXT, open INTEGER)");
      assert.deepEqual(readOwnedTables(sql), [
        { name: "odd name", columns: [{ name: "city", type: "TEXT" }, { name: "open", type: "INTEGER" }] },
        {
          name: "places",
          columns: [
            { name: "city", type: "TEXT" },
            { name: "name", type: "TEXT" },
            { name: "open", type: "INTEGER" },
          ],
        },
      ]);
    } finally {
      sql.close();
    }
  });

  it("refuses the object's own tables and catalog lookups", () => {
    const sql = memorySql();
    try {
      sql.exec("CREATE TABLE cf_agents_state (id TEXT)");
      sql.exec("CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value TEXT)");
      sql.exec("CREATE TABLE __miniflare_do_name (name TEXT)");
      sql.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, name TEXT)");
      assert.doesNotMatch(readOwnedSchema(sql), /cf_agents_state|_cf_KV|__miniflare/);
      assert.match(readOwnedSchema(sql), /CREATE TABLE notes/);
      assert.deepEqual(readOwnedTables(sql), [
        { name: "notes", columns: [{ name: "id", type: "INTEGER" }, { name: "name", type: "TEXT" }] },
      ]);

      const reserved = "A name cannot start with cf_, _cf_, sqlite_, __, or pragma.";
      assert.equal(result(sql, "query", "SELECT * FROM cf_agents_state").error, reserved);
      assert.equal(result(sql, "query", "SELECT * FROM _cf_KV").error, reserved);
      assert.equal(result(sql, "query", "SELECT * FROM __miniflare_do_name").error, reserved);
      assert.equal(result(sql, "query", "SELECT name, type FROM pragma_table_list").error, reserved);
      assert.equal(result(sql, "schema", 'ALTER TABLE "sqlite_schema" ADD COLUMN extra TEXT').error, reserved);
      assert.equal(result(sql, "schema", "DROP TABLE cf_agents_state").error, reserved);
      assert.equal(result(sql, "schema", "DROP TABLE cf_intx_chat").error, reserved);
      assert.equal(result(sql, "schema", "ALTER TABLE cf_intx_meta ADD COLUMN extra TEXT").error, reserved);
      assert.match(readOwnedSchema(sql), /CREATE TABLE notes/);

      const created = result(sql, "schema", "CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT)");
      assert.equal(created.error, undefined);
      assert.match(created.schema ?? "", /CREATE TABLE tasks/);
    } finally {
      sql.close();
    }
  });

  it("sends each statement to the matching call", () => {
    const sql = memorySql();
    try {
      assert.equal(result(sql, "query", "CREATE TABLE notes (id TEXT)").error, "Use agent_schema to change tables.");
      assert.equal(result(sql, "schema", "SELECT 1").error, "Use agent_query to read rows.");
      assert.equal(
        result(sql, "query", "WITH c AS (SELECT 1 AS id) INSERT INTO notes (id) SELECT id FROM c").error,
        "Use agent_write to change rows.",
      );
      result(sql, "schema", "CREATE TABLE notes (id INTEGER)");
      const read = result(sql, "query", "WITH c AS (SELECT id FROM notes) SELECT id FROM c");
      assert.deepEqual(read.rows, []);
    } finally {
      sql.close();
    }
  });

  it("refuses statements the database does not run for an agent", () => {
    const sql = memorySql();
    try {
      assert.equal(
        result(sql, "query", "PRAGMA user_version").error,
        "A name cannot start with cf_, _cf_, sqlite_, __, or pragma.",
      );
      assert.equal(result(sql, "schema", "BEGIN").error, "Use CREATE, ALTER, DROP, INSERT, UPDATE, DELETE, REPLACE, or SELECT.");
      assert.equal(result(sql, "schema", "CREATE VIEW notes AS SELECT 1").error, "Use CREATE TABLE or CREATE INDEX.");
      assert.equal(result(sql, "query", "SELECT load_extension('x')").error, "This statement is not available on the agent's database.");
      assert.equal(result(sql, "query", "SELECT ?1").error, "Use ? placeholders, not ?1.");
      assert.equal(result(sql, "schema", "CREATE TABLE notes (id TEXT DEFAULT ?)").error, "A schema statement has no placeholders.");
      assert.equal(result(sql, "query", "SELECT * FROM notes WHERE id = ?",).error, "The statement has 1 placeholders and 0 values.");
      assert.equal(result(sql, "query", "SELECT 'unterminated").error, "A quote is not closed.");
      assert.equal(result(sql, "query", "SELECT 1 /*").error, "A comment is not closed.");
    } finally {
      sql.close();
    }
  });

  it("stops after 50 rows", () => {
    const sql = memorySql();
    try {
      result(sql, "schema", "CREATE TABLE notes (id INTEGER PRIMARY KEY, name TEXT)");
      for (let i = 0; i < 60; i += 1) {
        result(sql, "write", "INSERT INTO notes (name) VALUES (?)", [`n${i}`]);
      }
      const read = result(sql, "query", "SELECT name FROM notes ORDER BY id");
      assert.equal(read.rows?.length, 50);
      assert.equal(read.truncated, true);
      assert.equal(read.rows?.[0]?.name, "n0");
    } finally {
      sql.close();
    }
  });

  it("checks the tool arguments before a statement runs", () => {
    assert.equal(storeCall("other", {}), null);
    assert.deepEqual(storeCall("agent_query", {}), { error: "Write one SQL statement." });
    assert.deepEqual(storeCall("agent_schema", { statement: "CREATE TABLE notes (id TEXT)", params: [1] }), {
      error: "A schema statement has no placeholders.",
    });
    assert.deepEqual(storeCall("agent_write", { statement: "INSERT INTO notes (id) VALUES (?)", params: [true] }), {
      error: "Each value must be a string, a number, or null.",
    });
    const call = storeCall("agent_query", { statement: "SELECT ?", params: ["Ada"] });
    assert.deepEqual(call, { kind: "query", statement: "SELECT ?", params: ["Ada"] });
  });

  it("describes an empty database and a saved schema", () => {
    assert.match(storePrompt(""), /This agent has no tables yet/);
    assert.match(storePrompt(null), /could not be read/);
    assert.match(storePrompt("CREATE TABLE notes (id TEXT);"), /CREATE TABLE notes/);
  });

  it("keeps custom tables and triggers and leaves platform indexes", () => {
    const sql = memorySql();
    try {
      sql.exec("CREATE TABLE cf_agents_fibers (fiber_id TEXT)");
      sql.exec("CREATE INDEX idx_fibers_status ON cf_agents_fibers(fiber_id)");
      sql.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
      sql.exec("CREATE TRIGGER notes_touch AFTER INSERT ON notes BEGIN SELECT 1; END");
      const creates = ownedCreateStatements(sql);
      assert.equal(creates.some((statement) => statement.includes("idx_fibers_status")), false);
      assert.equal(creates.some((statement) => statement.startsWith("CREATE TABLE notes")), true);
      const tableAt = creates.findIndex((statement) => statement.startsWith("CREATE TABLE notes"));
      const triggerAt = creates.findIndex((statement) => statement.includes("CREATE TRIGGER notes_touch"));
      assert.ok(tableAt >= 0 && triggerAt > tableAt);
    } finally {
      sql.close();
    }
  });

  it("reads a custom table when its create text comes back as bytes", () => {
    const encoded = new TextEncoder().encode("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
    const sql: StoreSql = {
      exec(query, ...bindings) {
        if (query.startsWith("SELECT name FROM sqlite_schema WHERE type = 'table'")) {
          return { toArray: () => [{ name: "notes" }, { name: "cf_intx_chat" }], rowsWritten: 0 };
        }
        if (query.startsWith("SELECT sql FROM sqlite_schema") && bindings[0] === "table" && bindings[1] === "notes") {
          return { toArray: () => [{ sql: encoded }], rowsWritten: 0 };
        }
        if (query.includes("tbl_name")) return { toArray: () => [], rowsWritten: 0 };
        return { toArray: () => [], rowsWritten: 0 };
      },
    };
    assert.deepEqual(ownedCreateStatements(sql), ["CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)"]);
  });

  it("builds a table from its columns when the create text is missing", () => {
    const sql: StoreSql = {
      exec(query) {
        if (query.startsWith("SELECT name FROM sqlite_schema WHERE type = 'table'")) {
          return { toArray: () => [{ name: "notes" }], rowsWritten: 0 };
        }
        if (query.startsWith("PRAGMA table_info")) {
          return {
            toArray: () => [{ name: "id", type: "INTEGER", notnull: 1, dflt_value: null, pk: 1 }],
            rowsWritten: 0,
          };
        }
        return { toArray: () => [], rowsWritten: 0 };
      },
    };
    assert.deepEqual(ownedCreateStatements(sql), ['CREATE TABLE "notes" ("id" INTEGER NOT NULL PRIMARY KEY)']);
  });

  it("adds a missing table and leaves a different shape alone", () => {
    const plan = planOwnedSchema(
      [{ name: "notes", sql: "CREATE TABLE notes (id TEXT)" }],
      ["CREATE TABLE notes (id INTEGER)", "CREATE TABLE tags (id TEXT)", "CREATE TABLE cf_intx_chat (id TEXT)"],
    );
    assert.deepEqual(plan.mismatch, ["notes"]);
    assert.deepEqual(plan.create, ["CREATE TABLE tags (id TEXT)"]);
  });

  it("tells the model that reserved table names fail before it calls", () => {
    const refused = /Do not name a table that starts with cf_, _cf_, sqlite_, __, or pragma\. That call fails\./;
    assert.match(storePrompt(""), refused);
    for (const name of ["agent_schema", "agent_write", "agent_query"]) {
      const tool = AGENT_STORE_TOOLS.find((item) => item.name === name);
      assert.match(tool?.description ?? "", refused);
    }
  });
});
