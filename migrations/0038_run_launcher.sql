ALTER TABLE runs ADD COLUMN launcher_user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD COLUMN launcher_agent_id TEXT NOT NULL DEFAULT '';

UPDATE runs
SET launcher_user_id = skill_user_id
WHERE trigger = 'chat' AND launcher_user_id = '' AND skill_user_id != '';

CREATE INDEX runs_agent_created ON runs (agent_id, created_at);
