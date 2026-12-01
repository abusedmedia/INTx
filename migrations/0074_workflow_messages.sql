CREATE TABLE workflow_messages (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_workflow_messages_workflow ON workflow_messages (workflow_id, created_at);
