import assert from "node:assert/strict";
import test from "node:test";
import { accountMode } from "../../tools/connection.ts";
import {
  clearGmailTokens,
  gmailDraftsEnabled,
  gmailScopes,
  GMAIL_COMPOSE_SCOPE,
  GMAIL_READ_SCOPE,
  operationsForDrafts,
  runGmail,
} from "../../tools/gmail/api.ts";
import tool from "../../tools/gmail/tool.ts";

const secrets = {
  clientId: "client",
  clientSecret: "secret-value",
  refreshToken: "refresh-value",
};

test("drafts stay off until Settings turns them on", () => {
  assert.equal(gmailDraftsEnabled({ drafts: "off" }), false);
  assert.equal(gmailDraftsEnabled({ drafts: "on" }), true);
  assert.deepEqual(operationsForDrafts(false), ["search", "get"]);
  assert.ok(operationsForDrafts(true).includes("create_draft"));
  assert.equal(gmailScopes(false), GMAIL_READ_SCOPE);
  assert.ok(gmailScopes(true).includes(GMAIL_COMPOSE_SCOPE));
  assert.equal(accountMode({ account: "personal" }, "personal"), "personal");
  const saved = tool.acceptSettings?.({ account: "personal", drafts: "off", clientId: "GMAIL_CLIENT_ID", clientSecret: "GMAIL_CLIENT_SECRET" }, "enable");
  assert.ok(saved && "values" in saved);
  if (saved && "values" in saved) {
    assert.deepEqual(tool.parametersFor?.(saved.values).properties.operation.enum, ["search", "get"]);
  }
});

test("search returns message headers and get returns text", async () => {
  clearGmailTokens();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com")) {
      return json({ access_token: "access-token", expires_in: 3600 });
    }
    if (url.includes("/messages?") && !url.includes("/messages/")) {
      return json({ messages: [{ id: "m1" }], nextPageToken: "next" });
    }
    if (url.includes("/messages/m1")) {
      const format = new URL(url).searchParams.get("format");
      return json({
        id: "m1",
        threadId: "t1",
        snippet: "Hello",
        payload:
          format === "full"
            ? {
                mimeType: "text/plain",
                body: { data: btoa("Hello there") },
                headers: [
                  { name: "From", value: "a@example.com" },
                  { name: "Subject", value: "Hi" },
                ],
              }
            : {
                headers: [
                  { name: "From", value: "a@example.com" },
                  { name: "Subject", value: "Hi" },
                ],
              },
      });
    }
    return json({}, 404);
  };
  const listed = JSON.parse(await runGmail({ operation: "search", query: "newer_than:1d" }, secrets, false, fetchImpl));
  assert.equal(listed.pageToken, "next");
  assert.equal(listed.messages[0].subject, "Hi");
  assert.equal(listed.messages[0].from, "a@example.com");
  const message = JSON.parse(await runGmail({ operation: "get", messageId: "m1" }, secrets, false, fetchImpl));
  assert.equal(message.text, "Hello there");
  const blocked = JSON.parse(await runGmail({ operation: "list_drafts" }, secrets, false, fetchImpl));
  assert.match(blocked.error, /Drafts/);
});

test("create draft sends a raw message and hides secrets", async () => {
  clearGmailTokens();
  let raw = "";
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com")) return json({ access_token: "access-token", expires_in: 3600 });
    if (url.endsWith("/drafts") && init?.method === "POST") {
      raw = String(init.body);
      return json({ id: "d1", message: { id: "m2" } });
    }
    return json({}, 500);
  };
  const created = JSON.parse(
    await runGmail({ operation: "create_draft", to: "b@example.com", subject: "Note", body: "Body" }, secrets, true, fetchImpl),
  );
  assert.equal(created.id, "d1");
  assert.equal(created.messageId, "m2");
  assert.match(raw, /"raw"/);
  assert.doesNotMatch(JSON.stringify(created), /refresh-value/);
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
