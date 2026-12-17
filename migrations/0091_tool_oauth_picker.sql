CREATE TABLE tool_oauth_picker_items (
  tool_key TEXT NOT NULL,
  subject TEXT NOT NULL,
  file_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'file' CHECK (kind IN ('file', 'folder')),
  added_at TEXT NOT NULL,
  added_by_user_id TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tool_key, subject, file_id)
);
