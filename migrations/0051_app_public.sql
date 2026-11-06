ALTER TABLE apps ADD COLUMN public_id TEXT;
CREATE UNIQUE INDEX apps_public_id ON apps (public_id);
