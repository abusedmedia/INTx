import assert from "node:assert/strict";
import test from "node:test";
import { TRELLO_OPERATIONS, runTrello, type TrelloSecrets } from "../../tools/trello/api.ts";
import tool from "../../tools/trello/tool.ts";
import { defaultSettingValues, normalizeInstanceSettings } from "../../tools/instance-settings.ts";

const secrets = {
  apiKey: "trello-api-key",
  token: "trello-member-token",
} satisfies TrelloSecrets;

const boardId = "5abbe4b7ddc1b351ef961414";
const listId = "5abbe4b7ddc1b351ef961415";
const cardId = "5abbe4b7ddc1b351ef961416";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function cardBody(extra?: Record<string, unknown>) {
  return {
    id: cardId,
    name: "Write the notes",
    closed: false,
    idList: listId,
    idBoard: boardId,
    due: "2026-11-02T00:00:00.000Z",
    dueComplete: false,
    shortUrl: "https://trello.com/c/H0TZyzbK",
    url: "https://trello.com/c/H0TZyzbK/4-write-the-notes",
    desc: "Bring the draft.",
    ...extra,
  };
}

test("a new Trello tool names the two Worker secrets", () => {
  const values = defaultSettingValues(tool.settings ?? []);
  assert.deepEqual(values, {
    apiKey: "TRELLO_API_KEY",
    token: "TRELLO_TOKEN",
  });
  const enabled = normalizeInstanceSettings(tool, values, "enable");
  assert.equal("error" in enabled, false);
  assert.deepEqual(tool.parameters.properties.operation.enum, TRELLO_OPERATIONS);
  const rejected = normalizeInstanceSettings(tool, { ...values, token: "TOOL_TRELLO" }, "save");
  assert.equal("error" in rejected, true);
});

test("list_boards uses the member token and hides it", async () => {
  const calls: { url: string; method: string; authorization: string; redirect: RequestRedirect | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      authorization: headers.get("authorization") ?? "",
      redirect: init?.redirect,
    });
    return jsonResponse([
      {
        id: boardId,
        name: "Platform",
        closed: false,
        shortUrl: "https://trello.com/b/dQHqCohZ",
        url: "https://evil.example/board",
        desc: secrets.token,
      },
    ]);
  };
  const result = await runTrello({ operation: "list_boards" }, secrets, fetchImpl);
  const url = new URL(calls[0]?.url ?? "");
  assert.equal(url.origin + url.pathname, "https://api.trello.com/1/members/me/boards");
  assert.equal(url.searchParams.get("filter"), "open");
  assert.equal(url.searchParams.get("fields"), "name,closed,shortUrl,url");
  assert.equal(url.searchParams.has("key"), false);
  assert.equal(url.searchParams.has("token"), false);
  assert.equal(calls[0]?.authorization, `OAuth oauth_consumer_key="${secrets.apiKey}", oauth_token="${secrets.token}"`);
  assert.equal(calls[0]?.redirect, "manual");
  assert.equal(result.includes(secrets.token), false);
  assert.equal(result.includes(secrets.apiKey), false);
  assert.deepEqual(JSON.parse(result), {
    boards: [{ id: boardId, name: "Platform", closed: false, url: "https://trello.com/b/dQHqCohZ" }],
  });
});

test("reads use the Trello path for that operation", async () => {
  const cases: { args: Record<string, unknown>; pathname: string; query: Record<string, string> }[] = [
    {
      args: { operation: "list_lists", boardId },
      pathname: `/1/boards/${boardId}/lists`,
      query: { filter: "open", fields: "name,closed" },
    },
    {
      args: { operation: "list_cards", listId },
      pathname: `/1/lists/${listId}/cards`,
      query: { filter: "open", fields: "name,closed,idList,idBoard,due,dueComplete,shortUrl,url" },
    },
    {
      args: { operation: "list_cards", boardId },
      pathname: `/1/boards/${boardId}/cards`,
      query: { filter: "open", fields: "name,closed,idList,idBoard,due,dueComplete,shortUrl,url" },
    },
    {
      args: { operation: "list_cards", listId, boardId },
      pathname: `/1/lists/${listId}/cards`,
      query: { filter: "open", fields: "name,closed,idList,idBoard,due,dueComplete,shortUrl,url" },
    },
    {
      args: { operation: "get_card", cardId: "H0TZyzbK" },
      pathname: "/1/cards/H0TZyzbK",
      query: { fields: "name,desc,closed,idList,idBoard,due,dueComplete,shortUrl,url" },
    },
  ];
  for (const item of cases) {
    let seen: URL | null = null;
    const fetchImpl: typeof fetch = async (input) => {
      seen = new URL(String(input));
      if (item.pathname.endsWith("/lists")) {
        return jsonResponse([{ id: listId, name: "Doing", closed: false, idBoard: boardId }]);
      }
      if (item.pathname.includes("/cards") && item.args.operation === "get_card") return jsonResponse(cardBody());
      return jsonResponse([cardBody()]);
    };
    const result = JSON.parse(await runTrello(item.args, secrets, fetchImpl));
    assert.equal(seen?.pathname, item.pathname);
    for (const [key, value] of Object.entries(item.query)) assert.equal(seen?.searchParams.get(key), value);
    if (item.args.operation === "list_lists") assert.equal(result.lists[0].name, "Doing");
    if (item.args.operation === "get_card") {
      assert.equal(result.desc, "Bring the draft.");
      assert.equal(result.url, "https://trello.com/c/H0TZyzbK");
      assert.equal(result.listId, listId);
    }
    if (item.args.operation === "list_cards") assert.equal(result.cards[0].desc, undefined);
  }
});

test("search stays on the search route", async () => {
  let seen: URL | null = null;
  const fetchImpl: typeof fetch = async (input) => {
    seen = new URL(String(input));
    return jsonResponse({
      cards: [cardBody()],
      boards: [{ id: boardId, name: "Platform", closed: false, shortUrl: "https://trello.com/b/dQHqCohZ" }],
    });
  };
  const result = JSON.parse(await runTrello({ operation: "search", query: " notes ", boardId }, secrets, fetchImpl));
  assert.equal(seen?.pathname, "/1/search");
  assert.equal(seen?.searchParams.get("query"), "notes");
  assert.equal(seen?.searchParams.get("modelTypes"), "cards,boards");
  assert.equal(seen?.searchParams.get("cards_limit"), "20");
  assert.equal(seen?.searchParams.get("idBoards"), boardId);
  assert.equal(seen?.searchParams.get("partial"), "true");
  assert.equal(result.cards[0].id, cardId);
  assert.equal(result.boards[0].url, "https://trello.com/b/dQHqCohZ");
});

test("writes send a JSON body and no credential in the URL", async () => {
  const cases: { args: Record<string, unknown>; method: string; pathname: string; body: unknown }[] = [
    {
      args: { operation: "create_card", listId, name: "Write the notes", desc: "Bring the draft.", due: "2026-11-02" },
      method: "POST",
      pathname: "/1/cards",
      body: { idList: listId, name: "Write the notes", pos: "bottom", desc: "Bring the draft.", due: "2026-11-02" },
    },
    {
      args: { operation: "update_card", cardId, name: "Rename" },
      method: "PUT",
      pathname: `/1/cards/${cardId}`,
      body: { name: "Rename" },
    },
    {
      args: { operation: "update_card", cardId, desc: "" },
      method: "PUT",
      pathname: `/1/cards/${cardId}`,
      body: { desc: "" },
    },
    {
      args: { operation: "move_card", cardId, listId, boardId },
      method: "PUT",
      pathname: `/1/cards/${cardId}`,
      body: { idList: listId, idBoard: boardId },
    },
    {
      args: { operation: "comment", cardId, text: "Looks good" },
      method: "POST",
      pathname: `/1/cards/${cardId}/actions/comments`,
      body: { text: "Looks good" },
    },
    {
      args: { operation: "archive", cardId },
      method: "PUT",
      pathname: `/1/cards/${cardId}`,
      body: { closed: true },
    },
    {
      args: { operation: "create_list", boardId, name: "Doing" },
      method: "POST",
      pathname: "/1/lists",
      body: { name: "Doing", idBoard: boardId, pos: "bottom" },
    },
  ];
  for (const item of cases) {
    let seen: { url: URL; method: string; body: string; type: string | null } | null = null;
    const fetchImpl: typeof fetch = async (input, init) => {
      seen = {
        url: new URL(String(input)),
        method: init?.method ?? "GET",
        body: String(init?.body ?? ""),
        type: new Headers(init?.headers).get("content-type"),
      };
      if (item.args.operation === "comment") {
        return jsonResponse({
          id: "5abbe4b7ddc1b351ef961417",
          date: "2026-10-30T12:00:00.000Z",
          data: { text: "Looks good", card: { id: cardId } },
        });
      }
      if (item.args.operation === "create_list") return jsonResponse({ id: listId, name: "Doing", closed: false });
      return jsonResponse(cardBody(item.args.operation === "archive" ? { closed: true } : {}));
    };
    const result = JSON.parse(await runTrello(item.args, secrets, fetchImpl));
    assert.equal(seen?.method, item.method);
    assert.equal(seen?.url.pathname, item.pathname);
    assert.equal(seen?.url.search, "");
    assert.equal(seen?.type, "application/json");
    assert.deepEqual(JSON.parse(seen?.body ?? ""), item.body);
    assert.equal(JSON.stringify(result).includes(secrets.token), false);
    if (item.args.operation === "comment") assert.equal(result.text, "Looks good");
    if (item.args.operation === "create_list") assert.equal(result.id, listId);
    if (item.args.operation === "archive") assert.equal(result.closed, true);
  }
});

test("a long card list is cut to 50", async () => {
  const fetchImpl: typeof fetch = async () => jsonResponse(Array.from({ length: 60 }, (_, index) => cardBody({ id: boardId.slice(0, 20) + String(index).padStart(4, "0"), name: `Card ${index}` })));
  const result = JSON.parse(await runTrello({ operation: "list_cards", listId }, secrets, fetchImpl));
  assert.equal(result.cards.length, 50);
  assert.equal(result.truncated, true);
});

test("a long description is cut", async () => {
  const fetchImpl: typeof fetch = async () => jsonResponse(cardBody({ desc: "x".repeat(5_000) }));
  const result = JSON.parse(await runTrello({ operation: "get_card", cardId }, secrets, fetchImpl));
  assert.equal(result.desc.length, 4_000);
  assert.equal(result.truncated, true);
});

test("a refused call returns Trello's message and drops the token", async () => {
  const fetchImpl: typeof fetch = async () => jsonResponse({ message: `invalid id ${secrets.token}` }, 400);
  const result = await runTrello({ operation: "get_card", cardId }, secrets, fetchImpl);
  assert.match(result, /invalid id/);
  assert.equal(result.includes(secrets.token), false);
});

test("a rejected token stops with a fixed message", async () => {
  const fetchImpl: typeof fetch = async () => jsonResponse({ message: secrets.token }, 401);
  const result = JSON.parse(await runTrello({ operation: "list_boards" }, secrets, fetchImpl));
  assert.deepEqual(result, { error: "Trello refused the token." });
});

test("rate limiting is named", async () => {
  const fetchImpl: typeof fetch = async () => jsonResponse({ message: "Rate limit exceeded" }, 429);
  const result = JSON.parse(await runTrello({ operation: "search", query: "notes" }, secrets, fetchImpl));
  assert.deepEqual(result, { error: "Trello is rate limiting this call." });
});

test("missing arguments never call Trello", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  const cases: Record<string, unknown>[] = [
    { operation: "explode" },
    { operation: "list_lists", boardId: "../secret" },
    { operation: "list_cards" },
    { operation: "get_card" },
    { operation: "search" },
    { operation: "create_card", listId },
    { operation: "update_card", cardId },
    { operation: "update_card", cardId, due: "tomorrow" },
    { operation: "move_card", cardId },
    { operation: "comment", cardId, text: " " },
    { operation: "archive" },
    { operation: "create_list", boardId },
  ];
  for (const args of cases) {
    const result = JSON.parse(await runTrello(args, secrets, fetchImpl));
    assert.equal(typeof result.error, "string");
    assert.equal(result.error.length > 0, true);
  }
  assert.equal(calls, 0);
});

test("a secret that cannot go in the header is refused", async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  const result = JSON.parse(await runTrello({ operation: "list_boards" }, { ...secrets, token: 'token"injected' }, fetchImpl));
  assert.deepEqual(result, { error: "The token is not usable." });
  assert.equal(calls, 0);
});

test("a redirect is not followed", async () => {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    urls.push(String(input));
    assert.equal(init?.redirect, "manual");
    return new Response(null, { status: 302, headers: { Location: "https://evil.example/steal" } });
  };
  const result = JSON.parse(await runTrello({ operation: "list_boards" }, secrets, fetchImpl));
  assert.deepEqual(result, { error: "Trello redirected the request." });
  assert.equal(urls.length, 1);
});

test("a missing Worker secret is named and not fetched", async () => {
  let calls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const output = await tool.run({ operation: "list_boards" }, {} as Env, {
      apiKey: "TRELLO_API_KEY",
      token: "TRELLO_TOKEN",
    });
    assert.deepEqual(JSON.parse(output), { error: "TRELLO_API_KEY is not set on the Worker." });
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previous;
  }
});
