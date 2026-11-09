CREATE TABLE mcp_client_grants (
  tool_key TEXT PRIMARY KEY,
  resource TEXT NOT NULL,
  issuer TEXT NOT NULL,
  token_endpoint TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL DEFAULT '',
  refresh_token TEXT NOT NULL DEFAULT '',
  access_token TEXT NOT NULL DEFAULT '',
  access_expires_at TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE mcp_client_oauth (
  state TEXT PRIMARY KEY,
  tool_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  verifier TEXT NOT NULL,
  resource TEXT NOT NULL,
  issuer TEXT NOT NULL,
  authorization_endpoint TEXT NOT NULL,
  token_endpoint TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_secret TEXT NOT NULL DEFAULT '',
  redirect_uri TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL
);

CREATE INDEX idx_mcp_client_oauth_tool ON mcp_client_oauth (tool_key);
