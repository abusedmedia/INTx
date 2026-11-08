ALTER TABLE agent_triggers ADD COLUMN api_response_schema TEXT NOT NULL DEFAULT '';

UPDATE agent_triggers
SET api_response_schema = COALESCE(
  (
    SELECT a.response_schema
    FROM agents a
    WHERE a.id = agent_triggers.agent_id
      AND a.response_schema != ''
  ),
  ''
)
WHERE api_enabled = 1;

ALTER TABLE agents DROP COLUMN response_schema;
