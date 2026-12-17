import assert from "node:assert/strict";
import test from "node:test";
import { clearDriveTokens, DRIVE_OPERATIONS, runDrive, type DriveSecrets } from "../../tools/drive/api.ts";
import tool from "../../tools/drive/tool.ts";
import { defaultSettingValues, normalizeInstanceSettings } from "../../tools/instance-settings.ts";

const secrets = {
  clientId: "drive-client-id",
  clientSecret: "drive-client-secret",
  refreshToken: "drive-refresh-token",
} satisfies DriveSecrets;

const access = "drive-access-token";
const fileId = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs";
const folderId = "0B8folderIdExample00000000001";

function tokenResponse(accessToken = access, status = 200, body?: unknown): Response {
  const payload = body ?? { access_token: accessToken, expires_in: 3600, token_type: "Bearer" };
  return new Response(JSON.stringify(payload), { status });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function file(fields: Record<string, unknown>): Record<string, unknown> {
  return { id: fileId, name: "notes.txt", mimeType: "text/plain", ...fields };
}

test("a new Google Drive tool names the client secrets and starts shared", () => {
  const values = defaultSettingValues(tool.settings ?? []);
  assert.deepEqual(values, {
    account: "shared",
    clientId: "DRIVE_CLIENT_ID",
    clientSecret: "DRIVE_CLIENT_SECRET",
    refreshToken: "",
    access: "full",
    write: "on",
    pickerApiKey: "",
    projectNumber: "",
  });
  assert.deepEqual(tool.parameters.properties.operation.enum, DRIVE_OPERATIONS);
  const enabled = normalizeInstanceSettings(tool, values, "enable");
  assert.equal("error" in enabled, false);
  const rejected = normalizeInstanceSettings(tool, { ...values, refreshToken: "GOOGLE_REFRESH_TOKEN" }, "save");
  assert.equal("error" in rejected, true);
});

test("list refreshes once and hides the credentials", async () => {
  clearDriveTokens();
  const calls: { url: string; body: string; authorization: string | null }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, body, authorization: new Headers(init?.headers).get("authorization") });
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    return jsonResponse({
      files: [
        { id: fileId, name: "notes.txt", mimeType: "text/plain", size: "12", modifiedTime: "2026-01-01T00:00:00.000Z" },
        { id: folderId, name: "Docs", mimeType: "application/vnd.google-apps.folder" },
      ],
      nextPageToken: "page-1",
    });
  };
  const first = JSON.parse(await runDrive({ operation: "list" }, secrets, fetchImpl));
  const second = JSON.parse(await runDrive({ operation: "list", folderId, pageToken: "page-1" }, secrets, fetchImpl));
  assert.equal(calls.filter((call) => call.url === "https://oauth2.googleapis.com/token").length, 1);
  const token = new URLSearchParams(calls[0]?.body);
  assert.equal(token.get("grant_type"), "refresh_token");
  assert.equal(token.get("refresh_token"), secrets.refreshToken);
  assert.equal(token.get("client_id"), secrets.clientId);
  assert.equal(token.get("client_secret"), secrets.clientSecret);
  const lists = calls.filter((call) => call.url.includes("/drive/v3/files?")).map((call) => new URL(call.url));
  assert.equal(lists[0]?.searchParams.get("q"), "'root' in parents and trashed = false");
  assert.equal(lists[0]?.searchParams.get("supportsAllDrives"), "true");
  assert.equal(lists[0]?.searchParams.get("includeItemsFromAllDrives"), "true");
  assert.equal(lists[0]?.searchParams.get("pageSize"), "50");
  assert.match(lists[0]?.searchParams.get("fields") ?? "", /resourceKey/);
  assert.equal(lists[1]?.searchParams.get("q"), `'${folderId}' in parents and trashed = false`);
  assert.equal(lists[1]?.searchParams.get("pageToken"), "page-1");
  assert.equal(calls[1]?.authorization, `Bearer ${access}`);
  assert.deepEqual(first, {
    folderId: "root",
    files: [
      { id: fileId, name: "notes.txt", mimeType: "text/plain", size: 12, modifiedTime: "2026-01-01T00:00:00.000Z" },
      { id: folderId, name: "Docs", mimeType: "application/vnd.google-apps.folder" },
    ],
    hasMore: true,
    pageToken: "page-1",
  });
  assert.equal(second.folderId, folderId);
  assert.equal(JSON.stringify(second).includes(access), false);
  assert.equal(JSON.stringify(second).includes(secrets.refreshToken), false);
  assert.equal(JSON.stringify(second).includes(secrets.clientSecret), false);
});

test("get and list send a resource key when the earlier result had one", async () => {
  clearDriveTokens();
  const resourceKey = "resource-key-from-list";
  const headers: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    headers.push(new Headers(init?.headers).get("x-goog-drive-resource-keys") ?? "");
    if (url.includes(`/files/${fileId}?`) || url.includes(`/files/${encodeURIComponent(fileId)}?`)) {
      return jsonResponse({
        ...file({ resourceKey }),
        parents: [folderId],
      });
    }
    return jsonResponse({
      files: [{ id: fileId, name: "shared.txt", mimeType: "text/plain", resourceKey }],
    });
  };
  const listed = JSON.parse(
    await runDrive({ operation: "list", folderId, resourceKey }, secrets, fetchImpl),
  );
  assert.equal(headers[0], `${folderId}/${resourceKey}`);
  assert.deepEqual(listed.files[0], {
    id: fileId,
    name: "shared.txt",
    mimeType: "text/plain",
    resourceKey,
  });
  clearDriveTokens();
  headers.length = 0;
  const got = JSON.parse(
    await runDrive({ operation: "get", fileId, resourceKey }, secrets, fetchImpl),
  );
  assert.equal(headers[0], `${fileId}/${resourceKey}`);
  assert.equal(got.resourceKey, resourceKey);
  assert.deepEqual(got.parents, [folderId]);
});

test("file operations use the Drive path for that operation", async () => {
  const cases: { args: Record<string, unknown>; method: string; path: string; body?: unknown }[] = [
    { args: { operation: "get", fileId }, method: "GET", path: `/drive/v3/files/${fileId}` },
    { args: { operation: "create_folder", name: "Docs", folderId }, method: "POST", path: "/drive/v3/files" },
    { args: { operation: "delete", fileId }, method: "PATCH", path: `/drive/v3/files/${fileId}` },
  ];
  for (const item of cases) {
    clearDriveTokens();
    let seen: { method: string; url: URL; body: unknown; authorization: string | null } | null = null;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
      seen = {
        method: init?.method ?? "GET",
        url: new URL(url),
        body: typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : undefined,
        authorization: new Headers(init?.headers).get("authorization"),
      };
      if (item.args.operation === "get") {
        return jsonResponse({ ...file({}), parents: [folderId], size: "4" });
      }
      if (item.args.operation === "create_folder") {
        return jsonResponse({ id: folderId, name: "Docs", mimeType: "application/vnd.google-apps.folder" });
      }
      return jsonResponse({ id: fileId, trashed: true });
    };
    const result = JSON.parse(await runDrive(item.args, secrets, fetchImpl));
    assert.equal(seen?.method, item.method);
    assert.equal(seen?.url.pathname, item.path);
    assert.equal(seen?.url.searchParams.get("supportsAllDrives"), "true");
    assert.equal(seen?.authorization, `Bearer ${access}`);
    if (item.args.operation === "get") assert.deepEqual(result.parents, [folderId]);
    if (item.args.operation === "create_folder") {
      assert.deepEqual(seen?.body, {
        name: "Docs",
        mimeType: "application/vnd.google-apps.folder",
        parents: [folderId],
      });
      assert.equal(result.mimeType, "application/vnd.google-apps.folder");
    }
    if (item.args.operation === "delete") {
      assert.deepEqual(seen?.body, { trashed: true });
      assert.deepEqual(result, { id: fileId, trashed: true });
    }
  }
});

test("search escapes quotes and can stay inside a folder", async () => {
  clearDriveTokens();
  let q = "";
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    q = new URL(url).searchParams.get("q") ?? "";
    return jsonResponse({
      files: [{ id: fileId, name: "notes.txt", mimeType: "text/plain" }],
    });
  };
  const result = JSON.parse(await runDrive({ operation: "search", query: "it's", folderId }, secrets, fetchImpl));
  assert.equal(
    q,
    `trashed = false and (name contains 'it\\'s' or fullText contains 'it\\'s') and '${folderId}' in parents`,
  );
  assert.equal(result.files[0].id, fileId);
  assert.equal(result.folderId, folderId);
});

test("upload and download stay on the Drive hosts", async () => {
  clearDriveTokens();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    if (url.includes("/upload/drive/")) {
      const upload = new URL(url);
      assert.equal(upload.pathname, "/upload/drive/v3/files");
      assert.equal(upload.searchParams.get("uploadType"), "multipart");
      assert.equal(init?.method, "POST");
      const body = String(init?.body);
      assert.match(body, /"name":"café.txt"/);
      assert.match(body, /"mimeType":"text\/plain"/);
      assert.match(body, /"parents":\["root"\]/);
      assert.match(body, /\r\ncafé\r\n/);
      assert.match(new Headers(init?.headers).get("content-type") ?? "", /^multipart\/related; boundary=/);
      return jsonResponse({ id: fileId, name: "café.txt", mimeType: "text/plain" });
    }
    if (url.includes("alt=media")) {
      return new Response("hello", { status: 200 });
    }
    return jsonResponse(file({ mimeType: "text/plain" }));
  };
  const uploaded = JSON.parse(
    await runDrive({ operation: "upload", name: "café.txt", folderId: "root", contents: "café" }, secrets, fetchImpl),
  );
  assert.equal(uploaded.name, "café.txt");
  clearDriveTokens();
  const downloaded = JSON.parse(await runDrive({ operation: "download", fileId }, secrets, fetchImpl));
  assert.deepEqual(downloaded, { id: fileId, name: "notes.txt", mimeType: "text/plain", text: "hello" });
});

test("a Google Doc is exported as text", async () => {
  clearDriveTokens();
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    urls.push(url);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    if (url.includes("/export")) return new Response("hello doc", { status: 200 });
    return jsonResponse(file({ name: "Notes", mimeType: "application/vnd.google-apps.document" }));
  };
  const result = JSON.parse(await runDrive({ operation: "download", fileId }, secrets, fetchImpl));
  assert.equal(result.exportMime, "text/plain");
  assert.equal(result.text, "hello doc");
  assert.equal(urls.some((url) => url.includes("mimeType=text%2Fplain") || url.includes("mimeType=text/plain")), true);
  assert.equal(urls.some((url) => url.includes("alt=media")), false);
});

test("a folder and a shortcut are not downloaded", async () => {
  clearDriveTokens();
  let exports = 0;
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    if (url.includes("/export") || url.includes("alt=media")) exports += 1;
    if (url.includes("/files/shortcutFileId0001")) {
      return jsonResponse({
        id: fileId,
        name: "link",
        mimeType: "application/vnd.google-apps.shortcut",
        shortcutDetails: { targetId: folderId },
      });
    }
    return jsonResponse(file({ mimeType: "application/vnd.google-apps.folder" }));
  };
  const folder = JSON.parse(await runDrive({ operation: "download", fileId }, secrets, fetchImpl));
  assert.deepEqual(folder, { error: "This is a folder." });
  clearDriveTokens();
  const shortcut = JSON.parse(await runDrive({ operation: "download", fileId: "shortcutFileId0001" }, secrets, fetchImpl));
  assert.deepEqual(shortcut, { error: "This is a shortcut.", targetId: folderId });
  assert.equal(exports, 0);
});

test("a download follows one Google content redirect and drops the token", async () => {
  clearDriveTokens();
  const seen: { url: string; authorization: string | null }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    seen.push({ url, authorization: new Headers(init?.headers).get("authorization") });
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    if (url.includes("alt=media")) {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://doc-0g.googleusercontent.com/download?id=1" },
      });
    }
    if (url.startsWith("https://doc-0g.googleusercontent.com/")) return new Response("hello", { status: 200 });
    return jsonResponse(file({}));
  };
  const result = JSON.parse(await runDrive({ operation: "download", fileId }, secrets, fetchImpl));
  assert.equal(result.text, "hello");
  const content = seen.find((call) => call.url.startsWith("https://doc-0g.googleusercontent.com/"));
  assert.equal(content?.authorization, null);
  assert.equal(JSON.stringify(result).includes(access), false);
});

test("a redirect to another host is not followed", async () => {
  clearDriveTokens();
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    urls.push(String(input));
    assert.equal(init?.redirect, "manual");
    if (String(input) === "https://oauth2.googleapis.com/token") {
      return new Response(null, { status: 302, headers: { Location: "https://evil.example/steal" } });
    }
    return jsonResponse({});
  };
  const result = JSON.parse(await runDrive({ operation: "list" }, secrets, fetchImpl));
  assert.deepEqual(result, { error: "Google redirected the request." });
  assert.deepEqual(urls, ["https://oauth2.googleapis.com/token"]);
});

test("a binary download returns its size", async () => {
  clearDriveTokens();
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    if (url.includes("alt=media")) return new Response(new Uint8Array([0, 1, 2, 3]), { status: 200 });
    return jsonResponse(file({ name: "a.bin", mimeType: "application/octet-stream" }));
  };
  const result = JSON.parse(await runDrive({ operation: "download", fileId }, secrets, fetchImpl));
  assert.deepEqual(result, { id: fileId, name: "a.bin", mimeType: "application/octet-stream", bytes: 4, binary: true });
});

test("update moves a file and can replace its text", async () => {
  clearDriveTokens();
  const calls: { method: string; url: URL; body: string }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse();
    calls.push({ method: init?.method ?? "GET", url: new URL(url), body: String(init?.body ?? "") });
    if ((init?.method ?? "GET") === "GET") return jsonResponse({ ...file({}), parents: ["oldParentId000000000000001"] });
    if (url.includes("/upload/")) return jsonResponse(file({ name: "renamed.txt" }));
    return jsonResponse(file({ name: "renamed.txt" }));
  };
  const moved = JSON.parse(await runDrive({ operation: "update", fileId, name: "renamed.txt", folderId }, secrets, fetchImpl));
  assert.equal(moved.name, "renamed.txt");
  const patch = calls.find((call) => call.method === "PATCH" && call.url.pathname === `/drive/v3/files/${fileId}`);
  assert.equal(patch?.url.searchParams.get("addParents"), folderId);
  assert.equal(patch?.url.searchParams.get("removeParents"), "oldParentId000000000000001");
  assert.deepEqual(JSON.parse(patch?.body ?? ""), { name: "renamed.txt" });
  clearDriveTokens();
  calls.length = 0;
  const replaced = JSON.parse(await runDrive({ operation: "update", fileId, contents: "next" }, secrets, fetchImpl));
  assert.equal(replaced.id, fileId);
  const upload = calls.find((call) => call.url.pathname === `/upload/drive/v3/files/${fileId}`);
  assert.equal(upload?.method, "PATCH");
  assert.match(upload?.body ?? "", /next/);
});

test("a refused call returns Google's message and drops the refresh token", async () => {
  clearDriveTokens();
  const fetchImpl: typeof fetch = async (input) => {
    if (String(input) === "https://oauth2.googleapis.com/token") return tokenResponse();
    return jsonResponse({ error: { message: `missing ${secrets.refreshToken}` } }, 400);
  };
  const result = await runDrive({ operation: "get", fileId }, secrets, fetchImpl);
  assert.match(result, /missing/);
  assert.equal(result.includes(secrets.refreshToken), false);
});

test("an expired access token is refreshed once", async () => {
  clearDriveTokens();
  let apiCalls = 0;
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") return tokenResponse(apiCalls === 0 ? "stale-access-token-value" : access);
    apiCalls += 1;
    if (apiCalls === 1) return jsonResponse({ error: { message: "expired" } }, 401);
    return jsonResponse(file({}));
  };
  const result = JSON.parse(await runDrive({ operation: "get", fileId }, secrets, fetchImpl));
  assert.equal(result.id, fileId);
  assert.equal(apiCalls, 2);
  assert.equal(JSON.stringify(result).includes("stale-access-token-value"), false);
});

test("a bad refresh token stops before the file call", async () => {
  clearDriveTokens();
  let fileCalls = 0;
  const fetchImpl: typeof fetch = async (input) => {
    if (String(input) === "https://oauth2.googleapis.com/token") return tokenResponse("", 400, { error: "invalid_grant" });
    fileCalls += 1;
    return jsonResponse({});
  };
  const result = await runDrive({ operation: "list" }, secrets, fetchImpl);
  assert.equal(fileCalls, 0);
  assert.deepEqual(JSON.parse(result), { error: "Google did not accept the refresh token." });
});

test("missing arguments never call Google", async () => {
  clearDriveTokens();
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  assert.deepEqual(JSON.parse(await runDrive({ operation: "explode" }, secrets, fetchImpl)), { error: "Pass an operation." });
  assert.deepEqual(JSON.parse(await runDrive({ operation: "get", fileId: "../secret" }, secrets, fetchImpl)), {
    error: "Pass a file id.",
  });
  assert.deepEqual(JSON.parse(await runDrive({ operation: "upload", name: "a.txt" }, secrets, fetchImpl)), {
    error: "Pass the text to upload.",
  });
  assert.deepEqual(JSON.parse(await runDrive({ operation: "update", fileId }, secrets, fetchImpl)), {
    error: "Pass a name, a folder, or text.",
  });
  assert.deepEqual(JSON.parse(await runDrive({ operation: "search" }, secrets, fetchImpl)), {
    error: "Pass the search text.",
  });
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
    const output = await tool.run({ operation: "list" }, {} as Env, {
      clientId: "DRIVE_CLIENT_ID",
      clientSecret: "DRIVE_CLIENT_SECRET",
      refreshToken: "DRIVE_REFRESH_TOKEN",
    });
    assert.deepEqual(JSON.parse(output), { error: "DRIVE_CLIENT_ID is not set on the Worker." });
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previous;
  }
});

test("picker calls stay on the chosen files and refuse writes when Write is off", async () => {
  clearDriveTokens();
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return jsonResponse({});
  }) as typeof fetch;
  const items = [{ id: folderId, name: "Docs", mimeType: "application/vnd.google-apps.folder", kind: "folder" as const }];
  const missing = JSON.parse(
    await runDrive({ operation: "get", fileId }, secrets, fetchImpl, {
      picker: { items, remember: async () => {} },
    }),
  );
  const unplaced = JSON.parse(
    await runDrive({ operation: "upload", name: "a.txt", contents: "hi" }, secrets, fetchImpl, {
      picker: { items, remember: async () => {} },
    }),
  );
  const readOnly = JSON.parse(
    await runDrive({ operation: "upload", name: "a.txt", folderId, contents: "hi" }, secrets, fetchImpl, {
      write: false,
      picker: { items, remember: async () => {} },
    }),
  );
  assert.equal(missing.error, "That file is not among the chosen files.");
  assert.equal(unplaced.error, "Choose a folder to create the file in.");
  assert.equal(readOnly.error, "Turn on Write in Settings to change a file.");
  assert.equal(calls, 0);
});
