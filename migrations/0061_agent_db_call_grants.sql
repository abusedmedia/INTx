CREATE TABLE app_agent_db_calls (
  app_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  call_name TEXT NOT NULL,
  PRIMARY KEY (app_id, agent_id, call_name)
);

CREATE TABLE agent_agent_db_calls (
  agent_id TEXT NOT NULL,
  callee_id TEXT NOT NULL,
  call_name TEXT NOT NULL,
  PRIMARY KEY (agent_id, callee_id, call_name)
);

INSERT INTO app_agent_db_calls (app_id, agent_id, call_name)
SELECT a.app_id, a.agent_id, c.name
FROM app_agents a
JOIN agent_db_calls c ON c.agent_id = a.agent_id
WHERE c.enabled = 1;

INSERT INTO agent_agent_db_calls (agent_id, callee_id, call_name)
SELECT a.agent_id, a.callee_id, c.name
FROM agent_agents a
JOIN agent_db_calls c ON c.agent_id = a.callee_id
WHERE c.enabled = 1;
