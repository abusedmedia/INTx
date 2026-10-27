CREATE TABLE tool_settings (
  key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE agent_tools (
  agent_id TEXT NOT NULL,
  tool_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, tool_key)
);

ALTER TABLE agents ADD COLUMN tools_set INTEGER NOT NULL DEFAULT 0;

DROP TABLE IF EXISTS user_resources;
DROP TABLE IF EXISTS resources;
