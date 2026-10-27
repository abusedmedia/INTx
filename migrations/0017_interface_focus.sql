ALTER TABLE interfaces ADD COLUMN tools_set INTEGER NOT NULL DEFAULT 0;
ALTER TABLE interfaces ADD COLUMN agents_set INTEGER NOT NULL DEFAULT 0;

CREATE TABLE interface_tools (
  interface_id TEXT NOT NULL,
  tool_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (interface_id, tool_key)
);

CREATE TABLE interface_agents (
  interface_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (interface_id, agent_id)
);
