CREATE TABLE sidebar_order (
  user_id TEXT NOT NULL,
  section TEXT NOT NULL,
  entries TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, section)
);
