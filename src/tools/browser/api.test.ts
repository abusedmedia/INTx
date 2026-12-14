import assert from "node:assert/strict";
import test from "node:test";
import { defaultSettingValues, normalizeInstanceSettings } from "../instance-settings.ts";
import { blockedBrowserHost, runBrowser } from "./api.ts";
import { BROWSER_RUN_REQUIRED } from "./binding.ts";
import tool from "./tool.ts";

function browser(handler: (action: string, options: Record<string, unknown>) => unknown): BrowserRun {
  return {
    async quickAction(action: string, options: Record<string, unknown>) {
      return Response.json(await handler(action, options));
    },
  } as unknown as BrowserRun;
}

test("a new Browser tool defaults to markdown and accepts page load JSON", () => {
  const values = defaultSettingValues(tool.settings ?? []);
  assert.equal(values.operation, "markdown");
  assert.equal(values.gotoOptions, "");
  const saved = normalizeInstanceSettings(
    tool,
    { operation: "content", gotoOptions: '{"waitUntil":"networkidle2","timeout":1000}' },
    "save",
  );
  assert.equal("error" in saved, false);
  if ("error" in saved) return;
  assert.equal(saved.values.operation, "content");
  assert.equal(saved.values.gotoOptions, '{"timeout":1000,"waitUntil":"networkidle2"}');
  const rejected = normalizeInstanceSettings(tool, { operation: "markdown", gotoOptions: '{"cookies":[]}' }, "save");
  assert.equal("error" in rejected, true);
});

test("refuses a private host and a missing binding", async () => {
  assert.equal(blockedBrowserHost("169.254.169.254"), true);
  assert.equal(blockedBrowserHost("10.1.2.3"), true);
  assert.equal(blockedBrowserHost("example.com"), false);
  await assert.rejects(() => runBrowser({}, { url: "https://10.0.0.5/" }, { operation: "markdown", gotoOptions: "" }), /not allowed/);
  await assert.rejects(() => runBrowser({}, { url: "https://example.com" }, { operation: "markdown", gotoOptions: "" }), new RegExp(BROWSER_RUN_REQUIRED));
});

test("markdown uses the saved operation and page load when the call omits them", async () => {
  const seen: Record<string, unknown>[] = [];
  const env = {
    BROWSER: browser((action, options) => {
      seen.push({ action, ...options });
      return { success: true, result: "# Page", meta: { status: 200, title: "Page", finalUrl: "https://example.com/" } };
    }),
  };
  const text = await runBrowser(
    env,
    { url: "https://example.com" },
    { operation: "markdown", gotoOptions: '{"waitUntil":"networkidle0"}' },
  );
  const body = JSON.parse(text) as { operation: string; markdown: string; title: string; finalUrl: string };
  assert.equal(body.operation, "markdown");
  assert.equal(body.markdown, "# Page");
  assert.equal(body.title, "Page");
  assert.equal(body.finalUrl, "https://example.com/");
  assert.equal(seen[0]?.action, "markdown");
  assert.deepEqual((seen[0]?.gotoOptions as { waitUntil?: string } | undefined)?.waitUntil, "networkidle0");
});

test("content returns HTML and scrape returns selector text", async () => {
  const env = {
    BROWSER: browser((action) => {
      if (action === "content") {
        return { success: true, result: "<h1>Hello</h1>", meta: { status: 200, title: "Hello" } };
      }
      return {
        success: true,
        result: [{ selector: "h1", results: [{ text: "Hello", html: "<h1>Hello</h1>", attributes: [] }] }],
        meta: { status: 200, title: "Hello" },
      };
    }),
  };
  const content = JSON.parse(await runBrowser(env, { url: "https://example.com", operation: "content" }, undefined)) as {
    content: string;
  };
  assert.equal(content.content, "<h1>Hello</h1>");
  const scrape = JSON.parse(
    await runBrowser(
      env,
      { url: "https://example.com", operation: "scrape", elements: [{ selector: "h1" }] },
      { operation: "markdown", gotoOptions: "" },
    ),
  ) as { scrape: { selector: string; results: { text: string }[] }[] };
  assert.equal(scrape.scrape[0]?.selector, "h1");
  assert.equal(scrape.scrape[0]?.results[0]?.text, "Hello");
  await assert.rejects(
    () => runBrowser(env, { url: "https://example.com", operation: "scrape" }, undefined),
    /selectors/,
  );
});

test("links, screenshot, json, and snapshot use the matching quick action", async () => {
  const seen: string[] = [];
  const browserWithText = {
    async quickAction(action: string, options: Record<string, unknown>) {
      seen.push(action);
      if (action === "screenshot") {
        assert.equal((options.screenshotOptions as { encoding?: string }).encoding, "base64");
        assert.equal((options.screenshotOptions as { type?: string }).type, "jpeg");
        return new Response("data:image/jpeg;base64,aGVsbG8=", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      if (action === "links") {
        return Response.json({ success: true, result: ["https://example.com/a"], meta: { status: 200, title: "Links" } });
      }
      if (action === "json") {
        assert.equal(options.prompt, "the heading");
        return Response.json({ success: true, result: { heading: "Hello" }, meta: { status: 200, title: "JSON" } });
      }
      assert.deepEqual(options.formats, ["markdown", "content"]);
      return Response.json({
        success: true,
        result: { markdown: "# Hello", content: "<h1>Hello</h1>" },
        meta: { status: 200, title: "Snap" },
      });
    },
  } as unknown as BrowserRun;
  const live = { BROWSER: browserWithText };
  const links = JSON.parse(await runBrowser(live, { url: "https://example.com", operation: "links" }, undefined)) as {
    links: string[];
  };
  assert.deepEqual(links.links, ["https://example.com/a"]);
  const shot = JSON.parse(await runBrowser(live, { url: "https://example.com", operation: "screenshot" }, undefined)) as {
    screenshot: string;
    mediaType: string;
  };
  assert.equal(shot.mediaType, "image/jpeg");
  assert.match(shot.screenshot, /^data:image\/jpeg/);
  const extracted = JSON.parse(
    await runBrowser(live, { url: "https://example.com", operation: "json", prompt: "the heading" }, undefined),
  ) as { json: { heading: string } };
  assert.equal(extracted.json.heading, "Hello");
  const snap = JSON.parse(
    await runBrowser(
      live,
      { url: "https://example.com", operation: "snapshot", formats: ["markdown", "content"] },
      undefined,
    ),
  ) as { snapshot: { markdown: string } };
  assert.equal(snap.snapshot.markdown, "# Hello");
  await assert.rejects(() => runBrowser(live, { url: "https://example.com", operation: "json" }, undefined), /prompt/);
  await assert.rejects(
    () => runBrowser(live, { url: "https://example.com", operation: "snapshot", formats: ["markdown"] }, undefined),
    /two formats/,
  );
  assert.deepEqual(seen, ["links", "screenshot", "json", "snapshot"]);
});

test("pdf returns base64 and accessibilityTree returns the root role", async () => {
  const env = {
    BROWSER: {
      async quickAction(action: string) {
        if (action === "pdf") {
          return new Response(Uint8Array.from([1, 2, 3]), {
            status: 200,
            headers: { "content-type": "application/pdf" },
          });
        }
        return Response.json({
          success: true,
          result: { accessibilityTree: { role: "RootWebArea", name: "Example" } },
          meta: { status: 200, title: "Example" },
        });
      },
    } as unknown as BrowserRun,
  };
  const pdf = JSON.parse(
    await runBrowser(env, { url: "https://example.com", operation: "pdf", pageFormat: "a4", landscape: true }, undefined),
  ) as { pdf: string; mediaType: string };
  assert.equal(pdf.mediaType, "application/pdf");
  assert.equal(pdf.pdf, Buffer.from([1, 2, 3]).toString("base64"));
  const tree = JSON.parse(
    await runBrowser(env, { url: "https://example.com", operation: "accessibilityTree", selector: "main" }, undefined),
  ) as { accessibilityTree: { role: string } };
  assert.equal(tree.accessibilityTree.role, "RootWebArea");
});
