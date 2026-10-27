ALTER TABLE crafted_tools ADD COLUMN head_version_id TEXT;

CREATE TABLE crafted_tool_messages (
  id TEXT PRIMARY KEY,
  tool_key TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX crafted_tool_messages_key_created ON crafted_tool_messages (tool_key, created_at);

CREATE TABLE crafted_tool_versions (
  id TEXT PRIMARY KEY,
  tool_key TEXT NOT NULL,
  seq INTEGER NOT NULL,
  source TEXT NOT NULL,
  user_message_id TEXT,
  assistant_message_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tool_key, seq)
);

CREATE INDEX crafted_tool_versions_key_seq ON crafted_tool_versions (tool_key, seq);
