import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  clearDocuments,
  DOCUMENT_READ,
  documentReadCall,
  documentTitleFromBody,
  dropDocumentsForMessages,
  ensureDocumentsSchema,
  formatAttachedDocuments,
  insertDocuments,
  listDocumentMetaForMessages,
  MAX_DOCUMENT_CHARS,
  MAX_DOCUMENT_READ,
  MAX_DOCUMENTS_PER_MESSAGE,
  parseDocumentDrafts,
  readDocumentSlice,
  writeDocumentRows,
} from "./agent-documents.ts";
import { readOwnedSchema, runOwnedStatement, type StoreSql } from "./agent-store.ts";
import { ensureChatSchema } from "./agent-chat.ts";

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

describe("agent documents", () => {
  it("titles a paste from its first line", () => {
    assert.equal(documentTitleFromBody("Release notes\nMore text"), "Release notes");
    assert.equal(documentTitleFromBody("   "), "Pasted text");
    assert.equal(documentTitleFromBody("a".repeat(100)).endsWith("…"), true);
  });

  it("accepts at most five documents under the character limit", () => {
    assert.deepEqual(parseDocumentDrafts(undefined), { documents: [] });
    assert.equal(
      "error" in parseDocumentDrafts([{ title: "A", body: "" }]),
      true,
    );
    assert.equal(
      "error" in parseDocumentDrafts([{ title: "A", body: "x".repeat(MAX_DOCUMENT_CHARS + 1) }]),
      true,
    );
    const tooMany = Array.from({ length: MAX_DOCUMENTS_PER_MESSAGE + 1 }, (_, index) => ({
      title: `Doc ${index}`,
      body: "hello",
    }));
    assert.equal("error" in parseDocumentDrafts(tooMany), true);
    const ok = parseDocumentDrafts([{ body: "hello\nworld" }]);
    assert.equal("error" in ok, false);
    if ("error" in ok) return;
    assert.equal(ok.documents[0]?.title, "hello");
    assert.equal(ok.documents[0]?.body, "hello\nworld");
  });

  it("stores documents beside chat and keeps them off the model schema", () => {
    const sql = memorySql();
    try {
      ensureChatSchema(sql);
      const metas = insertDocuments(sql, "msg-1", [{ title: "Log", body: "line one\nline two" }]);
      assert.equal(metas.length, 1);
      assert.equal(metas[0]?.title, "Log");
      assert.equal(metas[0]?.characters, 17);
      const listed = listDocumentMetaForMessages(sql, ["msg-1"]);
      assert.equal(listed.get("msg-1")?.[0]?.id, metas[0]?.id);
      const schema = readOwnedSchema(sql);
      assert.doesNotMatch(schema, /cf_intx_documents/);
      assert.equal(
        JSON.parse(runOwnedStatement(sql, "query", "SELECT body FROM cf_intx_documents", [])).error,
        "A name cannot start with cf_, _cf_, sqlite_, __, or pragma.",
      );
      const slice = JSON.parse(readDocumentSlice(sql, metas[0]!.id, 0)) as {
        text: string;
        remaining: number;
      };
      assert.equal(slice.text, "line one\nline two");
      assert.equal(slice.remaining, 0);
      dropDocumentsForMessages(sql, ["msg-1"]);
      assert.equal(listDocumentMetaForMessages(sql, ["msg-1"]).size, 0);
    } finally {
      sql.close();
    }
  });

  it("reads a document in slices and copies rows for a fork", () => {
    const sql = memorySql();
    try {
      ensureDocumentsSchema(sql);
      const body = "a".repeat(MAX_DOCUMENT_READ + 12);
      const metas = insertDocuments(sql, "kept", [{ title: "Big", body }]);
      const first = JSON.parse(readDocumentSlice(sql, metas[0]!.id, 0)) as {
        text: string;
        remaining: number;
      };
      assert.equal(first.text.length, MAX_DOCUMENT_READ);
      assert.equal(first.remaining, 12);
      const second = JSON.parse(readDocumentSlice(sql, metas[0]!.id, MAX_DOCUMENT_READ)) as {
        text: string;
        remaining: number;
      };
      assert.equal(second.text, "a".repeat(12));
      assert.equal(second.remaining, 0);
      writeDocumentRows(sql, [
        {
          id: "doc-copy",
          messageId: "forked",
          title: "Big",
          body,
          characters: body.length,
          createdAt: "2026-11-09T10:00:00.000Z",
        },
      ]);
      assert.equal(listDocumentMetaForMessages(sql, ["forked"]).get("forked")?.[0]?.id, "doc-copy");
      clearDocuments(sql);
      assert.equal(listDocumentMetaForMessages(sql, ["kept", "forked"]).size, 0);
    } finally {
      sql.close();
    }
  });

  it("parses document_read calls and names attachments for the model", () => {
    assert.equal(documentReadCall("other", {}), null);
    assert.deepEqual(documentReadCall(DOCUMENT_READ, { id: "d1", offset: 8 }), {
      id: "d1",
      offset: 8,
    });
    assert.equal("error" in (documentReadCall(DOCUMENT_READ, {}) ?? {}), true);
    const listing = formatAttachedDocuments([
      { id: "d1", title: "Notes", characters: 40 },
    ]);
    assert.match(listing, /document_read/);
    assert.match(listing, /Notes/);
    assert.match(listing, /d1/);
  });
});
