import assert from "node:assert/strict";
import test from "node:test";
import {
  clearSheetsTokens,
  operationsForWrite,
  runSheets,
  sheetsWriteEnabled,
  SHEETS_OPERATIONS,
  SHEETS_READ_OPERATIONS,
  type SheetsSecrets,
} from "../../tools/sheets/api.ts";
import tool from "../../tools/sheets/tool.ts";
import { defaultSettingValues, normalizeInstanceSettings } from "../../tools/instance-settings.ts";

const secrets = {
  clientId: "sheets-client-id",
  clientSecret: "sheets-client-secret",
  refreshToken: "sheets-refresh-token",
} satisfies SheetsSecrets;

const access = "sheets-access-token-value";
const spreadsheetId = "1T9rn_Ov3QmkVjKpOZTNbkrV-cKb_JDMHAJnJ1pzZi_I";

function tokenResponse(accessToken = access, status = 200, body?: unknown): Response {
  const payload = body ?? { access_token: accessToken, expires_in: 3600, token_type: "Bearer" };
  return new Response(JSON.stringify(payload), { status });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("a new Google Sheets tool names the client secrets and starts shared with Write off", () => {
  const values = defaultSettingValues(tool.settings ?? []);
  assert.deepEqual(values, {
    account: "shared",
    clientId: "SHEETS_CLIENT_ID",
    clientSecret: "SHEETS_CLIENT_SECRET",
    refreshToken: "",
    write: "off",
    access: "full",
    pickerApiKey: "",
    projectNumber: "",
  });
  assert.equal(sheetsWriteEnabled(values), false);
  assert.deepEqual(tool.parametersFor?.(values).properties.operation.enum, SHEETS_READ_OPERATIONS);
  const enabled = normalizeInstanceSettings(tool, values, "enable");
  assert.equal("error" in enabled, false);
  const withWrite = normalizeInstanceSettings(tool, { ...values, write: "on" }, "save");
  assert.equal("error" in withWrite, false);
  if (!("error" in withWrite)) {
    assert.deepEqual(tool.parametersFor?.(withWrite.values).properties.operation.enum, SHEETS_OPERATIONS);
  }
});

test("list_sheets and read refresh once and hide credentials", async () => {
  clearSheetsTokens();
  const calls: { url: string; method: string; authorization: string | null }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      authorization: new Headers(init?.headers).get("authorization"),
    });
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    if (url.includes("/values/")) {
      return jsonResponse({
        range: "Budget!A1:B2",
        values: [
          ["progetto", "cassa"],
          ["Ask to Design", "banca"],
        ],
      });
    }
    return jsonResponse({
      spreadsheetId,
      properties: { title: "2026_budget" },
      sheets: [
        { properties: { sheetId: 0, title: "Budget", index: 0 } },
        { properties: { sheetId: 1, title: "Notes", index: 1 } },
      ],
    });
  };
  const listed = JSON.parse(await runSheets({ operation: "list_sheets", spreadsheetId }, secrets, false, fetchImpl));
  assert.equal(calls.filter((call) => call.url === "https://oauth2.googleapis.com/token").length, 1);
  assert.deepEqual(listed, {
    spreadsheetId,
    title: "2026_budget",
    sheets: [
      { sheetId: 0, title: "Budget", index: 0 },
      { sheetId: 1, title: "Notes", index: 1 },
    ],
  });
  const read = JSON.parse(
    await runSheets({ operation: "read", spreadsheetId, sheet: "Budget", range: "A1:B2" }, secrets, false, fetchImpl),
  );
  const valueUrl = calls.find((call) => call.url.includes("/values/"))?.url ?? "";
  assert.match(valueUrl, /Budget%21A1%3AB2|Budget!A1%3AB2/);
  assert.equal(calls.find((call) => call.url.includes("/values/"))?.authorization, `Bearer ${access}`);
  assert.deepEqual(read.rows, [
    ["progetto", "cassa"],
    ["Ask to Design", "banca"],
  ]);
  assert.equal(JSON.stringify(read).includes(access), false);
  assert.equal(JSON.stringify(read).includes(secrets.refreshToken), false);
});

test("write stays refused until Write is on", async () => {
  clearSheetsTokens();
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  const refused = JSON.parse(
    await runSheets(
      { operation: "write", spreadsheetId, sheet: "Budget", values: [["a", "b"]] },
      secrets,
      false,
      fetchImpl,
    ),
  );
  assert.deepEqual(refused, { error: "Turn on Write in Settings to change a spreadsheet." });
  assert.equal(calls, 0);

  clearSheetsTokens();
  const seen: { method: string; url: string; body: unknown }[] = [];
  const writeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    seen.push({
      method: init?.method ?? "GET",
      url,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return jsonResponse({
      updatedRange: "Budget!A1:B1",
      updatedRows: 1,
      updatedColumns: 2,
      updatedCells: 2,
    });
  };
  const written = JSON.parse(
    await runSheets(
      { operation: "write", spreadsheetId, sheet: "Budget", values: [["a", "b"]] },
      secrets,
      true,
      writeFetch,
    ),
  );
  assert.equal(seen[0]?.method, "PUT");
  assert.match(seen[0]?.url ?? "", /\/values\//);
  assert.deepEqual(seen[0]?.body, {
    range: "Budget",
    majorDimension: "ROWS",
    values: [["a", "b"]],
  });
  assert.equal(written.updatedCells, 2);
});

test("append posts rows and quotes sheet names", async () => {
  clearSheetsTokens();
  let url = "";
  let body: unknown;
  const fetchImpl: typeof fetch = async (input, init) => {
    if (String(input) === "https://oauth2.googleapis.com/token") return tokenResponse();
    url = String(input);
    body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    return jsonResponse({
      updates: {
        updatedRange: "'Q1 Plan'!A3:B3",
        updatedRows: 1,
        updatedCells: 2,
        tableRange: "'Q1 Plan'!A1:B3",
      },
    });
  };
  const result = JSON.parse(
    await runSheets(
      {
        operation: "append",
        spreadsheetId,
        sheet: "Q1 Plan",
        values: [
          ["x", "y"],
          ["1", "2"],
        ],
      },
      secrets,
      true,
      fetchImpl,
    ),
  );
  assert.match(url, /:append/);
  assert.match(decodeURIComponent(new URL(url).pathname), /'Q1 Plan'/);
  assert.deepEqual((body as { values: string[][] }).values, [
    ["x", "y"],
    ["1", "2"],
  ]);
  assert.equal(result.tableRange, "'Q1 Plan'!A1:B3");
  assert.deepEqual(operationsForWrite(false), SHEETS_READ_OPERATIONS);
});

test("read returns every row without truncating the payload", async () => {
  clearSheetsTokens();
  const values = Array.from({ length: 600 }, (_, i) => [`row-${i}`, `cell-${i}-`.repeat(20)]);
  const fetchImpl: typeof fetch = async (input) => {
    if (String(input) === "https://oauth2.googleapis.com/token") return tokenResponse();
    return jsonResponse({ range: "Budget!A1:B600", values });
  };
  const read = JSON.parse(await runSheets({ operation: "read", spreadsheetId, sheet: "Budget" }, secrets, false, fetchImpl));
  assert.equal(read.rows.length, 600);
  assert.equal(read.truncated, undefined);
  assert.equal(read.rows[599][0], "row-599");
});

test("missing arguments never call Google", async () => {
  clearSheetsTokens();
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  assert.deepEqual(JSON.parse(await runSheets({ operation: "read" }, secrets, false, fetchImpl)), {
    error: "Pass a spreadsheet id.",
  });
  assert.deepEqual(
    JSON.parse(await runSheets({ operation: "read", spreadsheetId }, secrets, false, fetchImpl)),
    { error: "Pass a sheet name." },
  );
  assert.deepEqual(
    JSON.parse(await runSheets({ operation: "write", spreadsheetId, sheet: "A" }, secrets, true, fetchImpl)),
    { error: "Pass the rows to write." },
  );
  assert.equal(calls, 0);
});

test("a missing Worker secret is named and not fetched", async () => {
  let calls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const output = await tool.run({ operation: "list_sheets", spreadsheetId }, {} as Env, {
      clientId: "SHEETS_CLIENT_ID",
      clientSecret: "SHEETS_CLIENT_SECRET",
      refreshToken: "SHEETS_REFRESH_TOKEN",
      write: "off",
    });
    assert.deepEqual(JSON.parse(output), { error: "SHEETS_CLIENT_ID is not set on the Worker." });
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previous;
  }
});
