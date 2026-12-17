import assert from "node:assert/strict";
import test from "node:test";
import { readConnectionRequired, readPickerRequired } from "../../tools/connection.ts";
import driveTool from "../../tools/drive/tool.ts";
import { docsGrantCovers, DOCS_READ_SCOPE, DOCS_WRITE_SCOPE } from "../../tools/docs/api.ts";
import { clearDriveTokens, DRIVE_FILE_SCOPE, DRIVE_SCOPE, driveGrantCovers } from "../../tools/drive/api.ts";
import { grantedScopeFor, scopeHasFullDrive } from "../../tools/google-access.ts";
import { SPREADSHEET_MIME } from "../../tools/google-access.ts";
import { runSheets } from "../../tools/sheets/api.ts";
import { readStoredSettings } from "../../tools/instance-settings.ts";
import { clearSheetsTokens, sheetsGrantCovers, SHEETS_READ_SCOPE, SHEETS_WRITE_SCOPE } from "../../tools/sheets/api.ts";
import { encryptSecret } from "../auth/crypto.ts";
import { pickRefreshSource, runDriveTool, runSheetsTool } from "./google-file-run.ts";
import { toolUsesConnection } from "../../tools/connection.ts";

const SESSION = "session-secret-value";

test("drive, sheets, and docs use a connection", () => {
  assert.equal(toolUsesConnection("drive"), true);
  assert.equal(toolUsesConnection("sheets"), true);
  assert.equal(toolUsesConnection("docs"), true);
  assert.equal(toolUsesConnection("gmail"), true);
  assert.equal(toolUsesConnection("mcp_server"), true);
  assert.equal(toolUsesConnection("dropbox"), false);
});

test("a missing account stays shared and keeps the saved refresh token name", () => {
  const stored = readStoredSettings(
    driveTool,
    JSON.stringify({
      clientId: "DRIVE_CLIENT_ID",
      clientSecret: "DRIVE_CLIENT_SECRET",
      refreshToken: "DRIVE_REFRESH_TOKEN",
    }),
  );
  assert.equal(stored.account, "shared");
  assert.equal(stored.refreshToken, "DRIVE_REFRESH_TOKEN");
});

test("personal never uses the worker secret, and a short scope asks to connect", () => {
  assert.equal(
    pickRefreshSource({ mode: "personal", userId: "user-1", grant: null, scopeOk: false, workerReady: true }),
    "connection",
  );
  assert.equal(
    pickRefreshSource({ mode: "personal", userId: "", grant: { scope: "x" }, scopeOk: true, workerReady: true }),
    "connection",
  );
  assert.equal(
    pickRefreshSource({ mode: "shared", userId: "", grant: null, scopeOk: false, workerReady: true }),
    "secret",
  );
  assert.equal(
    pickRefreshSource({ mode: "shared", userId: "", grant: { scope: SHEETS_READ_SCOPE }, scopeOk: false, workerReady: true }),
    "connection",
  );
  assert.equal(sheetsGrantCovers(SHEETS_READ_SCOPE, false), true);
  assert.equal(sheetsGrantCovers(SHEETS_READ_SCOPE, true), false);
  assert.equal(sheetsGrantCovers(SHEETS_WRITE_SCOPE, true), true);
  assert.equal(sheetsGrantCovers(`${SHEETS_WRITE_SCOPE} extra`, false), true);
  assert.equal(docsGrantCovers(DOCS_READ_SCOPE, true), false);
  assert.equal(docsGrantCovers(DOCS_WRITE_SCOPE, false), true);
  assert.equal(driveGrantCovers(DRIVE_SCOPE, "full"), true);
  assert.equal(driveGrantCovers(DRIVE_FILE_SCOPE, "full"), false);
  assert.equal(driveGrantCovers(DRIVE_FILE_SCOPE, "picker"), true);
  assert.equal(driveGrantCovers(DRIVE_SCOPE, "picker"), false);
  assert.equal(driveGrantCovers(`${DRIVE_FILE_SCOPE} ${DRIVE_SCOPE}`, "picker"), false);
  assert.equal(scopeHasFullDrive(DRIVE_FILE_SCOPE), false);
  assert.equal(sheetsGrantCovers(`${DRIVE_FILE_SCOPE} ${SHEETS_READ_SCOPE}`, false, "picker"), true);
  assert.equal(sheetsGrantCovers(SHEETS_READ_SCOPE, false, "picker"), false);
  assert.equal(docsGrantCovers(`${DRIVE_FILE_SCOPE} ${DOCS_WRITE_SCOPE}`, false, "picker"), true);
  assert.equal("error" in grantedScopeFor(DRIVE_FILE_SCOPE, DRIVE_SCOPE), true);
  assert.deepEqual(grantedScopeFor(DRIVE_FILE_SCOPE, DRIVE_FILE_SCOPE), { scope: DRIVE_FILE_SCOPE });
  assert.deepEqual(grantedScopeFor(DRIVE_SCOPE, DRIVE_SCOPE), { scope: DRIVE_SCOPE });
});

test("a shared drive uses the worker secret when nobody has connected", async () => {
  clearDriveTokens();
  let refresh = "";
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com")) {
      refresh = new URLSearchParams(String(init?.body)).get("refresh_token") ?? "";
      return json({ access_token: "access", expires_in: 3600 });
    }
    return json({ files: [] });
  }) as typeof fetch;
  try {
    const output = await runDriveTool(
      grantEnv(null, {
        DRIVE_CLIENT_ID: "client",
        DRIVE_CLIENT_SECRET: "secret",
        DRIVE_REFRESH_TOKEN: "worker-refresh",
      }),
      "tdrive0123456789abcd",
      "Drive",
      {
        account: "shared",
        clientId: "DRIVE_CLIENT_ID",
        clientSecret: "DRIVE_CLIENT_SECRET",
        refreshToken: "DRIVE_REFRESH_TOKEN",
      },
      { operation: "list" },
      { userId: "" },
    );
    assert.equal(refresh, "worker-refresh");
    assert.equal(JSON.parse(output).folderId, "root");
  } finally {
    globalThis.fetch = previous;
  }
});

test("a personal drive ignores the worker secret", async () => {
  clearDriveTokens();
  let calls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return json({});
  }) as typeof fetch;
  try {
    const output = await runDriveTool(
      grantEnv(null, {
        DRIVE_CLIENT_ID: "client",
        DRIVE_CLIENT_SECRET: "secret",
        DRIVE_REFRESH_TOKEN: "worker-refresh",
      }),
      "tdrive0123456789abcd",
      "Drive",
      {
        account: "personal",
        clientId: "DRIVE_CLIENT_ID",
        clientSecret: "DRIVE_CLIENT_SECRET",
        refreshToken: "DRIVE_REFRESH_TOKEN",
      },
      { operation: "list" },
      { userId: "user-1" },
    );
    assert.equal(calls, 0);
    assert.equal(readConnectionRequired(output)?.mode, "personal");
  } finally {
    globalThis.fetch = previous;
  }
});

test("a sheets grant that cannot write asks to connect again", async () => {
  clearSheetsTokens();
  let calls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return json({});
  }) as typeof fetch;
  try {
    const output = await runSheetsTool(
      grantEnv(
        {
          provider: "sheets",
          refresh_token: await encryptSecret(SESSION, "grant-refresh"),
          scope: SHEETS_READ_SCOPE,
          resource: "",
          issuer: "",
          token_endpoint: "",
          client_id: "",
          client_secret: "",
          access_token: "",
          access_expires_at: "",
        },
        {
          SHEETS_CLIENT_ID: "client",
          SHEETS_CLIENT_SECRET: "secret",
          SHEETS_REFRESH_TOKEN: "worker-refresh",
        },
      ),
      "tsheets0123456789abc",
      "Sheets",
      {
        account: "shared",
        clientId: "SHEETS_CLIENT_ID",
        clientSecret: "SHEETS_CLIENT_SECRET",
        refreshToken: "SHEETS_REFRESH_TOKEN",
        write: "on",
      },
      { operation: "read", spreadsheetId: "sheet", sheet: "Tab" },
      { userId: "owner" },
    );
    assert.equal(calls, 0);
    assert.equal(readConnectionRequired(output)?.mode, "shared");
  } finally {
    globalThis.fetch = previous;
  }
});

test("a named refresh token that is not on the worker is an error for a shared account", async () => {
  const output = await runDriveTool(
    grantEnv(null, { DRIVE_CLIENT_ID: "client", DRIVE_CLIENT_SECRET: "secret" }),
    "tdrive0123456789abcd",
    "Drive",
    {
      account: "shared",
      clientId: "DRIVE_CLIENT_ID",
      clientSecret: "DRIVE_CLIENT_SECRET",
      refreshToken: "DRIVE_REFRESH_TOKEN",
    },
    { operation: "list" },
  );
  assert.deepEqual(JSON.parse(output), { error: "DRIVE_REFRESH_TOKEN is not set on the Worker." });
});

test("picker mode does not use the worker refresh token", async () => {
  const output = await runDriveTool(
    grantEnv(null, { DRIVE_CLIENT_ID: "client", DRIVE_CLIENT_SECRET: "secret", DRIVE_REFRESH_TOKEN: "worker-refresh" }),
    "tdrive0123456789abcd",
    "Drive",
    {
      account: "shared",
      access: "picker",
      clientId: "DRIVE_CLIENT_ID",
      clientSecret: "DRIVE_CLIENT_SECRET",
      refreshToken: "DRIVE_REFRESH_TOKEN",
    },
    { operation: "list" },
    { userId: "owner" },
  );
  assert.equal(readConnectionRequired(output)?.mode, "shared");
});

test("picker drive with no chosen files asks to choose them", async () => {
  clearDriveTokens();
  let calls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return json({});
  }) as typeof fetch;
  try {
    const output = await runDriveTool(
      grantEnv(
        {
          provider: "drive",
          refresh_token: await encryptSecret(SESSION, "grant-refresh"),
          scope: DRIVE_FILE_SCOPE,
          resource: "",
          issuer: "",
          token_endpoint: "",
          client_id: "",
          client_secret: "",
          access_token: "",
          access_expires_at: "",
        },
        { DRIVE_CLIENT_ID: "client", DRIVE_CLIENT_SECRET: "secret" },
        [],
      ),
      "tdrive0123456789abcd",
      "Drive",
      {
        account: "shared",
        access: "picker",
        clientId: "DRIVE_CLIENT_ID",
        clientSecret: "DRIVE_CLIENT_SECRET",
      },
      { operation: "list" },
      { userId: "owner" },
    );
    assert.equal(calls, 0);
    assert.equal(readPickerRequired(output)?.view, "drive");
  } finally {
    globalThis.fetch = previous;
  }
});

test("picker sheets refuses a spreadsheet that was not chosen", async () => {
  clearSheetsTokens();
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return json({});
  }) as typeof fetch;
  const output = await runSheets(
    { operation: "read", spreadsheetId: "sheet", sheet: "Tab" },
    { clientId: "client", clientSecret: "secret", refreshToken: "refresh" },
    false,
    fetchImpl,
    { items: [{ id: "other", name: "Other", mimeType: SPREADSHEET_MIME, kind: "file" }] },
  );
  assert.equal(calls, 0);
  assert.equal(JSON.parse(output).error, "That spreadsheet is not among the chosen files.");
});

function grantEnv(
  row: Record<string, string> | null,
  bindings: Record<string, string>,
  picker: { file_id: string; name: string; mime_type: string; kind: string }[] | null = null,
): Env {
  return {
    DB: {
      prepare(sql: string) {
        return {
          bind() {
            return {
              first: async () => (sql.includes("tool_oauth_grants") ? row : null),
              all: async () => ({ results: sql.includes("tool_oauth_picker_items") ? (picker ?? []) : [] }),
              run: async () => ({ meta: { changes: 0 } }),
            };
          },
        };
      },
      batch: async () => [],
    },
    SESSION_SECRET: SESSION,
    ...bindings,
  } as unknown as Env;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
