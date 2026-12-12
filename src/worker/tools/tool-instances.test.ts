import assert from "node:assert/strict";
import test from "node:test";
import { isSecretName, normalizeInstanceSettings, readRequestUrl } from "../../tools/instance-settings.ts";
import { acceptHttpSettings, buildHttpCall, httpParameters } from "../../tools/http-request/settings.ts";
import { performHttpRequest } from "../../tools/http-request/request.ts";
import { describeConnection, packQueryResult, readQuery, redactError, runPostgresQuery } from "../../tools/postgres/query.ts";
import type { ToolPlugin, ToolSettingValue } from "../../tools/types.ts";

const httpValues = {
  method: "GET",
  url: "https://example.com/orders/{id}",
  headers: [{ name: "Accept", value: "application/json" }],
  body: "",
  secrets: [{ name: "HTTP_ORDERS", header: "Authorization", scheme: "Bearer" }],
} satisfies Record<string, ToolSettingValue>;

test("a connection name has to use the plugin prefix", () => {
  assert.equal(isSecretName("POSTGRES_APP", "POSTGRES_"), true);
  assert.equal(isSecretName("POSTGRES_", "POSTGRES_"), false);
  assert.equal(isSecretName("SESSION_SECRET", "POSTGRES_"), false);
  assert.equal(isSecretName("postgres_app", "POSTGRES_"), false);
  const plugin = {
    settings: [
      {
        type: "secret" as const,
        key: "connection",
        label: "Connection",
        description: "",
        prefix: "POSTGRES_",
        optional: true,
      },
    ],
    acceptSettings(values: Record<string, ToolSettingValue>, mode: "save" | "enable") {
      if (mode === "enable" && values.connection === "") return { error: "Name the connection." };
      return { values };
    },
  } as ToolPlugin;
  const saved = normalizeInstanceSettings(plugin, { connection: "POSTGRES_APP" }, "save");
  assert.equal("error" in saved, false);
  const rejected = normalizeInstanceSettings(plugin, { connection: "SESSION_SECRET" }, "save");
  assert.deepEqual(rejected, {
    error: "Connection starts with POSTGRES_ and uses capitals, numbers, and underscores.",
  });
  const missing = normalizeInstanceSettings(plugin, { connection: "" }, "enable");
  assert.deepEqual(missing, { error: "Name the connection." });
});

test("an HTTP URL keeps the host fixed and turns placeholders into arguments", () => {
  assert.equal("error" in readRequestUrl("https://user:pass@example.com/orders"), true);
  assert.equal("error" in readRequestUrl("https://{host}/orders"), true);
  assert.equal("error" in readRequestUrl("http://example.com/orders"), true);
  const local = readRequestUrl("http://127.0.0.1:8080/orders/{id}");
  assert.equal("error" in local, false);
  const read = readRequestUrl("https://example.com/orders/{id}?q={q}");
  assert.deepEqual(read, {
    url: "https://example.com/orders/{id}?q={q}",
    names: ["id", "q"],
    optionalNames: [],
  });
  const optional = readRequestUrl("https://example.com/orders/{id}?q={q}&filter={filter?}");
  assert.deepEqual(optional, {
    url: "https://example.com/orders/{id}?q={q}&filter={filter?}",
    names: ["id", "q", "filter"],
    optionalNames: ["filter"],
  });
  assert.equal("error" in readRequestUrl("https://example.com/orders/{id?}"), true);

  const accepted = acceptHttpSettings(httpValues, "enable");
  assert.equal("error" in accepted, false);
  if ("error" in accepted) return;
  assert.deepEqual(httpParameters(accepted.values).required, ["id"]);
  const posted = acceptHttpSettings({ ...httpValues, method: "POST", body: "{\"order\":\"{id}\"}" }, "enable");
  assert.equal("error" in posted, false);
  if ("error" in posted) return;
  assert.deepEqual(httpParameters(posted.values).required, ["id"]);
  const withBody = acceptHttpSettings({ ...httpValues, method: "GET", body: "{\"id\":1}" }, "save");
  assert.deepEqual(withBody, { error: "A GET or DELETE request has no body." });
});

test("an HTTP GET drops omitted optional query parameters", () => {
  const values = {
    ...httpValues,
    url: "https://example.com/orders/{id}?q={q}&filter={filter?}&page={page?}",
  };
  const params = httpParameters(values);
  assert.deepEqual(params.required, ["id", "q"]);

  const withoutOptional = buildHttpCall(values, { id: "12", q: "open" }, { HTTP_ORDERS: "secret" });
  assert.equal("error" in withoutOptional, false);
  if ("error" in withoutOptional) return;
  assert.equal(withoutOptional.call.url, "https://example.com/orders/12?q=open");

  const withOptional = buildHttpCall(
    values,
    { id: "12", q: "open", filter: "vip", page: "2" },
    { HTTP_ORDERS: "secret" },
  );
  assert.equal("error" in withOptional, false);
  if ("error" in withOptional) return;
  assert.equal(withOptional.call.url, "https://example.com/orders/12?q=open&filter=vip&page=2");
});

test("the request puts the secret on its header and fills the path", async () => {
  const secret = "super-secret-token";
  const built = buildHttpCall(httpValues, { id: "a/b" }, { HTTP_ORDERS: secret });
  assert.equal("error" in built, false);
  if ("error" in built) return;
  assert.equal(built.call.url, "https://example.com/orders/a%2Fb");
  assert.equal(built.call.url.includes(secret), false);
  assert.deepEqual(built.call.headers, [
    ["accept", "application/json"],
    ["authorization", `Bearer ${secret}`],
  ]);
  assert.equal(JSON.stringify(built.call.url).includes(secret), false);
  const nested = buildHttpCall(
    { ...httpValues, method: "POST", body: "{\"id\":\"{id}\",\"q\":\"{q}\"}", url: "https://example.com/orders/{id}" },
    { id: "{q}", q: "kept" },
    { HTTP_ORDERS: secret },
  );
  assert.equal("error" in nested, false);
  if ("error" in nested) return;
  assert.equal(nested.call.body, "{\"id\":\"{q}\",\"q\":\"kept\"}");

  const wide = "x".repeat(600);
  const posted = buildHttpCall(
    { ...httpValues, method: "POST", url: "https://example.com/sync", body: "{\"rows\":{rows}}" },
    { rows: wide },
    { HTTP_ORDERS: secret },
  );
  assert.equal("error" in posted, false);
  if ("error" in posted) return;
  assert.equal(posted.call.body, `{"rows":${wide}}`);
  const pathTooLong = buildHttpCall(httpValues, { id: "x".repeat(501) }, { HTTP_ORDERS: secret });
  assert.deepEqual(pathTooLong, { error: "id is too long." });

  let seenUrl = "";
  const result = await performHttpRequest(httpValues, { id: "12" }, { HTTP_ORDERS: secret }, async (url, init) => {
    seenUrl = String(url);
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${secret}`);
    return new Response("{\"ok\":true}", { status: 200 });
  });
  assert.equal(seenUrl.includes(secret), false);
  assert.equal(result.includes(secret), false);
  assert.deepEqual(JSON.parse(result), { status: 200, body: "{\"ok\":true}" });

  const failed = await performHttpRequest(httpValues, { id: "12" }, { HTTP_ORDERS: secret }, async () => {
    throw new Error(`connect failed https://example.com/orders/12 Authorization ${secret}`);
  });
  assert.equal(JSON.parse(failed).error, "The request failed.");
  assert.equal(failed.includes(secret), false);
  assert.equal(failed.includes("example.com"), false);

  const seen: string[] = [];
  const sameHost = await performHttpRequest(httpValues, { id: "12" }, { HTTP_ORDERS: secret }, async (url, init) => {
    seen.push(String(url));
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${secret}`);
    if (seen.length === 1) return new Response(null, { status: 302, headers: { location: "https://example.com/orders/final" } });
    return new Response("{\"ok\":true}", { status: 200 });
  });
  assert.deepEqual(seen, ["https://example.com/orders/12", "https://example.com/orders/final"]);
  assert.deepEqual(JSON.parse(sameHost), { status: 200, body: "{\"ok\":true}" });

  let crossed = 0;
  const otherHost = await performHttpRequest(httpValues, { id: "12" }, { HTTP_ORDERS: secret }, async () => {
    crossed += 1;
    return new Response(null, { status: 302, headers: { location: `https://evil.example/steal?token=${secret}` } });
  });
  assert.equal(crossed, 1);
  assert.equal(JSON.parse(otherHost).error, "The request was redirected.");
  assert.equal(otherHost.includes(secret), false);
  assert.equal(otherHost.includes("evil.example"), false);

  const open = { ...httpValues, secrets: [] };
  const json = await performHttpRequest(open, { id: "12" }, {}, async () => {
    return new Response("[{\"id\":1}]", { status: 200, headers: { "content-type": "application/json; charset=utf-8" } });
  });
  assert.deepEqual(JSON.parse(json), { status: 200, body: [{ id: 1 }] });
  const rows = Array.from({ length: 400 }, (_, index) => ({ id: index, title: "x".repeat(40) }));
  const raw = JSON.stringify(rows);
  assert.equal(raw.length > 12_000, true);
  const list = await performHttpRequest(open, { id: "12" }, {}, async () => {
    return new Response(raw, { status: 200, headers: { "content-type": "application/json" } });
  });
  assert.deepEqual(JSON.parse(list), { status: 200, body: rows });
  const prose = await performHttpRequest(open, { id: "12" }, {}, async () => {
    return new Response("hello", { status: 200, headers: { "content-type": "text/plain" } });
  });
  assert.deepEqual(JSON.parse(prose), { status: 200, body: "hello" });
  const broken = await performHttpRequest(open, { id: "12" }, {}, async () => {
    return new Response("nope", { status: 200, headers: { "content-type": "application/json" } });
  });
  assert.deepEqual(JSON.parse(broken), { status: 200, body: "nope" });
  const image = await performHttpRequest(open, { id: "12" }, {}, async () => {
    return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "image/png" } });
  });
  assert.deepEqual(JSON.parse(image), { status: 200, type: "image/png", bytes: 4 });
  assert.equal(image.includes("body"), false);
});

test("a connection lookup names the binding and leaves the string out", () => {
  const secret = "postgres://app:s3cret@localhost/app";
  const found = describeConnection({ POSTGRES_APP: secret, SESSION_SECRET: "other" }, "POSTGRES_APP", "POSTGRES_");
  assert.equal(found.connectionString, secret);
  assert.equal(found.detail.includes(secret), false);
  assert.equal(found.detail.includes("s3cret"), false);
  assert.match(found.detail, /POSTGRES_APP is on the Worker as string/);
  assert.match(found.detail, /POSTGRES_ bindings: POSTGRES_APP/);

  const hyperdrive = describeConnection(
    { POSTGRES_APP: { connectionString: secret } },
    "POSTGRES_APP",
    "POSTGRES_",
  );
  assert.equal(hyperdrive.connectionString, secret);
  assert.equal(hyperdrive.detail.includes("s3cret"), false);
  assert.match(hyperdrive.detail, /as hyperdrive/);

  const missing = describeConnection({ POSTGRES_OTHER: "x" }, "POSTGRES_APP", "POSTGRES_");
  assert.equal(missing.connectionString, null);
  assert.equal(missing.detail.includes("x"), false);
  assert.match(missing.detail, /The connection is not set on the Worker/);
  assert.match(missing.detail, /POSTGRES_APP is missing/);
  assert.match(missing.detail, /POSTGRES_ bindings: POSTGRES_OTHER/);

  const rejected = describeConnection({}, "postgres_app", "POSTGRES_");
  assert.match(rejected.detail, /postgres_app is rejected/);
  assert.match(rejected.detail, /POSTGRES_ bindings: none/);
});

test("a query drops the connection string from an error and caps the rows", async () => {
  const secret = "s3cret";
  const missing = JSON.parse(await runPostgresQuery({ sql: "select 1" }, null, async () => ({ rows: [], rowCount: 0 })));
  assert.equal(missing.error, "The connection is not set on the Worker.");
  const failed = JSON.parse(
    await runPostgresQuery({ sql: "select 1", params: ["north"] }, `postgres://app:${secret}@localhost/app`, async (sql, params) => {
      assert.equal(sql, "select 1");
      assert.deepEqual(params, ["north"]);
      throw new Error(`connect failed postgres://app:${secret}@localhost/app`);
    }),
  );
  assert.equal(String(failed.error).includes(secret), false);
  assert.match(failed.error, /postgres:\/\/…/);
  assert.equal(readQuery({ sql: "select 1", params: [{ id: 1 }] }).error, "Pass only text, numbers, yes or no, and null.");
  const packed = JSON.parse(packQueryResult(Array.from({ length: 101 }, (_, index) => ({ index })), 101));
  assert.equal(packed.rows.length, 100);
  assert.equal(packed.truncated, true);
  assert.equal(redactError(new Error(`failed postgres://app:${secret}@db/app`)).includes(secret), false);
});
