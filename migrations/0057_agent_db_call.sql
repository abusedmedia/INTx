CREATE TABLE agent_db_calls (
  agent_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  input_schema TEXT NOT NULL DEFAULT '',
  output_schema TEXT NOT NULL DEFAULT '',
  statement TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL DEFAULT '[]'
);
