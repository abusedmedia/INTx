ALTER TABLE interfaces ADD COLUMN input_schema TEXT NOT NULL DEFAULT '';
ALTER TABLE interface_versions ADD COLUMN input_schema TEXT NOT NULL DEFAULT '';
