import type { ToolPlugin } from "../types.ts";

export const INTERFACE_STORE_KEY = "intx_store";

const tool: ToolPlugin = {
  key: INTERFACE_STORE_KEY,
  private: true,
  name: "INTx Store",
  description:
    'Read or write one JSON object for the app or agent that calls it. For an app, scope "user" is the signed-in person and scope "app" is everyone who can open the app. An agent has one row. Read loads it and write replaces it.',
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description: 'Use "read" to load the stored object, or "write" to replace it.',
      },
      scope: {
        type: "string",
        description:
          'For an app, "user" stores the object for the signed-in person and "app" stores one object for everyone who can open the app. Omit it for "app". An agent ignores this.',
      },
      value: {
        type: "object",
        description: "The whole JSON object to store. Required when action is write.",
      },
    },
    required: ["action"],
  },
  code: [
    'const scope = args.scope === "user" ? "user" : "app";',
    'if (args.action === "read") return readStore(scope);',
    'if (args.action === "write") return writeStore(scope, args.value);',
    'throw new Error(\'Use action "read" or "write".\');',
  ].join("\n"),
  run() {
    return JSON.stringify({ error: "The store needs the app or agent that called it." });
  },
};

export default tool;
