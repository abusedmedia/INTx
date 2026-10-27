ALTER TABLE runs ADD COLUMN output TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD COLUMN visited_json TEXT NOT NULL DEFAULT '[]';

CREATE INDEX runs_agent_status ON runs (agent_id, status);
