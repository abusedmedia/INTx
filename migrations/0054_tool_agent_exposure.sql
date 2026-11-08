CREATE TABLE agent_agents (
  agent_id TEXT NOT NULL,
  callee_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, callee_id)
);

ALTER TABLE agents ADD COLUMN agents_set INTEGER NOT NULL DEFAULT 0;

DELETE FROM agent_tools WHERE tool_key IN ('intx_agents', 'intx_store');
DELETE FROM app_tools WHERE tool_key IN ('intx_agents', 'intx_store');
DELETE FROM group_tools WHERE tool_key IN ('intx_agents', 'intx_store');

UPDATE tool_triggers SET function_enabled = 0;
UPDATE agent_triggers
SET function_enabled = 0,
    function_name = '',
    function_description = '',
    function_parameters = '';
