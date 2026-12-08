-- Token ledger, group category caps, and organization caps on models and tools.

CREATE TABLE cost_events (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  resource_kind TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL,
  completion_tokens INTEGER NOT NULL,
  total_tokens INTEGER NOT NULL,
  measured_prompt_tokens INTEGER,
  measured_completion_tokens INTEGER,
  consumer_kind TEXT NOT NULL,
  consumer_id TEXT NOT NULL DEFAULT '',
  person_id TEXT NOT NULL DEFAULT '',
  trigger TEXT NOT NULL DEFAULT '',
  parent_run_id TEXT,
  parent_job_id TEXT,
  parent_tool_run_id TEXT,
  idempotency_key TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_cost_events_created ON cost_events (created_at);
CREATE INDEX idx_cost_events_resource ON cost_events (resource_kind, resource_id, created_at);
CREATE INDEX idx_cost_events_consumer ON cost_events (consumer_kind, consumer_id, created_at);
CREATE INDEX idx_cost_events_person ON cost_events (person_id, consumer_kind, created_at);

CREATE TABLE group_cost_limits (
  group_id TEXT NOT NULL,
  category TEXT NOT NULL,
  period TEXT NOT NULL DEFAULT 'month',
  limit_usd REAL NOT NULL,
  PRIMARY KEY (group_id, category, period)
);

CREATE TABLE cost_budgets (
  id TEXT PRIMARY KEY,
  scope_kind TEXT NOT NULL,
  scope_id TEXT NOT NULL DEFAULT '',
  period TEXT NOT NULL DEFAULT 'month',
  limit_usd REAL NOT NULL,
  enforce TEXT NOT NULL,
  warn_pct INTEGER,
  UNIQUE (scope_kind, scope_id, period)
);

CREATE TABLE cost_budget_alerts (
  budget_id TEXT NOT NULL,
  period_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  fired_at TEXT NOT NULL,
  PRIMARY KEY (budget_id, period_key, kind)
);

ALTER TABLE tool_instances ADD COLUMN input_per_million_usd REAL;
ALTER TABLE tool_instances ADD COLUMN output_per_million_usd REAL;
ALTER TABLE tool_instances ADD COLUMN tokens_per_call INTEGER NOT NULL DEFAULT 0;

ALTER TABLE crafted_tools ADD COLUMN input_per_million_usd REAL;
ALTER TABLE crafted_tools ADD COLUMN output_per_million_usd REAL;
ALTER TABLE crafted_tools ADD COLUMN tokens_per_call INTEGER NOT NULL DEFAULT 0;

ALTER TABLE runs ADD COLUMN model_cost_usd REAL;
ALTER TABLE runs ADD COLUMN tool_cost_usd REAL;
ALTER TABLE runs ADD COLUMN total_cost_usd REAL;

ALTER TABLE tool_runs ADD COLUMN cost_usd REAL;
ALTER TABLE tool_runs ADD COLUMN prompt_tokens INTEGER;
ALTER TABLE tool_runs ADD COLUMN completion_tokens INTEGER;

ALTER TABLE workflow_jobs ADD COLUMN cost_usd REAL;
