import type { ToolPlugin, ToolSettingValue, ToolSettingsMode } from "../types.ts";
import { BROWSER_OPERATIONS, browserOperation, normalizeGotoOptionsSetting, runBrowser } from "./api.ts";
import { BROWSER_PLUGIN_KEY } from "./binding.ts";

const tool: ToolPlugin = {
  key: BROWSER_PLUGIN_KEY,
  name: "Browser",
  description:
    "Opens a rendered page when the person asks to read a site, extract its text, or scrape elements. Pass url. operation is content (HTML), markdown, or scrape (CSS selectors in elements). It defaults to this tool's operation. Returns the page title and the result.",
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
          "content returns HTML after scripts run. markdown returns that page as Markdown. scrape returns text, html, and attributes for each selector in elements. Omit to use this tool's operation.",
      },
      elements: {
        type: "array",
        description: "For scrape: a list of { selector } objects. Required when operation is scrape.",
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
      description: "Used when a call omits operation. content returns HTML. markdown returns Markdown. scrape needs selectors on the call.",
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
  if (values.operation !== operation) return { error: "Choose content, markdown, or scrape." };
  const stored = normalizeGotoOptionsSetting(typeof values.gotoOptions === "string" ? values.gotoOptions : "");
  if ("error" in stored) return stored;
  return { values: { operation, gotoOptions: stored.stored } };
}

export default tool;
