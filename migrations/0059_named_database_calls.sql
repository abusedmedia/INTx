CREATE TABLE agent_db_calls_next (
  agent_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 0,
  input_schema TEXT NOT NULL DEFAULT '',
  output_schema TEXT NOT NULL DEFAULT '',
  statement TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (agent_id, name)
);

INSERT INTO agent_db_calls_next (agent_id, name, enabled, input_schema, output_schema, statement, params)
SELECT agent_id, '', enabled, input_schema, output_schema, statement, params
FROM agent_db_calls;

DROP TABLE agent_db_calls;

ALTER TABLE agent_db_calls_next RENAME TO agent_db_calls;

CREATE TABLE app_database_agents (
  message_id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  agent_id TEXT NOT NULL
);
