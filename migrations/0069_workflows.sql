CREATE TABLE workflows (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  input_schema TEXT NOT NULL DEFAULT '{}',
  steps TEXT NOT NULL DEFAULT '[]',
  output_map TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  folder TEXT NOT NULL DEFAULT '',
  starred INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE workflow_triggers (
  workflow_id TEXT PRIMARY KEY,
  schedule_enabled INTEGER NOT NULL DEFAULT 0,
  schedule_cron TEXT NOT NULL DEFAULT '',
  schedule_input TEXT NOT NULL DEFAULT '',
  schedule_ran_at TEXT NOT NULL DEFAULT '',
  api_enabled INTEGER NOT NULL DEFAULT 0,
  api_token_hash TEXT NOT NULL DEFAULT '',
  api_token_prefix TEXT NOT NULL DEFAULT '',
  webhook_enabled INTEGER NOT NULL DEFAULT 0,
  webhook_url TEXT NOT NULL DEFAULT '',
  mcp_enabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE workflow_jobs (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  user_id TEXT NOT NULL DEFAULT '',
  trigger TEXT NOT NULL,
  status TEXT NOT NULL,
  input TEXT NOT NULL DEFAULT '{}',
  output TEXT,
  error TEXT,
  steps_json TEXT NOT NULL DEFAULT '[]',
  output_map TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX idx_workflow_jobs_workflow ON workflow_jobs (workflow_id, created_at);

CREATE TABLE agent_workflows (
  agent_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, workflow_id)
);

CREATE TABLE app_workflows (
  app_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (app_id, workflow_id)
);
