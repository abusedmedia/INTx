import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import {
  chatHasId,
  chatImportDone,
  CHAT_PAGE_SIZE,
  clearChatRows,
  dropChatFrom,
  ensureChatSchema,
  importChatRows,
  insertChatRows,
  listChatPage,
  listChatRows,
  type AgentChatRow,
} from "./agent-chat.ts";
import { insertDocuments, listDocumentMetaForMessages } from "./agent-documents.ts";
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
      insertDocuments(sql, "u2", [{ title: "Paste", body: "long text" }]);
      assert.equal(listDocumentMetaForMessages(sql, ["u2"]).get("u2")?.length, 1);
      assert.deepEqual(dropChatFrom(sql, "a1"), { error: "Choose a message to edit." });
      assert.deepEqual(dropChatFrom(sql, "missing"), { error: "Choose a message to edit." });
      assert.deepEqual(dropChatFrom(sql, "u2"), { ok: true });
      assert.deepEqual(
        listChatRows(sql).map((message) => message.id),
        ["u1", "a1"],
      );
      assert.equal(listDocumentMetaForMessages(sql, ["u2"]).size, 0);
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

  it("clears attached documents with the chat", () => {
    const sql = memorySql();
    try {
      insertChatRows(sql, [row("u1", "user", "First", "2026-10-27T09:00:00.000Z")]);
      insertDocuments(sql, "u1", [{ title: "Paste", body: "long text" }]);
      clearChatRows(sql);
      assert.deepEqual(listChatRows(sql), []);
      assert.equal(listDocumentMetaForMessages(sql, ["u1"]).size, 0);
    } finally {
      sql.close();
    }
  });

  it("pages the latest messages and older ones before a cursor", () => {
    const sql = memorySql();
    try {
      const rows = Array.from({ length: CHAT_PAGE_SIZE + 5 }, (_, index) =>
        row(
          `m${index}`,
          index % 2 === 0 ? "user" : "assistant",
          `Message ${index}`,
          `2026-10-27T10:${String(index).padStart(2, "0")}:00.000Z`,
        ),
      );
      insertChatRows(sql, rows);
      const latest = listChatPage(sql, { limit: CHAT_PAGE_SIZE });
      assert.equal("error" in latest, false);
      if ("error" in latest) return;
      assert.equal(latest.hasMore, true);
      assert.equal(latest.rows.length, CHAT_PAGE_SIZE);
      assert.equal(latest.rows[0]?.id, "m5");
      assert.equal(latest.rows[latest.rows.length - 1]?.id, `m${CHAT_PAGE_SIZE + 4}`);

      const older = listChatPage(sql, { limit: CHAT_PAGE_SIZE, beforeId: latest.rows[0]!.id });
      assert.equal("error" in older, false);
      if ("error" in older) return;
      assert.equal(older.hasMore, false);
      assert.deepEqual(
        older.rows.map((message) => message.id),
        ["m0", "m1", "m2", "m3", "m4"],
      );
      assert.deepEqual(listChatPage(sql, { limit: 10, beforeId: "missing" }), {
        error: "Choose a message to continue from.",
      });
    } finally {
      sql.close();
    }
  });
});
