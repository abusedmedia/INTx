import type { ToolPlugin } from "../types.ts";

export const INTERFACE_STORE_KEY = "intx_store";

const tool: ToolPlugin = {
  key: INTERFACE_STORE_KEY,
  private: true,
  name: "INTx Store",
  description:
    "Read or write the one JSON object kept for the app or agent that calls this tool. Use action read to load it. Use action write and value set to the whole object to replace it.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description: 'Use "read" to load the stored object, or "write" to replace it.',
      },
      value: {
        type: "object",
        description: "The whole JSON object to store. Required when action is write.",
      },
    },
    required: ["action"],
  },
  code: [
    'if (args.action === "read") return storedValueOrNull;',
    'if (args.action === "write") return replaceStoredObject(args.value);',
    'throw new Error(\'Use action "read" or "write".\');',
  ].join("\n"),
  run() {
    return JSON.stringify({ error: "The store needs the app or agent that called it." });
  },
};

export default tool;
