import assert from "node:assert/strict";
import test from "node:test";
import {
  bodyFromWorkersAiConversion,
  htmlStringToMarkdownViaAi,
  htmlToMarkdownViaBrowser,
  MAX_BROWSER_TEXT,
  urlToMarkdownViaBrowser,
} from "./convert.ts";

test("reads text from a Workers AI conversion", () => {
  assert.equal(
    bodyFromWorkersAiConversion({
      id: "1",
      name: "a.pdf",
      mimeType: "application/pdf",
      format: "text",
      tokens: 3,
      data: "  hello world  ",
    }),
    "hello world",
  );
});

test("surfaces a Workers AI conversion error", () => {
  assert.throws(
    () =>
      bodyFromWorkersAiConversion({
        id: "1",
        name: "a.pdf",
        mimeType: "application/pdf",
        format: "error",
        error: "unsupported",
      }),
    /unsupported/,
  );
});

test("converts a static HTML string with Workers AI", async () => {
  const ai = {
    async toMarkdown(file: { name: string; blob: Blob }) {
      assert.equal(file.name, "snippet.html");
      assert.equal(await file.blob.text(), "<p>Hello</p>");
      return {
        id: "1",
        name: "snippet.html",
        mimeType: "text/html",
        format: "text",
        tokens: 1,
        data: "Hello",
      };
    },
  } as unknown as Ai;
  assert.equal(await htmlStringToMarkdownViaAi(ai, "  <p>Hello</p>  ", "snippet.html"), "Hello");
});

test("renders a URL to markdown through Browser Run", async () => {
  const seen: { action: string; url?: string; waitUntil?: string }[] = [];
  const browser = {
    async quickAction(action: string, options: { url?: string; gotoOptions?: { waitUntil?: string } }) {
      seen.push({ action, url: options.url, waitUntil: options.gotoOptions?.waitUntil });
      return Response.json({
        success: true,
        result: "# Example",
        meta: { status: 200, title: "Example", finalUrl: "https://example.com/page" },
      });
    },
  } as unknown as BrowserRun;
  const result = await urlToMarkdownViaBrowser(browser, "https://example.com", {
    gotoOptions: { waitUntil: "networkidle0" },
  });
  assert.deepEqual(seen, [{ action: "markdown", url: "https://example.com", waitUntil: "networkidle0" }]);
  assert.equal(result.text, "# Example");
  assert.equal(result.title, "Example");
  assert.equal(result.status, 200);
  assert.equal(result.finalUrl, "https://example.com/page");
  assert.equal(result.truncated, false);
});

test("converts HTML through Browser Run markdown", async () => {
  const browser = {
    async quickAction(action: string, options: { html?: string }) {
      assert.equal(action, "markdown");
      assert.equal(options.html, "<h1>Hi</h1>");
      return Response.json({ success: true, result: "# Hi", meta: { status: 200, title: "" } });
    },
  } as unknown as BrowserRun;
  const result = await htmlToMarkdownViaBrowser(browser, "  <h1>Hi</h1>  ");
  assert.equal(result.text, "# Hi");
});

test("clips a long Browser Run markdown result", async () => {
  const browser = {
    async quickAction() {
      return Response.json({
        success: true,
        result: "x".repeat(MAX_BROWSER_TEXT + 20),
        meta: { status: 200, title: "Long" },
      });
    },
  } as unknown as BrowserRun;
  const result = await urlToMarkdownViaBrowser(browser, "https://example.com");
  assert.equal(result.text.length, MAX_BROWSER_TEXT);
  assert.equal(result.truncated, true);
});

test("surfaces a Browser Run error", async () => {
  const browser = {
    async quickAction() {
      return Response.json({ success: false, errors: [{ message: "navigation timeout" }] }, { status: 422 });
    },
  } as unknown as BrowserRun;
  await assert.rejects(() => urlToMarkdownViaBrowser(browser, "https://example.com"), /navigation timeout/);
});
