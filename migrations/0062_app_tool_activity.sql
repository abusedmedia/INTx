CREATE TABLE app_accesses (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  user_id TEXT,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_app_accesses_app_created ON app_accesses (app_id, created_at DESC);

CREATE TABLE tool_runs (
  id TEXT PRIMARY KEY,
  tool_key TEXT NOT NULL,
  user_id TEXT,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_tool_runs_tool_created ON tool_runs (tool_key, created_at DESC);
