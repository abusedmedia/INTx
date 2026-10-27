ALTER TABLE agents ADD COLUMN instructions TEXT NOT NULL DEFAULT '';

UPDATE agents
SET instructions = 'You are a helpful assistant. Answer clearly and concisely.'
WHERE instructions = '';
