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

export const BROWSER_OPERATIONS = ["markdown", "content", "scrape"] as const;

export type BrowserOperation = (typeof BROWSER_OPERATIONS)[number];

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
  if (raw === "content" || raw === "markdown" || raw === "scrape") return raw;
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
  if (value === "content" || value === "markdown" || value === "scrape") return value;
  return { error: "operation is content, markdown, or scrape." };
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
