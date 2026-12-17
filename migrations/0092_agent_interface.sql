-- An app is one interface on an agent. agent_id is that agent.
ALTER TABLE apps ADD COLUMN agent_id TEXT;

-- Prefer the single data agent the app already uses, when the owner matches.
UPDATE apps
SET agent_id = (
  SELECT c.agent_id
  FROM app_agent_db_calls c
  JOIN agents ag ON ag.id = c.agent_id AND ag.owner_id = apps.owner_id
  WHERE c.app_id = apps.id
  GROUP BY c.app_id
  HAVING COUNT(DISTINCT c.agent_id) = 1
)
WHERE agent_id IS NULL;

-- One interface per agent. The oldest app id keeps a shared data agent.
UPDATE apps
SET agent_id = NULL
WHERE agent_id IS NOT NULL
  AND id NOT IN (
    SELECT MIN(id) FROM apps WHERE agent_id IS NOT NULL GROUP BY agent_id
  );

INSERT INTO agents (
  id, owner_id, name, instructions, provider, model, folder, starred, sharing, archived, created_at
)
SELECT
  id,
  owner_id,
  name,
  '',
  '',
  '',
  folder,
  starred,
  'shared',
  archived,
  created_at
FROM apps
WHERE agent_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM agents WHERE agents.id = apps.id);

UPDATE apps SET agent_id = id
WHERE agent_id IS NULL
  AND EXISTS (SELECT 1 FROM agents WHERE agents.id = apps.id AND agents.owner_id = apps.owner_id);

-- An app id that is already another owner's agent gets a different id.
INSERT INTO agents (
  id, owner_id, name, instructions, provider, model, folder, starred, sharing, archived, created_at
)
SELECT
  substr(id, 1, 14) || '5' || substr(id, 16),
  owner_id,
  name,
  '',
  '',
  '',
  folder,
  starred,
  'shared',
  archived,
  created_at
FROM apps
WHERE agent_id IS NULL;

UPDATE apps
SET agent_id = substr(id, 1, 14) || '5' || substr(id, 16)
WHERE agent_id IS NULL;

CREATE UNIQUE INDEX apps_agent_id ON apps(agent_id);

INSERT OR IGNORE INTO agent_tools (agent_id, tool_key, created_at)
SELECT a.agent_id, t.tool_key, t.created_at
FROM app_tools t
JOIN apps a ON a.id = t.app_id;

UPDATE agents
SET tools_set = 1
WHERE id IN (SELECT agent_id FROM apps WHERE tools_set = 1 AND agent_id IS NOT NULL);

INSERT OR IGNORE INTO agent_tool_presets (agent_id, tool_key, preset_name)
SELECT a.agent_id, p.tool_key, p.preset_name
FROM app_tool_presets p
JOIN apps a ON a.id = p.app_id;

INSERT OR IGNORE INTO agent_agents (agent_id, callee_id, created_at)
SELECT a.agent_id, g.agent_id, g.created_at
FROM app_agents g
JOIN apps a ON a.id = g.app_id
WHERE g.agent_id != a.agent_id;

INSERT OR IGNORE INTO agent_agent_db_calls (agent_id, callee_id, call_name)
SELECT a.agent_id, c.agent_id, c.call_name
FROM app_agent_db_calls c
JOIN apps a ON a.id = c.app_id
WHERE c.agent_id != a.agent_id;

INSERT OR IGNORE INTO agent_agent_file_calls (agent_id, callee_id, call_name)
SELECT a.agent_id, c.agent_id, c.call_name
FROM app_agent_file_calls c
JOIN apps a ON a.id = c.app_id
WHERE c.agent_id != a.agent_id;

UPDATE agents
SET agents_set = 1
WHERE id IN (SELECT agent_id FROM apps WHERE agents_set = 1 AND agent_id IS NOT NULL);

INSERT OR IGNORE INTO agent_workflows (agent_id, workflow_id, created_at)
SELECT a.agent_id, g.workflow_id, g.created_at
FROM app_workflows g
JOIN apps a ON a.id = g.app_id;

INSERT OR IGNORE INTO group_agents (group_id, agent_id, created_at)
SELECT ga.group_id, a.agent_id, ga.created_at
FROM group_apps ga
JOIN apps a ON a.id = ga.app_id;
