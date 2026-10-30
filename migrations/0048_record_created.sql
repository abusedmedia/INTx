ALTER TABLE interface_records ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
UPDATE interface_records SET created_at = updated_at WHERE created_at = '';

ALTER TABLE agent_records ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
UPDATE agent_records SET created_at = updated_at WHERE created_at = '';
