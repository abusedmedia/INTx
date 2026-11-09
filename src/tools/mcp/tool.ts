import type { ToolPlugin } from "../types.ts";
import { acceptMcpSettings } from "./settings.ts";
import { MCP_PLUGIN_KEY, MCP_SECRET_PREFIX, MCP_SERVER_DESCRIPTION } from "./key.ts";

const tool: ToolPlugin = {
  key: MCP_PLUGIN_KEY,
  name: "MCP server",
  description: MCP_SERVER_DESCRIPTION,
  parameters: { type: "object", properties: {}, required: [] },
  settings: [
    {
      type: "url",
      key: "url",
      label: "URL",
      description: "https URL of the MCP server, or http for localhost. The host stays fixed.",
      optional: true,
    },
    {
      type: "secret",
      key: "token",
      label: "Token",
      description:
        "Name of a Worker secret that holds the bearer token. It starts with MCP_. Leave it empty when the server asks for no token, or when Connect signs in with OAuth. The value stays on the Worker.",
      prefix: MCP_SECRET_PREFIX,
      optional: true,
    },
  ],
  acceptSettings: acceptMcpSettings,
  code: "",
  run() {
    return JSON.stringify({ error: "Choose a tool from this server." });
  },
};

export default tool;
