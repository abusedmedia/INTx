DELETE FROM group_sections WHERE section = 'tables';

CREATE TABLE group_sections_new (
  group_id TEXT NOT NULL,
  section TEXT NOT NULL CHECK (section IN ('apps', 'agents', 'tools', 'activities', 'settings')),
  created_at TEXT NOT NULL,
  editing INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (group_id, section)
);

INSERT INTO group_sections_new (group_id, section, created_at, editing)
SELECT group_id, section, created_at, editing
FROM group_sections;

DROP TABLE group_sections;

ALTER TABLE group_sections_new RENAME TO group_sections;
