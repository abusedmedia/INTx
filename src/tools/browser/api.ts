import { parseRequestUrl } from "../request-url.ts";
import type { ToolSettingValue } from "../types.ts";
import { BROWSER_RUN_REQUIRED, browserBinding } from "./binding.ts";
import {
  browserActionOptions,
  browserPageFields,
  clipBrowserText,
  isWaitUntil,
  MAX_BROWSER_TEXT,
  readBrowserRunBody,
  textResult,
  urlToMarkdownViaBrowser,
  type BrowserNavigateOptions,
  type BrowserTextResult,
  type BrowserWaitUntil,
} from "../../worker/markdown/convert.ts";

export const BROWSER_OPERATIONS = [
  "markdown",
  "content",
  "scrape",
  "links",
  "screenshot",
  "pdf",
  "snapshot",
  "json",
  "accessibilityTree",
] as const;

export type BrowserOperation = (typeof BROWSER_OPERATIONS)[number];

const OPERATION_SET = new Set<string>(BROWSER_OPERATIONS);
const SNAPSHOT_FORMATS = new Set(["content", "screenshot", "markdown", "accessibilityTree"]);
const IMAGE_TYPES = new Set(["png", "jpeg", "webp"]);
const PAGE_FORMATS = new Set(["letter", "legal", "tabloid", "ledger", "a0", "a1", "a2", "a3", "a4", "a5", "a6"]);
const OPERATION_ERROR =
  "operation is markdown, content, scrape, links, screenshot, pdf, snapshot, json, or accessibilityTree.";

const RESOURCE_TYPES = new Set<string>([
  "document",
  "stylesheet",
  "image",
  "media",
  "font",
  "script",
  "texttrack",
  "xhr",
  "fetch",
  "prefetch",
  "eventsource",
  "websocket",
  "manifest",
  "signedexchange",
  "ping",
  "cspviolationreport",
  "preflight",
  "other",
]);

const GOTO_KEYS = new Set(["timeout", "waitUntil"]);
const MAX_SELECTORS = 16;
const MAX_SELECTOR = 200;
const MAX_PATTERNS = 8;
const MAX_PATTERN = 200;
const MAX_URL = 2000;

export function browserOperation(values: Record<string, ToolSettingValue> | undefined): BrowserOperation {
  const raw = values?.operation;
  if (typeof raw === "string" && OPERATION_SET.has(raw)) return raw as BrowserOperation;
  return "markdown";
}

/** Keep a saved page-load JSON object, or an empty string when it is blank. */
export function normalizeGotoOptionsSetting(raw: string): { stored: string } | { error: string } {
  const read = readGotoOptions(raw);
  if ("error" in read) return read;
  if (!read.gotoOptions) return { stored: "" };
  return { stored: JSON.stringify(read.gotoOptions) };
}

export async function runBrowser(
  env: object,
  args: Record<string, unknown>,
  values: Record<string, ToolSettingValue> | undefined,
): Promise<string> {
  const url = readUrl(args.url);
  if (typeof url !== "string") throw new Error(url.error);
  const browser = browserBinding(env);
  if (!browser) throw new Error(BROWSER_RUN_REQUIRED);
  const operation = readOperation(args.operation, browserOperation(values));
  if (typeof operation !== "string") throw new Error(operation.error);
  const page = readNavigate(args, values);
  if ("error" in page) throw new Error(page.error);

  if (operation === "markdown") {
    const result = await urlToMarkdownViaBrowser(browser, url, page.options);
    return JSON.stringify(pagePayload("markdown", url, result, { markdown: result.text }));
  }

  if (operation === "content") {
    const body = await callQuickAction(() => browser.quickAction("content", browserActionOptions({ url }, page.options)));
    const result = textResult(body, "Browser Run returned no page.");
    return JSON.stringify(pagePayload("content", url, result, { content: result.text }));
  }

  if (operation === "scrape") {
    const elements = readElements(args.elements);
    if ("error" in elements) throw new Error(elements.error);
    const body = await callQuickAction(() =>
      browser.quickAction("scrape", {
        ...browserActionOptions({ url }, page.options),
        elements: elements.elements,
      }),
    );
    const scraped = readScrape(body);
    return JSON.stringify(
      pagePayload(
        "scrape",
        url,
        { title: scraped.title, status: scraped.status, finalUrl: scraped.finalUrl, truncated: scraped.truncated },
        { scrape: scraped.scrape },
      ),
    );
  }

  if (operation === "links") {
    const flags = readLinkFlags(args);
    if ("error" in flags) throw new Error(flags.error);
    const body = await callQuickAction(() =>
      browser.quickAction("links", {
        ...browserActionOptions({ url }, page.options),
        ...(flags.visibleLinksOnly !== undefined ? { visibleLinksOnly: flags.visibleLinksOnly } : {}),
        ...(flags.excludeExternalLinks !== undefined ? { excludeExternalLinks: flags.excludeExternalLinks } : {}),
      }),
    );
    const listed = readLinks(body);
    return JSON.stringify(
      pagePayload(
        "links",
        url,
        { title: listed.title, status: listed.status, finalUrl: listed.finalUrl, truncated: listed.truncated },
        { links: listed.links },
      ),
    );
  }

  if (operation === "screenshot") {
    const shot = readScreenshot(args);
    if ("error" in shot) throw new Error(shot.error);
    const image = await callMedia(
      () =>
        browser.quickAction("screenshot", {
          ...browserActionOptions({ url }, page.options),
          ...(shot.selector ? { selector: shot.selector } : {}),
          screenshotOptions: {
            encoding: "base64",
            type: shot.imageType,
            ...(shot.fullPage ? { fullPage: true } : {}),
            ...(shot.imageType === "jpeg" || shot.imageType === "webp" ? { quality: 60 } : {}),
          },
        }),
      "screenshot",
    );
    return JSON.stringify(
      pagePayload("screenshot", url, { title: "", status: 0, truncated: false }, { screenshot: image.data, mediaType: image.mediaType }),
    );
  }

  if (operation === "pdf") {
    const pdf = readPdf(args);
    if ("error" in pdf) throw new Error(pdf.error);
    const file = await callMedia(
      () =>
        browser.quickAction("pdf", {
          ...browserActionOptions({ url }, page.options),
          ...(pdf.landscape || pdf.pageFormat
            ? { pdfOptions: { ...(pdf.landscape ? { landscape: true } : {}), ...(pdf.pageFormat ? { format: pdf.pageFormat } : {}) } }
            : {}),
        }),
      "pdf",
    );
    return JSON.stringify(
      pagePayload("pdf", url, { title: "", status: 0, truncated: false }, { pdf: file.data, mediaType: file.mediaType }),
    );
  }

  if (operation === "snapshot") {
    const formats = readFormats(args.formats);
    if ("error" in formats) throw new Error(formats.error);
    const body = await callQuickAction(() =>
      browser.quickAction("snapshot", {
        ...browserActionOptions({ url }, page.options),
        formats: formats.formats,
      }),
    );
    const snap = readSnapshot(body);
    return JSON.stringify(
      pagePayload(
        "snapshot",
        url,
        { title: snap.title, status: snap.status, finalUrl: snap.finalUrl, truncated: snap.truncated },
        { snapshot: snap.snapshot },
      ),
    );
  }

  if (operation === "json") {
    const prompt = readPrompt(args.prompt);
    if ("error" in prompt) throw new Error(prompt.error);
    const schema = readResponseFormat(args.responseFormat);
    if ("error" in schema) throw new Error(schema.error);
    if (!prompt.prompt && !schema.format) throw new Error("Pass a prompt.");
    const body = await callQuickAction(() =>
      browser.quickAction("json", {
        ...browserActionOptions({ url }, page.options),
        ...(prompt.prompt ? { prompt: prompt.prompt } : {}),
        ...(schema.format ? { response_format: schema.format } : {}),
      } as BrowserRunJsonOptions),
    );
    const extracted = readJsonResult(body);
    return JSON.stringify(
      pagePayload(
        "json",
        url,
        { title: extracted.title, status: extracted.status, finalUrl: extracted.finalUrl, truncated: false },
        { json: extracted.json },
      ),
    );
  }

  const treeOptions = readTree(args);
  if ("error" in treeOptions) throw new Error(treeOptions.error);
  const body = await callQuickAction(() =>
    browser.quickAction("accessibilityTree", {
      ...browserActionOptions({ url }, page.options),
      ...(treeOptions.root ? { root: treeOptions.root } : {}),
      ...(treeOptions.interestingOnly !== undefined ? { interestingOnly: treeOptions.interestingOnly } : {}),
    }),
  );
  const tree = readTreeResult(body);
  return JSON.stringify(
    pagePayload(
      "accessibilityTree",
      url,
      { title: tree.title, status: tree.status, finalUrl: tree.finalUrl, truncated: tree.truncated },
      { accessibilityTree: tree.accessibilityTree },
    ),
  );
}

export function blockedBrowserHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return false;
  if (host === "0.0.0.0" || host === "metadata.google.internal" || host === "metadata") return true;
  if (host.endsWith(".local") || host.endsWith(".internal")) return true;
  return privateIpv4(host);
}

function pagePayload(
  operation: BrowserOperation,
  url: string,
  result: Pick<BrowserTextResult, "title" | "status" | "finalUrl" | "truncated">,
  extra: Record<string, unknown>,
): Record<string, unknown> {
  return {
    operation,
    url,
    title: result.title,
    status: result.status,
    ...(result.finalUrl ? { finalUrl: result.finalUrl } : {}),
    ...(result.truncated ? { truncated: true } : {}),
    ...extra,
  };
}

async function callQuickAction(run: () => Promise<Response>): Promise<unknown> {
  try {
    return await readBrowserRunBody(await run());
  } catch (error) {
    if (error instanceof Error && error.message) throw error;
    throw new Error("Browser Run could not open that page.");
  }
}

function readUrl(value: unknown): string | { error: string } {
  if (typeof value !== "string" || !value.trim()) return { error: "Enter an https URL." };
  const trimmed = value.trim();
  if (trimmed.length > MAX_URL) return { error: "The URL is too long." };
  const url = parseRequestUrl(trimmed);
  if (!url) return { error: "Enter an https URL." };
  let hostname = "";
  try {
    hostname = new URL(url).hostname;
  } catch {
    return { error: "Enter an https URL." };
  }
  if (blockedBrowserHost(hostname)) return { error: "That host is not allowed." };
  return url;
}

function readOperation(value: unknown, fallback: BrowserOperation): BrowserOperation | { error: string } {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "string" && OPERATION_SET.has(value)) return value as BrowserOperation;
  return { error: OPERATION_ERROR };
}

function readNavigate(
  args: Record<string, unknown>,
  values: Record<string, ToolSettingValue> | undefined,
): { options: BrowserNavigateOptions } | { error: string } {
  const saved = readGotoOptions(typeof values?.gotoOptions === "string" ? values.gotoOptions : "");
  if ("error" in saved) return saved;
  const passed = args.gotoOptions === undefined ? {} : readGotoOptions(args.gotoOptions);
  if ("error" in passed) return passed;
  const resources = readResourceTypes(args.rejectResourceTypes);
  if ("error" in resources) return resources;
  const patterns = readPatterns(args.rejectRequestPattern);
  if ("error" in patterns) return patterns;
  const gotoOptions = { ...saved.gotoOptions, ...passed.gotoOptions };
  const options: BrowserNavigateOptions = {
    ...(Object.keys(gotoOptions).length ? { gotoOptions } : {}),
    ...(resources.types.length ? { rejectResourceTypes: resources.types } : {}),
    ...(patterns.patterns.length ? { rejectRequestPattern: patterns.patterns } : {}),
  };
  return { options };
}

function readGotoOptions(value: unknown): { gotoOptions?: BrowserNavigateOptions["gotoOptions"] } | { error: string } {
  if (value === undefined || value === null || value === "") return {};
  let parsed: unknown = value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return {};
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { error: "Enter page load options as JSON." };
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "Enter page load options as JSON." };
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!GOTO_KEYS.has(key)) return { error: "Page load options accept timeout and waitUntil." };
  }
  const goto: { timeout?: number; waitUntil?: BrowserWaitUntil } = {};
  if ("timeout" in record && record.timeout !== undefined) {
    if (typeof record.timeout !== "number" || !Number.isInteger(record.timeout) || record.timeout < 0 || record.timeout > 60_000) {
      return { error: "timeout is a whole number of milliseconds up to 60000." };
    }
    goto.timeout = record.timeout;
  }
  if ("waitUntil" in record && record.waitUntil !== undefined) {
    if (typeof record.waitUntil !== "string" || !isWaitUntil(record.waitUntil)) {
      return { error: "waitUntil is load, domcontentloaded, networkidle0, or networkidle2." };
    }
    goto.waitUntil = record.waitUntil;
  }
  return Object.keys(goto).length ? { gotoOptions: goto } : {};
}

function readResourceTypes(value: unknown): { types: BrowserRunResourceType[] } | { error: string } {
  if (value === undefined || value === null || value === "") return { types: [] };
  const list = readList(value, "rejectResourceTypes is a list of resource types.");
  if ("error" in list) return list;
  if (list.items.length > 16) return { error: "Pass at most 16 resource types." };
  const types: BrowserRunResourceType[] = [];
  for (const item of list.items) {
    if (!RESOURCE_TYPES.has(item)) return { error: "That resource type is not supported." };
    if (!types.includes(item as BrowserRunResourceType)) types.push(item as BrowserRunResourceType);
  }
  return { types };
}

function readPatterns(value: unknown): { patterns: string[] } | { error: string } {
  if (value === undefined || value === null || value === "") return { patterns: [] };
  const list = readList(value, "rejectRequestPattern is a list of regular expressions.");
  if ("error" in list) return list;
  if (list.items.length > MAX_PATTERNS) return { error: `Pass at most ${MAX_PATTERNS} request patterns.` };
  const patterns: string[] = [];
  for (const item of list.items) {
    if (item.length > MAX_PATTERN) return { error: "A request pattern is too long." };
    try {
      new RegExp(item);
    } catch {
      return { error: "A request pattern is not a regular expression." };
    }
    if (!patterns.includes(item)) patterns.push(item);
  }
  return { patterns };
}

function readList(value: unknown, error: string): { items: string[] } | { error: string } {
  let parsed = value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return { items: [] };
    if (trimmed.startsWith("[")) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return { error };
      }
    } else {
      parsed = trimmed.split(",").map((item) => item.trim()).filter(Boolean);
    }
  }
  if (!Array.isArray(parsed)) return { error };
  const items: string[] = [];
  for (const item of parsed) {
    if (typeof item !== "string" || !item.trim()) return { error };
    items.push(item.trim());
  }
  return { items };
}

function readElements(value: unknown): { elements: { selector: string }[] } | { error: string } {
  let parsed = value;
  if (typeof value === "string" && value.trim().startsWith("[")) {
    try {
      parsed = JSON.parse(value);
    } catch {
      return { error: "Pass elements as a list of selectors." };
    }
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return { error: "Pass elements as a list of selectors." };
  if (parsed.length > MAX_SELECTORS) return { error: `Pass at most ${MAX_SELECTORS} selectors.` };
  const elements: { selector: string }[] = [];
  for (const item of parsed) {
    const selector =
      item && typeof item === "object" && "selector" in item && typeof (item as { selector: unknown }).selector === "string"
        ? (item as { selector: string }).selector.trim()
        : "";
    if (!selector || selector.length > MAX_SELECTOR) return { error: "Each element needs a selector." };
    elements.push({ selector });
  }
  return { elements };
}

function readScrape(body: unknown): { scrape: unknown; truncated: boolean; title: string; status: number; finalUrl?: string } {
  if (!body || typeof body !== "object" || !Array.isArray((body as { result?: unknown }).result)) {
    throw new Error("Browser Run returned no elements.");
  }
  const record = body as { result: unknown[]; meta?: unknown };
  const meta = browserPageFields(record.meta);
  let remaining = MAX_BROWSER_TEXT;
  let truncated = false;
  const scrape = record.result.map((group) => {
    if (!group || typeof group !== "object") return { selector: "", results: [] };
    const row = group as { selector?: unknown; results?: unknown };
    const results = Array.isArray(row.results) ? row.results : [];
    return {
      selector: typeof row.selector === "string" ? row.selector : "",
      results: results.map((item) => {
        const fields = item && typeof item === "object" ? (item as { text?: unknown; html?: unknown; attributes?: unknown }) : {};
        const text = clipField(fields.text, remaining);
        remaining -= text.value.length;
        if (text.truncated) truncated = true;
        const html = clipField(fields.html, remaining);
        remaining -= html.value.length;
        if (html.truncated) truncated = true;
        return { text: text.value, html: html.value, attributes: clipAttributes(fields.attributes) };
      }),
    };
  });
  return { scrape, truncated, title: meta.title, status: meta.status, finalUrl: meta.finalUrl };
}

function clipField(value: unknown, remaining: number): { value: string; truncated: boolean } {
  const text = typeof value === "string" ? value : "";
  if (remaining <= 0) return { value: "", truncated: text.length > 0 };
  const clipped = clipBrowserText(text.slice(0, remaining));
  return { value: clipped.text, truncated: clipped.truncated || text.length > remaining };
}

function clipAttributes(value: unknown): { name: string; value: string }[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).map((attribute) => {
    if (!attribute || typeof attribute !== "object") return { name: "", value: "" };
    const row = attribute as { name?: unknown; value?: unknown };
    return {
      name: typeof row.name === "string" ? row.name.slice(0, 200) : "",
      value: typeof row.value === "string" ? row.value.slice(0, 500) : "",
    };
  });
}

async function callMedia(
  run: () => Promise<Response>,
  label: "screenshot" | "pdf",
): Promise<{ data: string; mediaType: string }> {
  let response: Response;
  try {
    response = await run();
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Browser Run could not open that page.";
    throw new Error(detail);
  }
  const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!response.ok || type.includes("json")) {
    await readBrowserRunBody(response);
    throw new Error(label === "pdf" ? "Browser Run returned no PDF." : "Browser Run returned no image.");
  }
  let data = "";
  let mediaType = type || (label === "pdf" ? "application/pdf" : "image/png");
  if (type.startsWith("text/")) {
    data = (await response.text()).trim();
    if (data.startsWith("data:")) {
      const marker = data.indexOf(",");
      const mime = marker >= 0 ? data.slice(5, marker).split(";")[0]?.trim() : "";
      if (mime) mediaType = mime;
    }
  } else {
    data = encodeBase64(new Uint8Array(await response.arrayBuffer()));
  }
  if (!data) throw new Error(label === "pdf" ? "Browser Run returned no PDF." : "Browser Run returned no image.");
  if (data.length > MAX_BROWSER_TEXT) throw new Error(label === "pdf" ? "The PDF is too large." : "The screenshot is too large.");
  return { data, mediaType };
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  const size = 0x8000;
  for (let index = 0; index < bytes.length; index += size) {
    binary += String.fromCharCode(...bytes.subarray(index, index + size));
  }
  return btoa(binary);
}

function readLinkFlags(
  args: Record<string, unknown>,
): { visibleLinksOnly?: boolean; excludeExternalLinks?: boolean } | { error: string } {
  const visible = readBoolean(args.visibleLinksOnly, "visibleLinksOnly");
  if ("error" in visible) return visible;
  const external = readBoolean(args.excludeExternalLinks, "excludeExternalLinks");
  if ("error" in external) return external;
  return {
    ...(visible.value !== undefined ? { visibleLinksOnly: visible.value } : {}),
    ...(external.value !== undefined ? { excludeExternalLinks: external.value } : {}),
  };
}

function readScreenshot(
  args: Record<string, unknown>,
): { selector?: string; fullPage: boolean; imageType: "png" | "jpeg" | "webp" } | { error: string } {
  const selector = readSelector(args.selector);
  if ("error" in selector) return selector;
  const fullPage = readBoolean(args.fullPage, "fullPage");
  if ("error" in fullPage) return fullPage;
  const imageType = readImageType(args.imageType);
  if ("error" in imageType) return imageType;
  return { ...(selector.selector ? { selector: selector.selector } : {}), fullPage: fullPage.value === true, imageType: imageType.type };
}

function readPdf(
  args: Record<string, unknown>,
): { landscape: boolean; pageFormat?: "letter" | "legal" | "tabloid" | "ledger" | "a0" | "a1" | "a2" | "a3" | "a4" | "a5" | "a6" } | { error: string } {
  const landscape = readBoolean(args.landscape, "landscape");
  if ("error" in landscape) return landscape;
  const pageFormat = readPageFormat(args.pageFormat);
  if ("error" in pageFormat) return pageFormat;
  return { landscape: landscape.value === true, ...(pageFormat.format ? { pageFormat: pageFormat.format } : {}) };
}

function readFormats(value: unknown): { formats: BrowserRunSnapshotFormat[] } | { error: string } {
  const list = readList(value, "formats is a list of content, screenshot, markdown, or accessibilityTree.");
  if ("error" in list) return list;
  if (list.items.length < 2) return { error: "snapshot needs at least two formats." };
  const formats: BrowserRunSnapshotFormat[] = [];
  for (const item of list.items) {
    if (!SNAPSHOT_FORMATS.has(item)) return { error: "formats are content, screenshot, markdown, or accessibilityTree." };
    if (!formats.includes(item as BrowserRunSnapshotFormat)) formats.push(item as BrowserRunSnapshotFormat);
  }
  if (formats.length < 2) return { error: "snapshot needs at least two formats." };
  if (formats.length > 4) return { error: "Pass at most 4 snapshot formats." };
  return { formats };
}

function readPrompt(value: unknown): { prompt?: string } | { error: string } {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value !== "string" || !value.trim()) return { error: "Pass a prompt." };
  const prompt = value.trim();
  if (prompt.length > 4000) return { error: "The prompt is too long." };
  return { prompt };
}

function readResponseFormat(value: unknown): { format?: AiTextGenerationResponseFormat } | { error: string } {
  if (value === undefined || value === null || value === "") return {};
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return { error: "responseFormat is a JSON object." };
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "responseFormat is a JSON object." };
  if (JSON.stringify(parsed).length > 8000) return { error: "responseFormat is too long." };
  return { format: parsed as AiTextGenerationResponseFormat };
}

function readTree(args: Record<string, unknown>): { root?: string; interestingOnly?: boolean } | { error: string } {
  const selector = readSelector(args.selector);
  if ("error" in selector) return selector;
  const interesting = readBoolean(args.interestingOnly, "interestingOnly");
  if ("error" in interesting) return interesting;
  return {
    ...(selector.selector ? { root: selector.selector } : {}),
    ...(interesting.value !== undefined ? { interestingOnly: interesting.value } : {}),
  };
}

function readBoolean(value: unknown, name: string): { value?: boolean } | { error: string } {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value === "boolean") return { value };
  return { error: `${name} is true or false.` };
}

function readSelector(value: unknown): { selector?: string } | { error: string } {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value !== "string" || !value.trim()) return { error: "Pass a selector." };
  const selector = value.trim();
  if (selector.length > MAX_SELECTOR) return { error: "The selector is too long." };
  return { selector };
}

function readImageType(value: unknown): { type: "png" | "jpeg" | "webp" } | { error: string } {
  if (value === undefined || value === null || value === "") return { type: "jpeg" };
  if (typeof value !== "string" || !IMAGE_TYPES.has(value)) return { error: "imageType is png, jpeg, or webp." };
  return { type: value as "png" | "jpeg" | "webp" };
}

function readPageFormat(
  value: unknown,
): { format?: "letter" | "legal" | "tabloid" | "ledger" | "a0" | "a1" | "a2" | "a3" | "a4" | "a5" | "a6" } | { error: string } {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value !== "string" || !PAGE_FORMATS.has(value)) return { error: "pageFormat is letter, legal, tabloid, ledger, or a0 through a6." };
  return { format: value as "letter" | "legal" | "tabloid" | "ledger" | "a0" | "a1" | "a2" | "a3" | "a4" | "a5" | "a6" };
}

function readLinks(body: unknown): { links: string[]; truncated: boolean; title: string; status: number; finalUrl?: string } {
  if (!body || typeof body !== "object" || !Array.isArray((body as { result?: unknown }).result)) {
    throw new Error("Browser Run returned no links.");
  }
  const record = body as { result: unknown[]; meta?: unknown };
  const meta = browserPageFields(record.meta);
  const links: string[] = [];
  let used = 0;
  let truncated = false;
  for (const item of record.result) {
    if (typeof item !== "string" || !item.trim()) continue;
    if (links.length >= 200 || used + item.length > MAX_BROWSER_TEXT) {
      truncated = true;
      break;
    }
    links.push(item);
    used += item.length;
  }
  if (!truncated && links.length < record.result.filter((item) => typeof item === "string" && item.trim()).length) truncated = true;
  return { links, truncated, ...meta };
}

function readSnapshot(body: unknown): { snapshot: Record<string, unknown>; truncated: boolean; title: string; status: number; finalUrl?: string } {
  if (!body || typeof body !== "object" || !((body as { result?: unknown }).result) || typeof (body as { result?: unknown }).result !== "object") {
    throw new Error("Browser Run returned no snapshot.");
  }
  const record = body as { result: Record<string, unknown>; meta?: unknown };
  const meta = browserPageFields(record.meta);
  let remaining = MAX_BROWSER_TEXT;
  let truncated = false;
  const snapshot: Record<string, unknown> = {};
  for (const key of ["markdown", "content"] as const) {
    if (typeof record.result[key] !== "string") continue;
    const clipped = clipField(record.result[key], remaining);
    snapshot[key] = clipped.value;
    remaining -= clipped.value.length;
    if (clipped.truncated) truncated = true;
  }
  if (typeof record.result.screenshot === "string") {
    if (record.result.screenshot.length <= remaining) {
      snapshot.screenshot = record.result.screenshot;
      remaining -= record.result.screenshot.length;
    } else {
      truncated = true;
    }
  }
  if ("accessibilityTree" in record.result) {
    const clipped = clipJson(record.result.accessibilityTree, remaining);
    snapshot.accessibilityTree = clipped.value;
    if (clipped.truncated) truncated = true;
  }
  return { snapshot, truncated, ...meta };
}

function readJsonResult(body: unknown): { json: unknown; title: string; status: number; finalUrl?: string } {
  if (!body || typeof body !== "object" || !("result" in body)) throw new Error("Browser Run returned no JSON.");
  const record = body as { result: unknown; meta?: unknown };
  if (JSON.stringify(record.result).length > MAX_BROWSER_TEXT) throw new Error("The JSON result is too large.");
  return { json: record.result, ...browserPageFields(record.meta) };
}

function readTreeResult(body: unknown): { accessibilityTree: unknown; truncated: boolean; title: string; status: number; finalUrl?: string } {
  if (!body || typeof body !== "object" || !("result" in body)) throw new Error("Browser Run returned no accessibility tree.");
  const record = body as { result: { accessibilityTree?: unknown }; meta?: unknown };
  const tree = record.result && typeof record.result === "object" ? record.result.accessibilityTree ?? null : null;
  const clipped = clipJson(tree, MAX_BROWSER_TEXT);
  return { accessibilityTree: clipped.value, truncated: clipped.truncated, ...browserPageFields(record.meta) };
}

function clipJson(value: unknown, budget: number): { value: unknown; truncated: boolean } {
  if (JSON.stringify(value).length <= budget) return { value, truncated: false };
  return { value: pruneTree(value, { left: budget }), truncated: true };
}

function pruneTree(value: unknown, budget: { left: number }): unknown {
  if (!value || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    if (key === "children") continue;
    copy[key] = typeof item === "string" && item.length > 200 ? item.slice(0, 200) : item;
  }
  budget.left -= JSON.stringify(copy).length;
  const children = Array.isArray(source.children) ? source.children : undefined;
  if (!children || budget.left < 40) return copy;
  const kept: unknown[] = [];
  for (const child of children) {
    if (budget.left < 40) break;
    kept.push(pruneTree(child, budget));
  }
  if (kept.length) copy.children = kept;
  return copy;
}

function privateIpv4(host: string): boolean {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part > 255)) return true;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  return false;
}
