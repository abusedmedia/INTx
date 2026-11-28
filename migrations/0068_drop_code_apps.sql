-- Shipped apps under src/apps are removed. Drop their focus table and orphan rows
-- whose app_id is not a generated app in apps.
DROP TABLE IF EXISTS code_app_focus;

DELETE FROM group_apps WHERE app_id NOT IN (SELECT id FROM apps);
DELETE FROM app_tools WHERE app_id NOT IN (SELECT id FROM apps);
DELETE FROM app_agents WHERE app_id NOT IN (SELECT id FROM apps);
DELETE FROM app_agent_db_calls WHERE app_id NOT IN (SELECT id FROM apps);
DELETE FROM app_records WHERE app_id NOT IN (SELECT id FROM apps);
DELETE FROM app_accesses WHERE app_id NOT IN (SELECT id FROM apps);
