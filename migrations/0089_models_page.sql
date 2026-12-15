-- Settings → Model moves onto the Models section.
-- A group that could open that page can open Models.
-- Editing is copied only when the page grant had editing.

INSERT INTO group_sections (group_id, section, created_at, editing)
SELECT page.group_id, 'models', page.created_at, 0
FROM group_settings_pages AS page
WHERE page.page = 'model'
  AND NOT EXISTS (
    SELECT 1 FROM group_sections AS section
    WHERE section.group_id = page.group_id AND section.section = 'models'
  );

UPDATE group_sections
SET editing = 1
WHERE section = 'models'
  AND group_id IN (
    SELECT group_id FROM group_settings_pages WHERE page = 'model' AND editing = 1
  );

CREATE TABLE group_settings_pages_new (
  group_id TEXT NOT NULL,
  page TEXT NOT NULL CHECK (page IN ('users', 'groups', 'agents', 'cost')),
  created_at TEXT NOT NULL,
  editing INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, page)
);

INSERT INTO group_settings_pages_new (group_id, page, created_at, editing)
SELECT group_id, page, created_at, editing
FROM group_settings_pages
WHERE page <> 'model';

DROP TABLE group_settings_pages;

ALTER TABLE group_settings_pages_new RENAME TO group_settings_pages;
