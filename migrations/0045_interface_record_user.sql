CREATE TABLE interface_records_user (
  interface_id TEXT NOT NULL,
  user_id TEXT NOT NULL DEFAULT '',
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (interface_id, user_id)
);

INSERT INTO interface_records_user (interface_id, user_id, value, updated_at)
SELECT interface_id, '', value, updated_at FROM interface_records;

DROP TABLE interface_records;

ALTER TABLE interface_records_user RENAME TO interface_records;
