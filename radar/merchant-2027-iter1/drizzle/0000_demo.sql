CREATE TABLE demo_scenarios (id TEXT PRIMARY KEY, state_json TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE demo_actions (scenario TEXT NOT NULL, action_id TEXT NOT NULL, result_version INTEGER NOT NULL, PRIMARY KEY(scenario,action_id));
