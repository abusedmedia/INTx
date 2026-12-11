CREATE TABLE group_settings_pages (
  group_id TEXT NOT NULL,
  page TEXT NOT NULL CHECK (page IN ('users', 'groups', 'agents', 'model', 'cost')),
  created_at TEXT NOT NULL,
  editing INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, page)
);

INSERT INTO group_settings_pages (group_id, page, created_at, editing)
SELECT group_id, 'users', created_at, editing FROM group_sections WHERE section = 'settings';

INSERT INTO group_settings_pages (group_id, page, created_at, editing)
SELECT group_id, 'groups', created_at, editing FROM group_sections WHERE section = 'settings';

INSERT INTO group_settings_pages (group_id, page, created_at, editing)
SELECT group_id, 'agents', created_at, editing FROM group_sections WHERE section = 'settings';

INSERT INTO group_settings_pages (group_id, page, created_at, editing)
SELECT group_id, 'model', created_at, editing FROM group_sections WHERE section = 'settings';

INSERT INTO group_settings_pages (group_id, page, created_at, editing)
SELECT group_id, 'cost', created_at, editing FROM group_sections WHERE section = 'settings';

DELETE FROM group_sections WHERE section = 'settings';

CREATE TABLE group_sections_new (
  group_id TEXT NOT NULL,
  section TEXT NOT NULL CHECK (section IN ('apps', 'agents', 'workflows', 'tools', 'models', 'activities')),
  created_at TEXT NOT NULL,
  editing INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (group_id, section)
);

INSERT INTO group_sections_new (group_id, section, created_at, editing)
SELECT group_id, section, created_at, editing
FROM group_sections;

DROP TABLE group_sections;

ALTER TABLE group_sections_new RENAME TO group_sections;