CREATE TABLE tool_presets (
  tool_key TEXT NOT NULL,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  input_schema TEXT NOT NULL DEFAULT '{}',
  fixed_payload TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (tool_key, name)
);

CREATE TABLE agent_tool_presets (
  agent_id TEXT NOT NULL,
  tool_key TEXT NOT NULL,
  preset_name TEXT NOT NULL,
  PRIMARY KEY (agent_id, tool_key, preset_name)
);

CREATE TABLE app_tool_presets (
  app_id TEXT NOT NULL,
  tool_key TEXT NOT NULL,
  preset_name TEXT NOT NULL,
  PRIMARY KEY (app_id, tool_key, preset_name)
);
