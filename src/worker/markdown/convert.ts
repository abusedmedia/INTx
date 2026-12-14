/** Workers AI file conversion, and Browser Run markdown for a rendered page. */

export const MAX_BROWSER_TEXT = 100_000;

const WAIT_UNTIL = new Set(["load", "domcontentloaded", "networkidle0", "networkidle2"]);

export type BrowserWaitUntil = "load" | "domcontentloaded" | "networkidle0" | "networkidle2";

export type BrowserNavigateOptions = {
  gotoOptions?: {
    timeout?: number;
    waitUntil?: BrowserWaitUntil;
  };
  rejectResourceTypes?: BrowserRunResourceType[];
  rejectRequestPattern?: string[];
};

export type BrowserTextResult = {
  text: string;
  title: string;
  status: number;
  finalUrl?: string;
  truncated: boolean;
};

/** Map a Workers AI toMarkdown result to document body text, or throw. */
export function bodyFromWorkersAiConversion(result: ConversionResponse): string {
  if (result.format === "error") {
    throw new Error(result.error?.trim() || "The file could not be converted.");
  }
  const body = typeof result.data === "string" ? result.data.trim() : "";
  if (!body) throw new Error("The conversion returned no text.");
  return body;
}

export async function fileToMarkdown(
  ai: Ai,
  file: { name: string; type?: string; blob: Blob },
): Promise<string> {
  const name = file.name.replace(/^.*[/\\]/, "").trim() || "document";
  const type = file.type?.trim() || undefined;
  const blob = type && file.blob.type !== type ? new Blob([file.blob], { type }) : file.blob;
  let result: ConversionResponse;
  try {
    result = await ai.toMarkdown(
      { name, blob },
      {
        conversionOptions: {
          output: { format: "text" },
          pdf: { metadata: false },
        },
      },
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Workers AI could not convert the file.";
    throw new Error(detail);
  }
  return bodyFromWorkersAiConversion(result);
}

/** Convert a static HTML string with Workers AI. This does not run the page. */
export async function htmlStringToMarkdownViaAi(ai: Ai, html: string, name = "page.html"): Promise<string> {
  const source = html.trim();
  if (!source) throw new Error("Enter HTML.");
  const blob = new Blob([source], { type: "text/html" });
  return fileToMarkdown(ai, { name, type: "text/html", blob });
}

/** Render a URL in Browser Run and return Markdown. */
export async function urlToMarkdownViaBrowser(
  browser: BrowserRun,
  url: string,
  opts?: BrowserNavigateOptions,
): Promise<BrowserTextResult> {
  return markdownFromBrowser(browser, { url }, opts);
}

/** Convert HTML in Browser Run. The HTML is not fetched from a URL. */
export async function htmlToMarkdownViaBrowser(
  browser: BrowserRun,
  html: string,
  opts?: BrowserNavigateOptions,
): Promise<BrowserTextResult> {
  const source = html.trim();
  if (!source) throw new Error("Enter HTML.");
  return markdownFromBrowser(browser, { html: source }, opts);
}

export async function readBrowserRunBody(response: Response): Promise<unknown> {
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    throw new Error("Browser Run returned a response that is not JSON.");
  }
  if (!response.ok || !isSuccess(body)) {
    throw new Error(browserRunError(body));
  }
  return body;
}

export function browserActionOptions(
  target: { url: string } | { html: string },
  opts?: BrowserNavigateOptions,
): BrowserRunMarkdownOptions {
  return {
    ...target,
    ...(opts?.gotoOptions ? { gotoOptions: opts.gotoOptions } : {}),
    ...(opts?.rejectResourceTypes?.length ? { rejectResourceTypes: opts.rejectResourceTypes } : {}),
    ...(opts?.rejectRequestPattern?.length ? { rejectRequestPattern: opts.rejectRequestPattern } : {}),
  };
}

export function clipBrowserText(value: string): { text: string; truncated: boolean } {
  if (value.length <= MAX_BROWSER_TEXT) return { text: value, truncated: false };
  return { text: value.slice(0, MAX_BROWSER_TEXT), truncated: true };
}

function isSuccess(body: unknown): body is { success: true; result: unknown; meta?: unknown } {
  return Boolean(body && typeof body === "object" && (body as { success?: unknown }).success === true);
}

export function browserRunError(body: unknown): string {
  if (body && typeof body === "object" && Array.isArray((body as { errors?: unknown }).errors)) {
    const first = (body as { errors: { message?: unknown }[] }).errors[0];
    if (first && typeof first.message === "string" && first.message.trim()) return first.message.trim();
  }
  return "Browser Run could not open that page.";
}

async function markdownFromBrowser(
  browser: BrowserRun,
  target: { url: string } | { html: string },
  opts?: BrowserNavigateOptions,
): Promise<BrowserTextResult> {
  let response: Response;
  try {
    response = await browser.quickAction("markdown", browserActionOptions(target, opts));
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Browser Run could not open that page.";
    throw new Error(detail);
  }
  const body = await readBrowserRunBody(response);
  return textResult(body, "Browser Run returned no page.");
}

export function textResult(body: unknown, empty: string): BrowserTextResult {
  if (!isSuccess(body) || typeof body.result !== "string") throw new Error(empty);
  const clipped = clipBrowserText(body.result);
  if (!clipped.text.trim()) throw new Error(empty);
  const meta = browserPageFields(body.meta);
  return { text: clipped.text, ...meta, truncated: clipped.truncated };
}

export function browserPageFields(meta: unknown): { title: string; status: number; finalUrl?: string } {
  if (!meta || typeof meta !== "object") return { title: "", status: 0 };
  const record = meta as { title?: unknown; status?: unknown; finalUrl?: unknown };
  const title = typeof record.title === "string" ? record.title : "";
  const status = typeof record.status === "number" ? record.status : 0;
  const finalUrl = typeof record.finalUrl === "string" && record.finalUrl.trim() ? record.finalUrl : undefined;
  return finalUrl ? { title, status, finalUrl } : { title, status };
}

export function isWaitUntil(value: string): value is BrowserWaitUntil {
  return WAIT_UNTIL.has(value);
}
