import assert from "node:assert/strict";
import test from "node:test";
import { clearDropboxTokens, dropboxArg, runDropbox, type DropboxSecrets } from "../../tools/dropbox/api.ts";
import tool from "../../tools/dropbox/tool.ts";
import { defaultSettingValues, normalizeInstanceSettings } from "../../tools/instance-settings.ts";

const secrets = {
  appKey: "dropbox-app-key",
  appSecret: "dropbox-app-secret",
  refreshToken: "dropbox-refresh-token",
} satisfies DropboxSecrets;

const access = "dropbox-access-token";

function tokenResponse(accessToken = access, status = 200, body?: unknown): Response {
  const payload = body ?? { access_token: accessToken, expires_in: 14_400, token_type: "bearer" };
  return new Response(JSON.stringify(payload), { status });
}

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

test("a new Dropbox tool names the three Worker secrets", () => {
  const values = defaultSettingValues(tool.settings ?? []);
  assert.deepEqual(values, {
    appKey: "DROPBOX_APP_KEY",
    appSecret: "DROPBOX_APP_SECRET",
    refreshToken: "DROPBOX_REFRESH_TOKEN",
  });
  const enabled = normalizeInstanceSettings(tool, values, "enable");
  assert.equal("error" in enabled, false);
  const rejected = normalizeInstanceSettings(tool, { ...values, refreshToken: "TOOL_DROPBOX" }, "save");
  assert.equal("error" in rejected, true);
});

test("list_folder refreshes once and hides the credentials", async () => {
  clearDropboxTokens();
  const calls: { url: string; body: string }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? "");
    calls.push({ url, body });
    if (url.endsWith("/oauth2/token")) return tokenResponse();
    return jsonResponse({
      entries: [
        {
          ".tag": "file",
          name: "notes.txt",
          path_display: "/Notes.txt",
          path_lower: "/notes.txt",
          size: 12,
          id: "id:abc",
        },
        { ".tag": "folder", name: "Docs", path_display: "/Docs", path_lower: "/docs", id: "id:folder" },
      ],
      cursor: "cursor-1",
      has_more: true,
    });
  };
  const first = JSON.parse(await runDropbox({ operation: "list_folder", path: "  " }, secrets, fetchImpl));
  const second = JSON.parse(await runDropbox({ operation: "list_folder", path: "/Docs" }, secrets, fetchImpl));
  assert.equal(calls.filter((call) => call.url.endsWith("/oauth2/token")).length, 1);
  assert.equal(calls.filter((call) => call.url.endsWith("/users/get_current_account")).length, 1);
  const lists = calls.filter((call) => call.url.endsWith("/list_folder"));
  assert.deepEqual(JSON.parse(lists[0]?.body ?? ""), { path: "", limit: 50, recursive: false });
  assert.deepEqual(JSON.parse(lists[1]?.body ?? ""), { path: "/Docs", limit: 50, recursive: false });
  assert.equal(new URLSearchParams(calls[0]?.body).get("refresh_token"), secrets.refreshToken);
  assert.deepEqual(first, {
    path: "/",
    entries: [
      { tag: "file", name: "notes.txt", path: "/Notes.txt", pathLower: "/notes.txt", id: "id:abc", size: 12 },
      { tag: "folder", name: "Docs", path: "/Docs", pathLower: "/docs", id: "id:folder" },
    ],
    hasMore: true,
    cursor: "cursor-1",
  });
  assert.equal(second.path, "/Docs");
  assert.equal(JSON.stringify(second).includes(access), false);
  assert.equal(JSON.stringify(second).includes(secrets.refreshToken), false);
  assert.equal(JSON.stringify(second).includes(secrets.appSecret), false);
});

test("list_folder limit defaults to 50, accepts a custom page size, and -1 collects every page", async () => {
  clearDropboxTokens();
  const calls: { url: string; body: string }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = String(init?.body ?? "");
    calls.push({ url, body });
    if (url.endsWith("/oauth2/token")) return tokenResponse();
    if (url.endsWith("/users/get_current_account")) {
      return jsonResponse({ root_info: { ".tag": "user", root_namespace_id: "7", home_namespace_id: "7" } });
    }
    if (url.endsWith("/list_folder/continue")) {
      return jsonResponse({
        entries: [{ ".tag": "file", name: "b.txt", path_display: "/b.txt", size: 2 }],
        cursor: "cursor-2",
        has_more: false,
      });
    }
    if (url.endsWith("/list_folder")) {
      const asked = JSON.parse(body) as { limit?: number };
      if (asked.limit === 10) {
        return jsonResponse({
          entries: Array.from({ length: 10 }, (_, index) => ({
            ".tag": "file",
            name: `f${index}.txt`,
            path_display: `/f${index}.txt`,
            size: index,
          })),
          cursor: "cursor-custom",
          has_more: true,
        });
      }
      return jsonResponse({
        entries: [{ ".tag": "file", name: "a.txt", path_display: "/a.txt", size: 1 }],
        cursor: "cursor-1",
        has_more: true,
      });
    }
    return jsonResponse({});
  };

  const custom = JSON.parse(await runDropbox({ operation: "list_folder", path: "/Docs", limit: 10 }, secrets, fetchImpl));
  assert.deepEqual(JSON.parse(calls.find((call) => call.url.endsWith("/list_folder"))?.body ?? ""), {
    path: "/Docs",
    limit: 10,
    recursive: false,
  });
  assert.equal(custom.entries.length, 10);
  assert.equal(custom.hasMore, true);

  clearDropboxTokens();
  calls.length = 0;
  const unlimited = JSON.parse(await runDropbox({ operation: "list_folder", path: "", limit: -1 }, secrets, fetchImpl));
  const listBody = JSON.parse(calls.find((call) => call.url.endsWith("/list_folder") && !call.url.includes("continue"))?.body ?? "");
  assert.deepEqual(listBody, { path: "", limit: 2000, recursive: false });
  assert.equal(calls.filter((call) => call.url.endsWith("/list_folder/continue")).length, 1);
  assert.deepEqual(unlimited, {
    path: "/",
    entries: [
      { tag: "file", name: "a.txt", path: "/a.txt", size: 1 },
      { tag: "file", name: "b.txt", path: "/b.txt", size: 2 },
    ],
  });

  const rejected = JSON.parse(await runDropbox({ operation: "list_folder", limit: 0 }, secrets, fetchImpl));
  assert.equal(rejected.error, "Pass a positive limit, or -1 for no limit.");
});

test("file operations use the Dropbox path for that operation", async () => {
  const cases: { args: Record<string, unknown>; url: string; body: unknown }[] = [
    {
      args: { operation: "get_metadata", path: "id:abc" },
      url: "https://api.dropboxapi.com/2/files/get_metadata",
      body: { path: "id:abc" },
    },
    {
      args: { operation: "create_folder", path: "/Docs" },
      url: "https://api.dropboxapi.com/2/files/create_folder_v2",
      body: { path: "/Docs" },
    },
    {
      args: { operation: "delete", path: "/Docs/old.txt" },
      url: "https://api.dropboxapi.com/2/files/delete_v2",
      body: { path: "/Docs/old.txt" },
    },
    {
      args: { operation: "move", path: "/a.txt", toPath: "/b.txt" },
      url: "https://api.dropboxapi.com/2/files/move_v2",
      body: { from_path: "/a.txt", to_path: "/b.txt" },
    },
    {
      args: { operation: "copy", path: "/a.txt", toPath: "/c.txt" },
      url: "https://api.dropboxapi.com/2/files/copy_v2",
      body: { from_path: "/a.txt", to_path: "/c.txt" },
    },
    {
      args: { operation: "list_continue", cursor: "cursor-1" },
      url: "https://api.dropboxapi.com/2/files/list_folder/continue",
      body: { cursor: "cursor-1" },
    },
    {
      args: { operation: "list_folder", path: "/Roster", list_continue: "cursor-1" },
      url: "https://api.dropboxapi.com/2/files/list_folder/continue",
      body: { cursor: "cursor-1" },
    },
    {
      args: { operation: "search", query: "notes", path: "/Docs" },
      url: "https://api.dropboxapi.com/2/files/search_v2",
      body: { query: "notes", options: { max_results: 20, path: "/Docs" } },
    },
    {
      args: { operation: "search_continue", cursor: "search-1" },
      url: "https://api.dropboxapi.com/2/files/search/continue_v2",
      body: { cursor: "search-1" },
    },
    {
      args: { operation: "temporary_link", path: "/a.txt" },
      url: "https://api.dropboxapi.com/2/files/get_temporary_link",
      body: { path: "/a.txt" },
    },
    {
      args: { operation: "create_shared_link", path: "/a.txt" },
      url: "https://api.dropboxapi.com/2/sharing/create_shared_link_with_settings",
      body: {
        path: "/a.txt",
        settings: {
          audience: { ".tag": "public" },
          access: { ".tag": "viewer" },
          allow_download: true,
        },
      },
    },
  ];
  for (const item of cases) {
    clearDropboxTokens();
    let seen: { url: string; body: string } | null = null;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/oauth2/token")) return tokenResponse();
      seen = { url, body: String(init?.body ?? "") };
      if (item.args.operation === "search" || item.args.operation === "search_continue") {
        return jsonResponse({
          matches: [
            {
              metadata: {
                ".tag": "metadata",
                metadata: { ".tag": "file", name: "notes.txt", path_display: "/Docs/notes.txt" },
              },
            },
          ],
          has_more: false,
        });
      }
      if (item.args.operation === "list_continue") {
        return jsonResponse({ entries: [], has_more: false, cursor: "cursor-2" });
      }
      if (item.args.operation === "temporary_link") {
        return jsonResponse({
          metadata: { ".tag": "file", name: "a.txt", path_display: "/a.txt" },
          link: "https://dl.dropboxusercontent.com/file",
        });
      }
      if (item.args.operation === "create_shared_link") {
        return jsonResponse({
          ".tag": "file",
          name: "a.txt",
          path_lower: "/a.txt",
          url: "https://www.dropbox.com/s/abc/a.txt?dl=0",
          id: "id:share1",
        });
      }
      return jsonResponse({ metadata: { ".tag": "file", name: "a.txt", path_display: "/a.txt", size: 4 } });
    };
    const result = JSON.parse(await runDropbox(item.args, secrets, fetchImpl));
    assert.equal(seen?.url, item.url);
    assert.deepEqual(JSON.parse(seen?.body ?? ""), item.body);
    if (item.args.operation === "temporary_link") assert.equal(result.link, "https://dl.dropboxusercontent.com/file");
    if (item.args.operation === "create_shared_link") {
      assert.deepEqual(result, {
        name: "a.txt",
        path: "/a.txt",
        link: "https://www.dropbox.com/s/abc/a.txt?dl=1",
        pathLower: "/a.txt",
        id: "id:share1",
      });
    }
    if (item.args.operation === "search") assert.equal(result.entries[0].path, "/Docs/notes.txt");
  }
});

test("create_shared_link names a missing sharing.write scope", async () => {
  clearDropboxTokens();
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/oauth2/token")) return tokenResponse();
    if (url.endsWith("/users/get_current_account")) {
      return jsonResponse({ root_info: { ".tag": "user", root_namespace_id: "7", home_namespace_id: "7" } });
    }
    if (url.endsWith("/create_shared_link_with_settings")) {
      return new Response(
        "Error in call to API function \"sharing/create_shared_link_with_settings\": Your app (ID: 1) is not permitted to access this endpoint because it does not have the required scope 'sharing.write'. The owner of the app can enable the scope for the app using the Permissions tab on the App Console.",
        { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } },
      );
    }
    return jsonResponse({});
  };
  const result = JSON.parse(await runDropbox({ operation: "create_shared_link", path: "/a.txt" }, secrets, fetchImpl));
  assert.equal(
    result.error,
    "Dropbox app is missing the sharing.write scope. Enable it in the App Console, then authorize again for a new refresh token.",
  );
});

test("create_shared_link reuses an existing public link", async () => {
  clearDropboxTokens();
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith("/oauth2/token")) return tokenResponse();
    if (url.endsWith("/users/get_current_account")) {
      return jsonResponse({ root_info: { ".tag": "user", root_namespace_id: "7", home_namespace_id: "7" } });
    }
    if (url.endsWith("/create_shared_link_with_settings")) {
      return jsonResponse(
        {
          error_summary: "shared_link_already_exists/...",
          error: {
            ".tag": "shared_link_already_exists",
            metadata: {
              ".tag": "file",
              name: "a.txt",
              path_lower: "/a.txt",
              url: "https://www.dropbox.com/s/exist/a.txt?dl=0",
            },
          },
        },
        409,
      );
    }
    return jsonResponse({});
  };
  const result = JSON.parse(await runDropbox({ operation: "create_shared_link", path: "/a.txt" }, secrets, fetchImpl));
  assert.equal(urls.filter((url) => url.endsWith("/list_shared_links")).length, 0);
  assert.deepEqual(result, {
    name: "a.txt",
    path: "/a.txt",
    link: "https://www.dropbox.com/s/exist/a.txt?dl=1",
    pathLower: "/a.txt",
  });
});

test("upload and download stay on the content host", async () => {
  clearDropboxTokens();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/oauth2/token")) return tokenResponse();
    if (url.endsWith("/users/get_current_account")) {
      return jsonResponse({ root_info: { ".tag": "user", root_namespace_id: "7", home_namespace_id: "7" } });
    }
    if (url.endsWith("/upload")) {
      assert.equal(new Headers(init?.headers).get("dropbox-api-arg"), dropboxArg({ path: "/café.txt", mode: "add", autorename: false, mute: true }));
      assert.equal(String(init?.body), "hello");
      return jsonResponse({ ".tag": "file", name: "café.txt", path_display: "/café.txt", size: 5 });
    }
    assert.equal(url, "https://content.dropboxapi.com/2/files/download");
    return new Response("hello", {
      status: 200,
      headers: { "Dropbox-API-Result": JSON.stringify({ ".tag": "file", name: "notes.txt", path_display: "/notes.txt" }) },
    });
  };
  const uploaded = JSON.parse(await runDropbox({ operation: "upload", path: "/café.txt", contents: "hello" }, secrets, fetchImpl));
  assert.equal(uploaded.path, "/café.txt");
  assert.equal(dropboxArg({ path: "/café.txt" }).includes("café"), false);
  clearDropboxTokens();
  let binaryBody: Uint8Array | null = null;
  const binaryFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/oauth2/token")) return tokenResponse();
    if (url.endsWith("/users/get_current_account")) {
      return jsonResponse({ root_info: { ".tag": "user", root_namespace_id: "7", home_namespace_id: "7" } });
    }
    assert.equal(url, "https://content.dropboxapi.com/2/files/upload");
    assert.ok(init?.body instanceof Uint8Array);
    binaryBody = init.body;
    return jsonResponse({
      ".tag": "file",
      name: "shot.jpeg",
      path_display: "/Roster/shot.jpeg",
      size: 3,
      id: "id:img",
    });
  };
  const image = JSON.parse(
    await runDropbox(
      {
        operation: "upload",
        path: "/Roster/shot.jpeg",
        encoding: "base64",
        contents: "data:image/jpeg;base64,AQID",
      },
      secrets,
      binaryFetch,
    ),
  );
  assert.deepEqual(image, {
    tag: "file",
    name: "shot.jpeg",
    path: "/Roster/shot.jpeg",
    id: "id:img",
    size: 3,
  });
  assert.deepEqual(Array.from(binaryBody ?? []), [1, 2, 3]);
  assert.equal(
    JSON.parse(await runDropbox({ operation: "upload", path: "/x.bin", encoding: "base64", contents: "!!!" }, secrets, binaryFetch))
      .error,
    "Pass valid base64 contents.",
  );
  clearDropboxTokens();
  const downloaded = JSON.parse(await runDropbox({ operation: "download", path: "/notes.txt" }, secrets, fetchImpl));
  assert.deepEqual(downloaded, { name: "notes.txt", path: "/notes.txt", text: "hello" });
});

test("a binary download returns its size", async () => {
  clearDropboxTokens();
  const fetchImpl: typeof fetch = async (input) => {
    if (String(input).endsWith("/oauth2/token")) return tokenResponse();
    return new Response(new Uint8Array([0, 1, 2, 3]), {
      status: 200,
      headers: { "Dropbox-API-Result": JSON.stringify({ ".tag": "file", name: "a.bin", path_display: "/a.bin" }) },
    });
  };
  const result = JSON.parse(await runDropbox({ operation: "download", path: "/a.bin" }, secrets, fetchImpl));
  assert.deepEqual(result, { name: "a.bin", path: "/a.bin", bytes: 4, binary: true });
});

test("a refused call returns Dropbox's summary and drops the refresh token", async () => {
  clearDropboxTokens();
  const fetchImpl: typeof fetch = async (input) => {
    if (String(input).endsWith("/oauth2/token")) return tokenResponse();
    return jsonResponse({ error_summary: `path/not_found/ ${secrets.refreshToken}` }, 409);
  };
  const result = await runDropbox({ operation: "delete", path: "/missing.txt" }, secrets, fetchImpl);
  assert.match(result, /path\/not_found/);
  assert.equal(result.includes(secrets.refreshToken), false);
});

test("an expired access token is refreshed once", async () => {
  clearDropboxTokens();
  let apiCalls = 0;
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/oauth2/token")) return tokenResponse(apiCalls === 0 ? "stale-access-token-value" : access);
    apiCalls += 1;
    if (apiCalls === 1) return jsonResponse({ error_summary: "expired_access_token/" }, 401);
    return jsonResponse({ ".tag": "folder", name: "Docs", path_display: "/Docs" });
  };
  const result = JSON.parse(await runDropbox({ operation: "get_metadata", path: "/Docs" }, secrets, fetchImpl));
  assert.equal(result.path, "/Docs");
  assert.equal(apiCalls, 2);
  assert.equal(JSON.stringify(result).includes("stale-access-token-value"), false);
});

test("a bad refresh token stops before the file call", async () => {
  clearDropboxTokens();
  let fileCalls = 0;
  const fetchImpl: typeof fetch = async (input) => {
    if (String(input).endsWith("/oauth2/token")) return tokenResponse("", 400, { error: "invalid_grant" });
    fileCalls += 1;
    return jsonResponse({});
  };
  const result = await runDropbox({ operation: "list_folder" }, secrets, fetchImpl);
  assert.equal(fileCalls, 0);
  assert.deepEqual(JSON.parse(result), { error: "Dropbox did not accept the refresh token." });
});

test("missing arguments never call Dropbox", async () => {
  clearDropboxTokens();
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  assert.deepEqual(JSON.parse(await runDropbox({ operation: "explode" }, secrets, fetchImpl)), { error: "Pass an operation." });
  assert.deepEqual(JSON.parse(await runDropbox({ operation: "delete", path: "../secret" }, secrets, fetchImpl)), {
    error: "Pass a path that starts with /.",
  });
  assert.deepEqual(JSON.parse(await runDropbox({ operation: "move", path: "/a.txt" }, secrets, fetchImpl)), {
    error: "Pass a destination path that starts with /.",
  });
  assert.deepEqual(JSON.parse(await runDropbox({ operation: "upload", path: "/a.txt" }, secrets, fetchImpl)), {
    error: "Pass the text or base64 contents to upload.",
  });
  assert.equal(calls, 0);
});

test("a team root is used when the home folder is not the Dropbox root", async () => {
  clearDropboxTokens();
  let listed = false;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/oauth2/token")) return tokenResponse();
    if (url.endsWith("/users/get_current_account")) {
      return jsonResponse({
        root_info: { ".tag": "team", root_namespace_id: "root-namespace", home_namespace_id: "home-namespace", home_path: "/Person" },
      });
    }
    listed = true;
    assert.equal(
      new Headers(init?.headers).get("dropbox-api-path-root"),
      dropboxArg({ ".tag": "root", root: "root-namespace" }),
    );
    return jsonResponse({
      entries: [{ ".tag": "folder", name: "Projects", path_display: "/Projects" }],
      has_more: false,
    });
  };
  const result = JSON.parse(await runDropbox({ operation: "list_folder" }, secrets, fetchImpl));
  assert.equal(listed, true);
  assert.deepEqual(result.entries, [{ tag: "folder", name: "Projects", path: "/Projects" }]);
});

test("a redirect is not followed", async () => {
  clearDropboxTokens();
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    urls.push(String(input));
    assert.equal(init?.redirect, "manual");
    return new Response(null, { status: 302, headers: { Location: "https://evil.example/steal" } });
  };
  const result = JSON.parse(await runDropbox({ operation: "list_folder" }, secrets, fetchImpl));
  assert.deepEqual(result, { error: "Dropbox redirected the request." });
  assert.deepEqual(urls, ["https://api.dropboxapi.com/oauth2/token"]);
});

test("a missing Worker secret is named and not fetched", async () => {
  let calls = 0;
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return jsonResponse({});
  }) as typeof fetch;
  try {
    const output = await tool.run({ operation: "list_folder" }, {} as Env, {
      appKey: "DROPBOX_APP_KEY",
      appSecret: "DROPBOX_APP_SECRET",
      refreshToken: "DROPBOX_REFRESH_TOKEN",
    });
    assert.deepEqual(JSON.parse(output), { error: "DROPBOX_APP_KEY is not set on the Worker." });
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = previous;
  }
});
