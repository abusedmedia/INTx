import assert from "node:assert/strict";
import test from "node:test";
import {
  clearDocsTokens,
  DOCS_OPERATIONS,
  DOCS_READ_OPERATIONS,
  docsWriteEnabled,
  operationsForWrite,
  runDocs,
  type DocsSecrets,
} from "../../tools/docs/api.ts";
import tool from "../../tools/docs/tool.ts";
import { defaultSettingValues, normalizeInstanceSettings } from "../../tools/instance-settings.ts";

const secrets = {
  clientId: "docs-client-id",
  clientSecret: "docs-client-secret",
  refreshToken: "docs-refresh-token",
} satisfies DocsSecrets;

const access = "docs-access-token-value";
const documentId = "1A2b3C4d5E6f7G8h9I0jKlMnOpQrStUvWxYz";

function tokenResponse(accessToken = access, status = 200, body?: unknown): Response {
  const payload = body ?? { access_token: accessToken, expires_in: 3600, token_type: "Bearer" };
  return new Response(JSON.stringify(payload), { status });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function documentBody() {
  return {
    documentId,
    title: "Notes",
    tabs: [
      {
        tabProperties: { tabId: "t.0", title: "Tab 1", index: 0 },
        documentTab: {
          body: {
            content: [
              {
                startIndex: 1,
                endIndex: 7,
                paragraph: { elements: [{ textRun: { content: "Hello\n" } }] },
              },
            ],
          },
        },
        childTabs: [
          {
            tabProperties: { tabId: "t.1", title: "Appendix", index: 0 },
            documentTab: {
              body: {
                content: [
                  {
                    startIndex: 1,
                    endIndex: 6,
                    paragraph: { elements: [{ textRun: { content: "More\n" } }] },
                  },
                  {
                    startIndex: 6,
                    endIndex: 12,
                    table: {
                      tableRows: [
                        {
                          tableCells: [
                            { content: [{ paragraph: { elements: [{ textRun: { content: "A\n" } }] } }] },
                            { content: [{ paragraph: { elements: [{ textRun: { content: "B\n" } }] } }] },
                          ],
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        ],
      },
    ],
  };
}

test("a new Google Docs tool names the client secrets and starts shared with Write off", () => {
  const values = defaultSettingValues(tool.settings ?? []);
  assert.deepEqual(values, {
    account: "shared",
    clientId: "DOCS_CLIENT_ID",
    clientSecret: "DOCS_CLIENT_SECRET",
    refreshToken: "",
    write: "off",
    access: "full",
    pickerApiKey: "",
    projectNumber: "",
  });
  assert.equal(docsWriteEnabled(values), false);
  assert.deepEqual(tool.parametersFor?.(values).properties.operation.enum, DOCS_READ_OPERATIONS);
  const enabled = normalizeInstanceSettings(tool, values, "enable");
  assert.equal("error" in enabled, false);
  const withWrite = normalizeInstanceSettings(tool, { ...values, write: "on" }, "save");
  assert.equal("error" in withWrite, false);
  if (!("error" in withWrite)) {
    assert.deepEqual(tool.parametersFor?.(withWrite.values).properties.operation.enum, DOCS_OPERATIONS);
  }
});

test("list_tabs and read refresh once and hide credentials", async () => {
  clearDocsTokens();
  const calls: { url: string; method: string; authorization: string | null }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      authorization: new Headers(init?.headers).get("authorization"),
    });
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    return jsonResponse(documentBody());
  };
  const listed = JSON.parse(await runDocs({ operation: "list_tabs", documentId }, secrets, false, fetchImpl));
  assert.equal(calls.filter((call) => call.url === "https://oauth2.googleapis.com/token").length, 1);
  assert.match(calls.find((call) => call.url.includes("/documents/"))?.url ?? "", /includeTabsContent=true/);
  assert.deepEqual(listed, {
    documentId,
    title: "Notes",
    tabs: [
      { tabId: "t.0", title: "Tab 1", index: 0 },
      { tabId: "t.1", title: "Appendix", index: 0 },
    ],
  });
  const read = JSON.parse(await runDocs({ operation: "read", documentId }, secrets, false, fetchImpl));
  assert.equal(read.text, "Hello\n");
  assert.equal(read.tab, "Tab 1");
  assert.deepEqual(read.tabs, [
    { tabId: "t.0", title: "Tab 1", index: 0 },
    { tabId: "t.1", title: "Appendix", index: 0 },
  ]);
  const appendix = JSON.parse(
    await runDocs({ operation: "read", documentId, tab: "Appendix" }, secrets, false, fetchImpl),
  );
  assert.equal(appendix.text, "More\nA\nB\n");
  assert.equal(appendix.tabs, undefined);
  assert.equal(calls.find((call) => call.url.includes("/documents/"))?.authorization, `Bearer ${access}`);
  assert.equal(JSON.stringify(appendix).includes(access), false);
  assert.equal(JSON.stringify(appendix).includes(secrets.refreshToken), false);
});

test("write stays refused until Write is on, then replaces the tab", async () => {
  clearDocsTokens();
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  const refused = JSON.parse(
    await runDocs({ operation: "write", documentId, text: "Hi\n" }, secrets, false, fetchImpl),
  );
  assert.deepEqual(refused, { error: "Turn on Write in Settings to change a document." });
  assert.equal(calls, 0);

  clearDocsTokens();
  const seen: { method: string; url: string; body: unknown }[] = [];
  const writeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    seen.push({
      method: init?.method ?? "GET",
      url,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    if ((init?.method ?? "GET") === "GET") return jsonResponse(documentBody());
    return jsonResponse({ replies: [{}, {}] });
  };
  const written = JSON.parse(
    await runDocs({ operation: "write", documentId, tab: "Appendix", text: "Hi\n" }, secrets, true, writeFetch),
  );
  assert.equal(seen[0]?.method, "GET");
  assert.match(seen[0]?.url ?? "", /includeTabsContent=true/);
  assert.match(seen[0]?.url ?? "", /endIndex/);
  assert.equal(seen[1]?.method, "POST");
  assert.match(seen[1]?.url ?? "", /:batchUpdate/);
  assert.deepEqual(seen[1]?.body, {
    requests: [
      { deleteContentRange: { range: { startIndex: 1, endIndex: 11, tabId: "t.1" } } },
      { insertText: { text: "Hi", location: { index: 1, tabId: "t.1" } } },
    ],
  });
  assert.equal(written.tab, "Appendix");
  assert.equal(written.characters, 2);
});

test("append posts text at the end of the first tab", async () => {
  clearDocsTokens();
  const seen: { method: string; url: string; body: unknown }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    seen.push({
      method: init?.method ?? "GET",
      url,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return jsonResponse({});
  };
  const result = JSON.parse(
    await runDocs({ operation: "append", documentId, text: "\nNext" }, secrets, true, fetchImpl),
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.method, "POST");
  assert.deepEqual(seen[0]?.body, {
    requests: [{ insertText: { text: "\nNext", endOfSegmentLocation: {} } }],
  });
  assert.equal(result.characters, 5);
  assert.deepEqual(operationsForWrite(false), DOCS_READ_OPERATIONS);
});

test("an empty document is inserted without a delete", async () => {
  clearDocsTokens();
  let body: unknown;
  const fetchImpl: typeof fetch = async (input, init) => {
    if (String(input) === "https://oauth2.googleapis.com/token") return tokenResponse();
    if ((init?.method ?? "GET") === "GET") {
      return jsonResponse({
        documentId,
        title: "Empty",
        tabs: [
          {
            tabProperties: { tabId: "t.0", title: "Tab 1", index: 0 },
            documentTab: { body: { content: [{ startIndex: 1, endIndex: 2, paragraph: { elements: [] } }] } },
          },
        ],
      });
    }
    body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    return jsonResponse({});
  };
  const written = JSON.parse(await runDocs({ operation: "write", documentId, text: "Start" }, secrets, true, fetchImpl));
  assert.deepEqual(body, {
    requests: [{ insertText: { text: "Start", location: { index: 1, tabId: "t.0" } } }],
  });
  assert.equal(written.characters, 5);
});

test("missing arguments never call Google", async () => {
  clearDocsTokens();
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  assert.deepEqual(JSON.parse(await runDocs({ operation: "read" }, secrets, false, fetchImpl)), {
    error: "Pass a document id.",
  });
  assert.deepEqual(JSON.parse(await runDocs({ operation: "read", documentId, tab: 1 }, secrets, false, fetchImpl)), {
    error: "Pass a tab name.",
  });
  assert.deepEqual(JSON.parse(await runDocs({ operation: "write", documentId }, secrets, true, fetchImpl)), {
    error: "Pass the text to write.",
  });
  assert.deepEqual(JSON.parse(await runDocs({ operation: "append", documentId, text: "" }, secrets, true, fetchImpl)), {
    error: "Pass the text to append.",
  });
  assert.equal(calls, 0);
});

test("a missing tab is named and not written", async () => {
  clearDocsTokens();
  let posts = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    if (String(input) === "https://oauth2.googleapis.com/token") return tokenResponse();
    if ((init?.method ?? "GET") === "POST") posts += 1;
    return jsonResponse(documentBody());
  };
  const missing = JSON.parse(
    await runDocs({ operation: "write", documentId, tab: "Missing", text: "Hi" }, secrets, true, fetchImpl),
  );
  assert.deepEqual(missing, { error: "Pass a tab name from list_tabs." });
  assert.equal(posts, 0);
});

test("a missing Worker secret is named and not fetched", async () => {
  let calls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const output = await tool.run({ operation: "list_tabs", documentId }, {} as Env, {
      clientId: "DOCS_CLIENT_ID",
      clientSecret: "DOCS_CLIENT_SECRET",
      refreshToken: "DOCS_REFRESH_TOKEN",
      write: "off",
    });
    assert.deepEqual(JSON.parse(output), { error: "DOCS_CLIENT_ID is not set on the Worker." });
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previous;
  }
});
