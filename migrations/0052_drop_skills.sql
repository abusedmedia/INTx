DELETE FROM group_sections WHERE section = 'skills';

CREATE TABLE group_sections_new (
  group_id TEXT NOT NULL,
  section TEXT NOT NULL CHECK (section IN ('apps', 'agents', 'tools', 'tables', 'activities', 'settings')),
  created_at TEXT NOT NULL,
  editing INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (group_id, section)
);

INSERT INTO group_sections_new (group_id, section, created_at, editing)
SELECT group_id, section, created_at, editing
FROM group_sections;

DROP TABLE group_sections;

ALTER TABLE group_sections_new RENAME TO group_sections;

DROP TABLE IF EXISTS skill_shares;
DROP TABLE IF EXISTS skill_files;
DROP TABLE IF EXISTS skills;

ALTER TABLE runs DROP COLUMN skill_user_id;
