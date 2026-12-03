-- Drop the JSON app-state store (INTx Store / Settings Tables). Apps use agent databases instead.
DROP TABLE IF EXISTS app_records;
DROP TABLE IF EXISTS agent_records;
