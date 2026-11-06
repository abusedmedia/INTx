import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import {
  chatHasId,
  chatImportDone,
  clearChatRows,
  dropChatFrom,
  ensureChatSchema,
  importChatRows,
  insertChatRows,
  listChatRows,
  type AgentChatRow,
} from "./agent-chat.ts";
import { readOwnedSchema, runOwnedStatement, type StoreSql } from "./agent-store.ts";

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

function row(id: string, role: "user" | "assistant", content: string, createdAt: string): AgentChatRow {
  return { id, role, content, createdAt, stepsJson: "", thought: "" };
}

describe("agent chat", () => {
  it("keeps the conversation out of the schema the model sees", () => {
    const sql = memorySql();
    try {
      ensureChatSchema(sql);
      runOwnedStatement(sql, "schema", "CREATE TABLE cities (city TEXT)", []);
      const schema = readOwnedSchema(sql);
      assert.match(schema, /CREATE TABLE cities/);
      assert.doesNotMatch(schema, /cf_intx_chat/);
      assert.equal(
        JSON.parse(runOwnedStatement(sql, "schema", "DROP TABLE cf_intx_chat", [])).error,
        "A name cannot start with cf_, _cf_, sqlite_, __, or pragma.",
      );
      assert.equal(
        JSON.parse(runOwnedStatement(sql, "schema", "ALTER TABLE cf_intx_chat ADD COLUMN extra TEXT", [])).error,
        "A name cannot start with cf_, _cf_, sqlite_, __, or pragma.",
      );
      assert.equal(
        JSON.parse(runOwnedStatement(sql, "write", "DELETE FROM cf_intx_chat", [])).error,
        "A name cannot start with cf_, _cf_, sqlite_, __, or pragma.",
      );
      assert.equal(
        JSON.parse(runOwnedStatement(sql, "query", "SELECT content FROM cf_intx_chat", [])).error,
        "A name cannot start with cf_, _cf_, sqlite_, __, or pragma.",
      );
      assert.equal(listChatRows(sql).length, 0);
      insertChatRows(sql, [row("m1", "user", "Hello", "2026-10-27T10:00:00.000Z")]);
      assert.equal(listChatRows(sql)[0]?.content, "Hello");
    } finally {
      sql.close();
    }
  });

  it("stores a message once, with the steps and reasoning on a reply", () => {
    const sql = memorySql();
    try {
      insertChatRows(sql, [
        row("m1", "user", "Hello", "2026-10-27T10:00:00.000Z"),
        {
          id: "m2",
          role: "assistant",
          content: "Hi",
          createdAt: "2026-10-27T10:01:00.000Z",
          stepsJson: '[{"name":"agent_query","arguments":"","result":"[]","note":""}]',
          thought: "Looked it up",
        },
      ]);
      insertChatRows(sql, [row("m1", "user", "Again", "2026-10-27T11:00:00.000Z")]);
      const messages = listChatRows(sql);
      assert.equal(messages.length, 2);
      assert.equal(messages[0]?.content, "Hello");
      assert.equal(messages[1]?.stepsJson.includes("agent_query"), true);
      assert.equal(messages[1]?.thought, "Looked it up");
      assert.equal(chatHasId(sql, "m2"), true);
      assert.equal(chatHasId(sql, "missing"), false);
    } finally {
      sql.close();
    }
  });

  it("copies earlier messages once and does not bring them back after clear", () => {
    const sql = memorySql();
    try {
      importChatRows(sql, [row("old", "user", "Earlier", "2026-10-27T09:00:00.000Z")]);
      assert.equal(chatImportDone(sql), true);
      importChatRows(sql, [row("other", "user", "Later", "2026-10-27T09:05:00.000Z")]);
      assert.deepEqual(
        listChatRows(sql).map((message) => message.id),
        ["old"],
      );
      clearChatRows(sql);
      assert.deepEqual(listChatRows(sql), []);
      importChatRows(sql, [row("old", "user", "Earlier", "2026-10-27T09:00:00.000Z")]);
      assert.deepEqual(listChatRows(sql), []);
    } finally {
      sql.close();
    }
  });

  it("drops the edited message and everything after it", () => {
    const sql = memorySql();
    try {
      insertChatRows(sql, [
        row("u1", "user", "First", "2026-10-27T09:00:00.000Z"),
        row("a1", "assistant", "Reply", "2026-10-27T09:00:01.000Z"),
        row("u2", "user", "Second", "2026-10-27T09:00:02.000Z"),
        row("a2", "assistant", "Later", "2026-10-27T09:00:03.000Z"),
      ]);
      assert.deepEqual(dropChatFrom(sql, "a1"), { error: "Choose a message to edit." });
      assert.deepEqual(dropChatFrom(sql, "missing"), { error: "Choose a message to edit." });
      assert.deepEqual(dropChatFrom(sql, "u2"), { ok: true });
      assert.deepEqual(
        listChatRows(sql).map((message) => message.id),
        ["u1", "a1"],
      );
      assert.equal(chatImportDone(sql), true);
      importChatRows(sql, [row("u2", "user", "Second", "2026-10-27T09:00:02.000Z")]);
      assert.deepEqual(
        listChatRows(sql).map((message) => message.id),
        ["u1", "a1"],
      );
    } finally {
      sql.close();
    }
  });
});
