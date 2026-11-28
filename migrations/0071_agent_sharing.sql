ALTER TABLE agents ADD COLUMN sharing TEXT NOT NULL DEFAULT 'shared';

CREATE TABLE agent_stores (
  agent_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, user_id)
);

CREATE INDEX agent_stores_user ON agent_stores(user_id);
