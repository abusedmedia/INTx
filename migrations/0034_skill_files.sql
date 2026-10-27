CREATE TABLE skill_files_new (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (skill_id, name)
);

INSERT INTO skill_files_new (id, skill_id, name, content, created_at)
SELECT
  id,
  skill_id,
  CASE
    WHEN kind = 'resource' AND EXISTS (
      SELECT 1 FROM skill_files other
      WHERE other.skill_id = skill_files.skill_id
        AND other.name = skill_files.name
        AND other.kind = 'knowledge'
        AND other.id <> skill_files.id
    ) THEN name || ' (2)'
    ELSE name
  END,
  content,
  created_at
FROM skill_files;

DROP TABLE skill_files;

ALTER TABLE skill_files_new RENAME TO skill_files;

CREATE INDEX skill_files_skill ON skill_files (skill_id, name);
