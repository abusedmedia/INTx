CREATE TABLE mcp_oauth_requests (
  id TEXT PRIMARY KEY,
  query TEXT NOT NULL,
  csrf TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
