import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { bindDbPayload, readAgentDbCallInput, readAgentDbCallsInput, selectAgentDbCall, shapeDbRows } from "./agent-db-call.ts";
import { runOwnedQuery, runOwnedReturning, runOwnedStatement, type StoreSql } from "./agent-store.ts";

const inputSchema = `{
  "type": "object",
  "properties": {
    "city": { "type": "string", "description": "City name" },
    "limit": { "type": "number" },
    "open": { "type": "boolean" }
  },
  "required": ["city"]
}`;

const outputSchema = `{
  "type": "object",
  "properties": {
    "name": { "type": "string" },
    "open": { "type": "boolean" }
  },
  "required": ["name", "open"]
}`;

const listSchema = `{
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "name": { "type": "string" }
    },
    "required": ["name"]
  }
}`;

function memorySql(): StoreSql & { close(): void } {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...bindings) {
      const rows = db.prepare(query).all(...(bindings as (string | number | null | bigint)[])) as Record<
        string,
        unknown
      >[];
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

function savedCall(patch: Record<string, unknown> = {}) {
  const read = readAgentDbCallInput({
    enabled: true,
    inputSchema,
    outputSchema,
    statement: "SELECT name, open, note FROM places WHERE city = ? AND (open = ? OR ? IS NULL)",
    params: ["city", "open", "limit"],
    ...patch,
  });
  assert.equal("error" in read, false);
  if ("error" in read) throw new Error(read.error);
  return read.call;
}

test("saves a select, its input, and its output", () => {
  const call = savedCall({ name: "list" });
  assert.equal(call.name, "list");
  assert.equal(call.enabled, true);
  assert.deepEqual(call.params, ["city", "open", "limit"]);
  assert.match(call.inputSchema, /"city"/);
  assert.match(call.outputSchema, /"open"/);
  const asObjects = readAgentDbCallInput({
    name: "list",
    enabled: true,
    inputSchema: { type: "object", properties: {}, required: [] },
    outputSchema: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          priority: { type: ["string", "null"] },
        },
        required: ["id", "priority"],
      },
    },
    statement: "SELECT id, priority FROM tasks",
    params: [],
  });
  if ("error" in asObjects) throw new Error(asObjects.error);
  assert.match(asObjects.call.outputSchema, /"priority"/);
  assert.match(asObjects.call.outputSchema, /"required": \[\s*"id"\s*\]/);
  const asInteger = readAgentDbCallInput({
    name: "list_page",
    enabled: true,
    inputSchema: {
      type: "object",
      properties: { after_id: { type: "integer" } },
      required: ["after_id"],
    },
    outputSchema: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, joke: { type: "string" } },
        required: ["id", "joke"],
      },
    },
    statement: "SELECT id, joke FROM jokes WHERE id > ? ORDER BY id LIMIT 50",
    params: ["after_id"],
  });
  if ("error" in asInteger) throw new Error(asInteger.error);
  assert.match(asInteger.call.inputSchema, /"type": "number"/);
  assert.doesNotMatch(asInteger.call.inputSchema, /"integer"/);
  assert.match(asInteger.call.outputSchema, /"type": "number"/);
  const noInput = readAgentDbCallInput({
    enabled: true,
    inputSchema: "",
    outputSchema,
    statement: "SELECT name FROM places",
    params: [],
  });
  if ("error" in noInput) throw new Error(noInput.error);
  assert.match(noInput.call.inputSchema, /"properties": \{\}/);
  assert.deepEqual(shapeDbRows(outputSchema, [{ name: "Park", open: 0 }]), {
    value: { name: "Park", open: false },
  });
  assert.equal(readAgentDbCallInput({ enabled: false, inputSchema: "", outputSchema: "", statement: "", params: [] }).call?.enabled, false);
});

test("refuses a write without returning, a reserved table, and a value that is not an input field", () => {
  assert.equal(
    readAgentDbCallInput({
      enabled: true,
      inputSchema,
      outputSchema,
      statement: "DELETE FROM places WHERE city = ?",
      params: ["city"],
    }).error,
    "A change returns rows with RETURNING.",
  );
  assert.match(
    readAgentDbCallInput({
      enabled: true,
      inputSchema,
      outputSchema,
      statement: "REPLACE INTO places (city) VALUES (?)",
      params: ["city"],
    }).error ?? "",
    /SELECT/,
  );
  assert.match(
    readAgentDbCallInput({
      enabled: true,
      inputSchema,
      outputSchema,
      statement: "SELECT content FROM cf_intx_chat",
      params: [],
    }).error ?? "",
    /cf_/,
  );
  assert.equal(
    readAgentDbCallInput({
      enabled: true,
      inputSchema,
      outputSchema,
      statement: "SELECT name FROM places WHERE city = ?",
      params: ["missing"],
    }).error,
    "missing is not an input field.",
  );
  assert.equal(
    readAgentDbCallInput({
      enabled: true,
      inputSchema: "",
      outputSchema: "",
      statement: "",
      params: [],
    }).error,
    "Paste a JSON schema for the output.",
  );
});

test("binds the payload in placeholder order and rejects anything else", () => {
  const call = savedCall();
  assert.deepEqual(bindDbPayload(call, { city: "Ada", open: true }), { params: ["Ada", 1, null] });
  assert.equal(bindDbPayload(call, { open: false }).error, "Send city.");
  assert.equal(bindDbPayload(call, { city: "Ada", extra: 1 }).error, "extra is not an input field.");
  assert.equal(bindDbPayload(call, { city: 1 }).error, "city must be text.");
  assert.equal(bindDbPayload(call, { city: "Ada", open: "yes" }).error, "open must be yes or no.");
});

test("returns one object or a list, and keeps a quote inside the bound value", () => {
  const sql = memorySql();
  try {
    runOwnedStatement(sql, "schema", "CREATE TABLE places (city TEXT, name TEXT, open INTEGER, note TEXT)", []);
    runOwnedStatement(sql, "write", "INSERT INTO places (city, name, open, note) VALUES (?, ?, ?, ?)", [
      "Ada",
      "Library",
      1,
      "O'Hare",
    ]);
    runOwnedStatement(sql, "write", "INSERT INTO places (city, name, open, note) VALUES (?, ?, ?, ?)", [
      "Ada",
      "Park",
      0,
      null,
    ]);
    const call = savedCall({
      statement: "SELECT name, open FROM places WHERE city = ?",
      params: ["city"],
    });
    const bound = bindDbPayload(call, { city: "O'Hare'; DROP TABLE places;--" });
    assert.equal("error" in bound, false);
    if ("error" in bound) return;
    const missed = JSON.parse(runOwnedQuery(sql, call.statement, bound.params)) as { rows: unknown[] };
    assert.deepEqual(missed.rows, []);

    const found = bindDbPayload(call, { city: "Ada" });
    if ("error" in found) throw new Error(found.error);
    const queried = JSON.parse(runOwnedQuery(sql, call.statement, found.params)) as {
      rows: Record<string, string | number | null>[];
    };
    assert.equal(
      shapeDbRows(outputSchema, queried.rows).error,
      "The call returned more than one row.",
    );
    const one = JSON.parse(
      runOwnedQuery(sql, "SELECT name, open, note FROM places WHERE name = ?", ["Library"]),
    ) as { rows: Record<string, string | number | null>[] };
    assert.deepEqual(shapeDbRows(outputSchema, one.rows), { value: { name: "Library", open: true } });
    const list = shapeDbRows(listSchema, queried.rows);
    assert.deepEqual(list, { value: [{ name: "Library" }, { name: "Park" }] });
    assert.equal(JSON.parse(runOwnedQuery(sql, "DELETE FROM places", [])).error, "Use agent_write to change rows.");
  } finally {
    sql.close();
  }
});

test("stops when the query would return a partial page", () => {
  const sql = memorySql();
  try {
    runOwnedStatement(sql, "schema", "CREATE TABLE places (name TEXT)", []);
    for (let i = 0; i < 51; i += 1) {
      runOwnedStatement(sql, "write", "INSERT INTO places (name) VALUES (?)", [`n${i}`]);
    }
    assert.equal(JSON.parse(runOwnedQuery(sql, "SELECT name FROM places", [])).error, "The query returned too many rows.");
    const added = JSON.parse(
      runOwnedReturning(sql, "INSERT INTO places (name) VALUES (?) RETURNING name", ["Hall"]),
    ) as { rows: Record<string, string | number | null>[] };
    assert.deepEqual(shapeDbRows(listSchema, added.rows), { value: [{ name: "Hall" }] });
    const named = readAgentDbCallsInput({
      database: [
        { name: "list", enabled: true, inputSchema: "", outputSchema: listSchema, statement: "SELECT name FROM places", params: [] },
        {
          name: "add",
          enabled: true,
          inputSchema,
          outputSchema: listSchema,
          statement: "INSERT INTO places (name) VALUES (?) RETURNING name",
          params: ["city"],
        },
      ],
    });
    if ("error" in named) throw new Error(named.error);
    assert.deepEqual(named.calls.map((call) => call.name), ["list", "add"]);
    assert.equal(selectAgentDbCall(named.calls, "").error, "Name the database call.");
    assert.equal(selectAgentDbCall(named.calls, "add").name, "add");
    assert.equal(selectAgentDbCall([named.calls[0]!], "").name, "list");
    assert.equal(
      shapeDbRows(listSchema, [{ name: null }]).error,
      "The call returned no value for name.",
    );
    assert.equal(shapeDbRows(outputSchema, [{ name: "Ada" }]).error, "The call did not return open.");
  } finally {
    sql.close();
  }
});
