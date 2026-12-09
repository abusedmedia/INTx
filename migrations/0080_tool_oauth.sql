CREATE TABLE tool_oauth_grants (
  tool_key TEXT NOT NULL,
  subject TEXT NOT NULL,
  provider TEXT NOT NULL,
  resource TEXT NOT NULL DEFAULT '',
  issuer TEXT NOT NULL DEFAULT '',
  token_endpoint TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL DEFAULT '',
  client_secret TEXT NOT NULL DEFAULT '',
  refresh_token TEXT NOT NULL DEFAULT '',
  access_token TEXT NOT NULL DEFAULT '',
  access_expires_at TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tool_key, subject)
);

CREATE TABLE tool_oauth_pending (
  state TEXT PRIMARY KEY,
  tool_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  provider TEXT NOT NULL,
  verifier TEXT NOT NULL DEFAULT '',
  resource TEXT NOT NULL DEFAULT '',
  issuer TEXT NOT NULL DEFAULT '',
  authorization_endpoint TEXT NOT NULL DEFAULT '',
  token_endpoint TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL DEFAULT '',
  client_secret TEXT NOT NULL DEFAULT '',
  redirect_uri TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT '',
  return_path TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL
);

CREATE INDEX idx_tool_oauth_pending_tool ON tool_oauth_pending (tool_key, subject);

INSERT INTO tool_oauth_grants (
  tool_key, subject, provider, resource, issuer, token_endpoint, client_id, client_secret,
  refresh_token, access_token, access_expires_at, scope, updated_at
)
SELECT
  tool_key, 'shared', 'mcp', resource, issuer, token_endpoint, client_id, client_secret,
  refresh_token, access_token, access_expires_at, scope, updated_at
FROM mcp_client_grants;

DROP TABLE mcp_client_grants;
DROP TABLE mcp_client_oauth;
