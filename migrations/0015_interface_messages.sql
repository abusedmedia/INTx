CREATE TABLE interface_messages (
  id TEXT PRIMARY KEY,
  interface_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX interface_messages_interface_created ON interface_messages (interface_id, created_at);
