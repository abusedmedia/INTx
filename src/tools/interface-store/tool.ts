import type { ToolPlugin } from "../types.ts";

export const INTERFACE_STORE_KEY = "intx_store";

const tool: ToolPlugin = {
  key: INTERFACE_STORE_KEY,
  private: true,
  name: "INTx Store",
  description:
    'Read or write one JSON object for the app that calls it. Scope "user" is the signed-in person and scope "app" is everyone who can open the app. Read loads it and write replaces it.',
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
          'Use "user" to store the object for the signed-in person, or "app" for everyone who can open the app. Omit it for "app".',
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
    return JSON.stringify({ error: "The store needs the app that called it." });
  },
};

export default tool;
