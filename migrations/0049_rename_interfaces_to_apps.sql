ALTER TABLE interfaces RENAME TO apps;
ALTER TABLE interface_messages RENAME TO app_messages;
ALTER TABLE interface_versions RENAME TO app_versions;
ALTER TABLE interface_tools RENAME TO app_tools;
ALTER TABLE interface_agents RENAME TO app_agents;
ALTER TABLE interface_records RENAME TO app_records;

ALTER TABLE app_messages RENAME COLUMN interface_id TO app_id;
ALTER TABLE app_versions RENAME COLUMN interface_id TO app_id;
ALTER TABLE app_tools RENAME COLUMN interface_id TO app_id;
ALTER TABLE app_agents RENAME COLUMN interface_id TO app_id;
ALTER TABLE app_records RENAME COLUMN interface_id TO app_id;

DROP INDEX IF EXISTS interfaces_owner;
CREATE INDEX apps_owner ON apps (owner_id);

DROP INDEX IF EXISTS interface_messages_interface_created;
CREATE INDEX app_messages_app_created ON app_messages (app_id, created_at);

DROP INDEX IF EXISTS interface_versions_interface_seq;
CREATE INDEX app_versions_app_seq ON app_versions (app_id, seq);

CREATE TABLE group_sections_new (
  group_id TEXT NOT NULL,
  section TEXT NOT NULL CHECK (section IN ('apps', 'agents', 'skills', 'tools', 'tables', 'activities', 'settings')),
  created_at TEXT NOT NULL,
  editing INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (group_id, section)
);

INSERT INTO group_sections_new (group_id, section, created_at, editing)
SELECT group_id,
       CASE WHEN section = 'interfaces' THEN 'apps' ELSE section END,
       created_at,
       editing
FROM group_sections;

DROP TABLE group_sections;

ALTER TABLE group_sections_new RENAME TO group_sections;

UPDATE settings SET key = 'app_model' WHERE key = 'interface_model';
UPDATE runs SET trigger = 'app' WHERE trigger = 'interface';
