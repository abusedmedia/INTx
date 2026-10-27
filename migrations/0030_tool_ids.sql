-- INTx Store is intx_store. INTx Agents is intx_agents.
-- A written tool that already used one of those ids moves aside so the plugin can take it.

UPDATE crafted_tool_messages SET tool_key = 'intx_store_2'
WHERE tool_key = 'intx_store'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_store_2');
UPDATE crafted_tool_versions SET tool_key = 'intx_store_2'
WHERE tool_key = 'intx_store'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_store_2');
DELETE FROM agent_tools
WHERE tool_key = 'intx_store'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_store_2')
  AND EXISTS (
    SELECT 1 FROM agent_tools AS kept
    WHERE kept.agent_id = agent_tools.agent_id AND kept.tool_key = 'intx_store_2'
  );
UPDATE agent_tools SET tool_key = 'intx_store_2'
WHERE tool_key = 'intx_store'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_store_2');
DELETE FROM interface_tools
WHERE tool_key = 'intx_store'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_store_2')
  AND EXISTS (
    SELECT 1 FROM interface_tools AS kept
    WHERE kept.interface_id = interface_tools.interface_id AND kept.tool_key = 'intx_store_2'
  );
UPDATE interface_tools SET tool_key = 'intx_store_2'
WHERE tool_key = 'intx_store'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_store_2');
DELETE FROM group_tools
WHERE tool_key = 'intx_store'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_store_2')
  AND EXISTS (
    SELECT 1 FROM group_tools AS kept
    WHERE kept.group_id = group_tools.group_id AND kept.tool_key = 'intx_store_2'
  );
UPDATE group_tools SET tool_key = 'intx_store_2'
WHERE tool_key = 'intx_store'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_store_2');
UPDATE crafted_tools SET key = 'intx_store_2'
WHERE key = 'intx_store'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools AS taken WHERE taken.key = 'intx_store_2');

UPDATE crafted_tool_messages SET tool_key = 'intx_agents_2'
WHERE tool_key = 'intx_agents'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_agents_2');
UPDATE crafted_tool_versions SET tool_key = 'intx_agents_2'
WHERE tool_key = 'intx_agents'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_agents_2');
DELETE FROM agent_tools
WHERE tool_key = 'intx_agents'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_agents_2')
  AND EXISTS (
    SELECT 1 FROM agent_tools AS kept
    WHERE kept.agent_id = agent_tools.agent_id AND kept.tool_key = 'intx_agents_2'
  );
UPDATE agent_tools SET tool_key = 'intx_agents_2'
WHERE tool_key = 'intx_agents'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_agents_2');
DELETE FROM interface_tools
WHERE tool_key = 'intx_agents'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_agents_2')
  AND EXISTS (
    SELECT 1 FROM interface_tools AS kept
    WHERE kept.interface_id = interface_tools.interface_id AND kept.tool_key = 'intx_agents_2'
  );
UPDATE interface_tools SET tool_key = 'intx_agents_2'
WHERE tool_key = 'intx_agents'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_agents_2');
DELETE FROM group_tools
WHERE tool_key = 'intx_agents'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_agents_2')
  AND EXISTS (
    SELECT 1 FROM group_tools AS kept
    WHERE kept.group_id = group_tools.group_id AND kept.tool_key = 'intx_agents_2'
  );
UPDATE group_tools SET tool_key = 'intx_agents_2'
WHERE tool_key = 'intx_agents'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools WHERE key = 'intx_agents_2');
UPDATE crafted_tools SET key = 'intx_agents_2'
WHERE key = 'intx_agents'
  AND NOT EXISTS (SELECT 1 FROM crafted_tools AS taken WHERE taken.key = 'intx_agents_2');

DELETE FROM tool_settings WHERE key = 'interface_store'
  AND EXISTS (SELECT 1 FROM tool_settings AS kept WHERE kept.key = 'intx_store');
UPDATE tool_settings SET key = 'intx_store' WHERE key = 'interface_store';
DELETE FROM tool_settings WHERE key = 'agents'
  AND EXISTS (SELECT 1 FROM tool_settings AS kept WHERE kept.key = 'intx_agents');
UPDATE tool_settings SET key = 'intx_agents' WHERE key = 'agents';

DELETE FROM agent_tools
WHERE tool_key = 'interface_store'
  AND EXISTS (
    SELECT 1 FROM agent_tools AS kept
    WHERE kept.agent_id = agent_tools.agent_id AND kept.tool_key = 'intx_store'
  );
UPDATE agent_tools SET tool_key = 'intx_store' WHERE tool_key = 'interface_store';
DELETE FROM agent_tools
WHERE tool_key = 'agents'
  AND EXISTS (
    SELECT 1 FROM agent_tools AS kept
    WHERE kept.agent_id = agent_tools.agent_id AND kept.tool_key = 'intx_agents'
  );
UPDATE agent_tools SET tool_key = 'intx_agents' WHERE tool_key = 'agents';

DELETE FROM interface_tools
WHERE tool_key = 'interface_store'
  AND EXISTS (
    SELECT 1 FROM interface_tools AS kept
    WHERE kept.interface_id = interface_tools.interface_id AND kept.tool_key = 'intx_store'
  );
UPDATE interface_tools SET tool_key = 'intx_store' WHERE tool_key = 'interface_store';
DELETE FROM interface_tools
WHERE tool_key = 'agents'
  AND EXISTS (
    SELECT 1 FROM interface_tools AS kept
    WHERE kept.interface_id = interface_tools.interface_id AND kept.tool_key = 'intx_agents'
  );
UPDATE interface_tools SET tool_key = 'intx_agents' WHERE tool_key = 'agents';

DELETE FROM group_tools
WHERE tool_key = 'interface_store'
  AND EXISTS (
    SELECT 1 FROM group_tools AS kept
    WHERE kept.group_id = group_tools.group_id AND kept.tool_key = 'intx_store'
  );
UPDATE group_tools SET tool_key = 'intx_store' WHERE tool_key = 'interface_store';
DELETE FROM group_tools
WHERE tool_key = 'agents'
  AND EXISTS (
    SELECT 1 FROM group_tools AS kept
    WHERE kept.group_id = group_tools.group_id AND kept.tool_key = 'intx_agents'
  );
UPDATE group_tools SET tool_key = 'intx_agents' WHERE tool_key = 'agents';

UPDATE interfaces
SET source = REPLACE(REPLACE(REPLACE(source, 'interface_store', 'intx_store'), 'callTool("agents"', 'callTool("intx_agents"'), 'callTool(''agents''', 'callTool(''intx_agents'''),
    compiled = REPLACE(REPLACE(REPLACE(compiled, 'interface_store', 'intx_store'), 'callTool("agents"', 'callTool("intx_agents"'), 'callTool(''agents''', 'callTool(''intx_agents''');
UPDATE interface_versions
SET source = REPLACE(REPLACE(REPLACE(source, 'interface_store', 'intx_store'), 'callTool("agents"', 'callTool("intx_agents"'), 'callTool(''agents''', 'callTool(''intx_agents''');
UPDATE interface_messages
SET content = REPLACE(REPLACE(REPLACE(content, 'interface_store', 'intx_store'), 'callTool("agents"', 'callTool("intx_agents"'), 'callTool(''agents''', 'callTool(''intx_agents''');
UPDATE chat_messages
SET steps_json = REPLACE(REPLACE(steps_json, '"name":"interface_store"', '"name":"intx_store"'), '"name":"agents"', '"name":"intx_agents"')
WHERE instr(steps_json, '"name":"interface_store"') > 0 OR instr(steps_json, '"name":"agents"') > 0;
