CREATE TABLE skills (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX skills_owner_name ON skills (owner_id, name);
CREATE INDEX skills_owner_updated ON skills (owner_id, updated_at);

CREATE TABLE skill_files (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('resource', 'knowledge')),
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (skill_id, kind, name)
);

CREATE INDEX skill_files_skill ON skill_files (skill_id, kind, name);

ALTER TABLE runs ADD COLUMN skill_user_id TEXT NOT NULL DEFAULT '';

CREATE TABLE group_sections_new (
  group_id TEXT NOT NULL,
  section TEXT NOT NULL CHECK (section IN ('interfaces', 'agents', 'skills', 'tools', 'settings', 'tables')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, section)
);

INSERT INTO group_sections_new (group_id, section, created_at)
SELECT group_id, section, created_at FROM group_sections;

DROP TABLE group_sections;

ALTER TABLE group_sections_new RENAME TO group_sections;
