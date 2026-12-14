import type { ToolPlugin, ToolSettingValue, ToolSettingsMode } from "../types.ts";
import { BROWSER_OPERATIONS, browserOperation, normalizeGotoOptionsSetting, runBrowser } from "./api.ts";
import { BROWSER_PLUGIN_KEY } from "./binding.ts";

const tool: ToolPlugin = {
  key: BROWSER_PLUGIN_KEY,
  name: "Browser",
  description:
    "Opens a rendered page when the person asks to read, scrape, or capture a site. Pass url and operation: markdown, content, scrape, links, screenshot, pdf, snapshot, json, or accessibilityTree. Defaults to this tool's operation. Returns the page title and the result.",
  parameters: {
    type: "object",
    properties: {
      url: {
        type: "string",
        description: "https URL to open. http is only allowed for localhost.",
      },
      operation: {
        type: "string",
        enum: BROWSER_OPERATIONS,
        description:
          "markdown or content returns the page. scrape needs elements. links lists URLs. screenshot and pdf return base64. snapshot needs formats. json needs a prompt. accessibilityTree returns the page tree. Omit to use this tool's operation.",
      },
      elements: {
        type: "array",
        description: "For scrape: a list of { selector } objects. Required when operation is scrape.",
      },
      prompt: {
        type: "string",
        description: "For json: what to extract from the page. Required unless responseFormat is set.",
      },
      responseFormat: {
        type: "object",
        description: "For json: a JSON schema for the extracted object. Optional when prompt is set.",
      },
      formats: {
        type: "array",
        description: "For snapshot: at least two of content, screenshot, markdown, and accessibilityTree.",
      },
      selector: {
        type: "string",
        description: "For screenshot, the element to capture. For accessibilityTree, the subtree root.",
      },
      imageType: {
        type: "string",
        enum: ["jpeg", "png", "webp"],
        description: "For screenshot. Defaults to jpeg.",
      },
      fullPage: {
        type: "boolean",
        description: "For screenshot: true captures the whole page.",
      },
      pageFormat: {
        type: "string",
        description: "For pdf: letter, legal, tabloid, ledger, or a0 through a6.",
      },
      landscape: {
        type: "boolean",
        description: "For pdf: true uses landscape.",
      },
      visibleLinksOnly: {
        type: "boolean",
        description: "For links: true keeps only links that are visible.",
      },
      excludeExternalLinks: {
        type: "boolean",
        description: "For links: true drops links to other sites.",
      },
      interestingOnly: {
        type: "boolean",
        description: "For accessibilityTree: false keeps nodes that have no semantic role.",
      },
      gotoOptions: {
        type: "object",
        description:
          "Optional page load options. waitUntil networkidle0 or networkidle2 waits for a script-heavy page. timeout is milliseconds, at most 60000.",
      },
      rejectResourceTypes: {
        type: "array",
        description: "Resource types to skip, such as image or stylesheet.",
      },
      rejectRequestPattern: {
        type: "array",
        description: "Request URL patterns to skip, as regular expressions.",
      },
    },
    required: ["url"],
  },
  settings: [
    {
      type: "choice",
      key: "operation",
      label: "Operation",
      description:
        "Used when a call omits operation. markdown, content, scrape, links, screenshot, pdf, snapshot, json, or accessibilityTree.",
      choices: BROWSER_OPERATIONS,
    },
    {
      type: "text",
      key: "gotoOptions",
      label: "Page load",
      description:
        'Optional JSON, such as {"waitUntil":"networkidle0"}. Fields are timeout (milliseconds, at most 60000) and waitUntil (load, domcontentloaded, networkidle0, or networkidle2). A call can override it.',
      maxLength: 2000,
      optional: true,
    },
  ],
  acceptSettings(values, mode) {
    return acceptBrowserSettings(values, mode);
  },
  code: `const page = await browser.quickAction(operation, { url });
return page;`,
  run(args, env, values) {
    return runBrowser(env, args, values);
  },
};

function acceptBrowserSettings(
  values: Record<string, ToolSettingValue>,
  _mode: ToolSettingsMode,
): { values: Record<string, ToolSettingValue> } | { error: string } {
  const operation = browserOperation(values);
  if (values.operation !== operation) return { error: "Choose an operation." };
  const stored = normalizeGotoOptionsSetting(typeof values.gotoOptions === "string" ? values.gotoOptions : "");
  if ("error" in stored) return stored;
  return { values: { operation, gotoOptions: stored.stored } };
}

export default tool;
