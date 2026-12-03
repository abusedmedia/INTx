DROP TABLE IF EXISTS invitations;

DELETE FROM settings WHERE key = 'guest_access';

ALTER TABLE users ADD COLUMN signed_in INTEGER NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX IF NOT EXISTS users_email_nocase ON users(email COLLATE NOCASE);
