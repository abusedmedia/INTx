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
    {
      type: "secret",
      key: "oauth_client_id",
      label: "OAuth client ID",
      description:
        "Name of a Worker secret that starts with MCP_. It holds the OAuth 2.0 client ID when the server does not register clients automatically. Register this deployment's /oauth/mcp/callback redirect URI in the server's developer console. Leave it empty when Connect registers itself.",
      prefix: MCP_SECRET_PREFIX,
      optional: true,
    },
    {
      type: "secret",
      key: "oauth_client_secret",
      label: "OAuth client secret",
      description:
        "Optional Worker secret that starts with MCP_. It holds the client secret for a confidential OAuth app. Public PKCE clients can leave it empty.",
      prefix: MCP_SECRET_PREFIX,
      optional: true,
    },
    {
      type: "choice",
      key: "account",
      label: "Account",
      description:
        "Shared uses one sign-in for everyone. Someone who can edit Tools connects it. Personal lets each person connect their own account from an app or an agent that uses this server.",
      choices: ["shared", "personal"],
    },
  ],
  acceptSettings: acceptMcpSettings,
  code: "",
  run() {
    return JSON.stringify({ error: "Choose a tool from this server." });
  },
};

export default tool;
