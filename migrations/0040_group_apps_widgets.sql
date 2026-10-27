CREATE TABLE group_apps (
  group_id TEXT NOT NULL,
  app_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, app_id)
);

CREATE INDEX group_apps_app ON group_apps(app_id);

CREATE TABLE group_widgets (
  group_id TEXT NOT NULL,
  widget_type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, widget_type)
);

-- The App widget already works. Existing groups keep it. A new group does not, until it is checked.
INSERT INTO group_widgets (group_id, widget_type, created_at)
SELECT id, 'app', '1970-01-01T00:00:00.000Z' FROM groups;
