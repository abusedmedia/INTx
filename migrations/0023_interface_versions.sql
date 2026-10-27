CREATE TABLE interface_versions (
  id TEXT PRIMARY KEY,
  interface_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  source TEXT NOT NULL,
  user_message_id TEXT,
  assistant_message_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (interface_id, seq)
);

CREATE INDEX interface_versions_interface_seq ON interface_versions (interface_id, seq);

ALTER TABLE interfaces ADD COLUMN head_version_id TEXT;
