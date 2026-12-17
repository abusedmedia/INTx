-- Providers added in Models. Built-in providers stay in code.
-- secret_name is a Worker secret. The value is not stored.

CREATE TABLE llm_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  secret_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
