CREATE TABLE resources (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  kind TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE user_resources (
  user_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, resource_id)
);

INSERT INTO resources (id, key, name, description, kind, config_json, created_at)
VALUES (
  '00000000-0000-4000-8000-000000000001',
  'current_datetime',
  'Current DateTime',
  'Returns the current date and time in ISO 8601 (UTC). Use when the user asks for the time, date, or day.',
  'builtin',
  '{"code":"return { datetime: new Date().toISOString(), timezone: \"UTC\" };"}',
  '1970-01-01T00:00:00.000Z'
);
