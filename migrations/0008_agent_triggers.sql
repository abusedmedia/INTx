CREATE TABLE agent_triggers (
  agent_id TEXT PRIMARY KEY,
  schedule_enabled INTEGER NOT NULL DEFAULT 0,
  schedule_cron TEXT NOT NULL DEFAULT '',
  schedule_input TEXT NOT NULL DEFAULT '',
  api_enabled INTEGER NOT NULL DEFAULT 0,
  api_token_hash TEXT NOT NULL DEFAULT '',
  api_token_prefix TEXT NOT NULL DEFAULT '',
  webhook_enabled INTEGER NOT NULL DEFAULT 0,
  webhook_url TEXT NOT NULL DEFAULT '',
  function_enabled INTEGER NOT NULL DEFAULT 0,
  function_name TEXT NOT NULL DEFAULT '',
  function_description TEXT NOT NULL DEFAULT '',
  function_parameters TEXT NOT NULL DEFAULT ''
);
