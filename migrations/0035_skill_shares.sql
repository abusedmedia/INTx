CREATE TABLE skill_shares (
  skill_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (skill_id, group_id)
);

CREATE INDEX skill_shares_group ON skill_shares (group_id);
