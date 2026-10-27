CREATE TABLE group_sections (
  group_id TEXT NOT NULL,
  section TEXT NOT NULL CHECK (section IN ('interfaces', 'agents', 'tools', 'settings')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, section)
);

INSERT INTO group_sections (group_id, section, created_at)
SELECT id, 'interfaces', created_at FROM groups;

INSERT INTO group_sections (group_id, section, created_at)
SELECT id, 'agents', created_at FROM groups;
