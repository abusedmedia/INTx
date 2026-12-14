CREATE TABLE agent_file_calls (
  agent_id TEXT NOT NULL,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  operation TEXT NOT NULL,
  input_schema TEXT NOT NULL DEFAULT '',
  output_schema TEXT NOT NULL DEFAULT '',
  literals TEXT NOT NULL DEFAULT '{}',
  params TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (agent_id, name)
);

CREATE TABLE app_agent_file_calls (
  app_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  call_name TEXT NOT NULL,
  PRIMARY KEY (app_id, agent_id, call_name)
);

CREATE TABLE agent_agent_file_calls (
  agent_id TEXT NOT NULL,
  callee_id TEXT NOT NULL,
  call_name TEXT NOT NULL,
  PRIMARY KEY (agent_id, callee_id, call_name)
);
