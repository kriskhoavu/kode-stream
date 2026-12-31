package storage

import (
	"context"
	"database/sql"
	"fmt"

	_ "modernc.org/sqlite"
)

type Migration struct {
	Version int
	Name    string
	SQL     string
}

func ensureMigrations(ctx context.Context, db *sql.DB, migrations []Migration) (int, error) {
	if _, err := db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
version INTEGER PRIMARY KEY,
name TEXT NOT NULL,
applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
)`); err != nil {
		return 0, err
	}
	version, err := currentMigrationVersion(ctx, db)
	if err != nil {
		return 0, err
	}
	for _, migration := range migrations {
		if migration.Version <= version {
			continue
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return version, err
		}
		if _, err = tx.ExecContext(ctx, migration.SQL); err != nil {
			_ = tx.Rollback()
			return version, fmt.Errorf("migration %d %s: %w", migration.Version, migration.Name, err)
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO schema_migrations (version, name) VALUES (?, ?)`, migration.Version, migration.Name); err != nil {
			_ = tx.Rollback()
			return version, err
		}
		if err = tx.Commit(); err != nil {
			return version, err
		}
		version = migration.Version
	}
	return version, nil
}

func currentMigrationVersion(ctx context.Context, db *sql.DB) (int, error) {
	var version int
	if err := db.QueryRowContext(ctx, `SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&version); err != nil {
		return 0, err
	}
	return version, nil
}

func sqliteMigrations() []Migration {
	return []Migration{{
		Version: 1,
		Name:    "app_owned_state",
		SQL: `CREATE TABLE IF NOT EXISTS workspaces (
id TEXT PRIMARY KEY,
name TEXT NOT NULL,
path_label TEXT NOT NULL,
baseline_branch TEXT NOT NULL,
registration_mode TEXT NOT NULL,
remote_url TEXT,
clone_path_managed INTEGER NOT NULL DEFAULT 0,
last_selected_branch TEXT,
sources_json TEXT NOT NULL,
runtime_json TEXT,
workspace_json TEXT NOT NULL,
created_at TEXT NOT NULL,
last_scanned_at TEXT
);
CREATE TABLE IF NOT EXISTS branch_scans (
workspace_id TEXT NOT NULL,
branch TEXT NOT NULL,
branch_ref TEXT,
commit_sha TEXT,
source_mode TEXT NOT NULL,
editable INTEGER NOT NULL,
source_configuration_hash TEXT,
working_tree_hash TEXT,
scanned_at TEXT NOT NULL,
PRIMARY KEY (workspace_id, branch)
);
CREATE TABLE IF NOT EXISTS indexed_items (
id TEXT NOT NULL,
workspace_id TEXT NOT NULL,
branch TEXT NOT NULL,
scope TEXT NOT NULL,
identifier TEXT NOT NULL,
title TEXT NOT NULL,
status TEXT NOT NULL,
item_path TEXT NOT NULL,
source_mode TEXT NOT NULL,
editable INTEGER NOT NULL,
metadata_json TEXT NOT NULL,
updated_at TEXT NOT NULL,
PRIMARY KEY (workspace_id, branch, id)
);
CREATE INDEX IF NOT EXISTS indexed_items_workspace_branch_status ON indexed_items (workspace_id, branch, status);
CREATE TABLE IF NOT EXISTS scan_warnings (workspace_id TEXT NOT NULL, branch TEXT NOT NULL, item_path TEXT NOT NULL, code TEXT NOT NULL, message TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_events (id TEXT PRIMARY KEY, workspace_id TEXT, item_id TEXT, operation TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, paths_json TEXT NOT NULL, duration_ms INTEGER NOT NULL, error TEXT, event_time TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS saved_filters (id TEXT PRIMARY KEY, name TEXT NOT NULL, route TEXT NOT NULL, workspace_id TEXT, filters_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recent_items (item_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL, subtitle TEXT, route TEXT NOT NULL, opened_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_settings (id TEXT PRIMARY KEY, settings_json TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS knowledge_indexes (workspace_id TEXT NOT NULL, root TEXT NOT NULL, wiki_json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (workspace_id, root));
CREATE TABLE IF NOT EXISTS import_status (source_name TEXT PRIMARY KEY, completed_at TEXT NOT NULL);`,
	}, {
		Version: 2,
		Name:    "canvas_and_session_records",
		SQL: `CREATE TABLE IF NOT EXISTS canvas_layouts (
id TEXT PRIMARY KEY,
owner_user_id TEXT NOT NULL DEFAULT '',
workspace_id TEXT NOT NULL,
branch_key TEXT NOT NULL,
viewport_json TEXT NOT NULL,
version INTEGER NOT NULL,
created_at TEXT NOT NULL,
updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS canvas_layouts_owner_workspace_branch ON canvas_layouts (owner_user_id, workspace_id, branch_key);
CREATE TABLE IF NOT EXISTS canvas_placements (
layout_id TEXT NOT NULL,
node_id TEXT NOT NULL,
entity_ref_json TEXT NOT NULL,
x REAL NOT NULL,
y REAL NOT NULL,
collapsed INTEGER NOT NULL DEFAULT 0,
revision INTEGER NOT NULL,
updated_at TEXT NOT NULL,
PRIMARY KEY (layout_id, node_id)
);
CREATE TABLE IF NOT EXISTS ai_session_records (
id TEXT PRIMARY KEY,
workspace_id TEXT NOT NULL,
plan_ref_json TEXT NOT NULL DEFAULT '',
provider TEXT NOT NULL,
intent TEXT NOT NULL,
requested_branch TEXT NOT NULL,
observed_commit TEXT NOT NULL DEFAULT '',
idempotency_key TEXT NOT NULL DEFAULT '',
state TEXT NOT NULL,
started_at TEXT NOT NULL,
ended_at TEXT,
exit_code INTEGER,
last_known_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_session_records_workspace_idempotency ON ai_session_records (workspace_id, idempotency_key) WHERE idempotency_key <> '';`,
	}, {
		Version: 3,
		Name:    "hidden_canvas_placements",
		SQL:     `ALTER TABLE canvas_placements ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;`,
	}, {
		Version: 4,
		Name:    "collapse_existing_canvas_sessions",
		SQL:     `UPDATE canvas_placements SET collapsed = TRUE WHERE entity_ref_json LIKE '%"kind":"session"%';`,
	}, {
		Version: 5,
		Name:    "ownership_and_cloud_state",
		SQL: `ALTER TABLE audit_events ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE audit_events ADD COLUMN actor_user_id TEXT NOT NULL DEFAULT '';
UPDATE audit_events SET owner_user_id = 'local' WHERE owner_user_id = '';
UPDATE audit_events SET actor_user_id = 'unknown' WHERE actor_user_id = '';
ALTER TABLE saved_filters ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT 'local';
ALTER TABLE recent_items ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT 'local';
CREATE INDEX IF NOT EXISTS audit_events_owner_workspace_time ON audit_events (owner_user_id, workspace_id, event_time DESC);
CREATE INDEX IF NOT EXISTS saved_filters_owner_updated ON saved_filters (owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS recent_items_owner_opened ON recent_items (owner_user_id, opened_at DESC);
CREATE TABLE IF NOT EXISTS cloud_workspaces (owner_user_id TEXT NOT NULL, id TEXT NOT NULL, workspace_json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (owner_user_id, id));
CREATE TABLE IF NOT EXISTS cloud_agents (owner_user_id TEXT NOT NULL, id TEXT NOT NULL, agent_json TEXT NOT NULL, last_seen_at TEXT NOT NULL, PRIMARY KEY (owner_user_id, id));
CREATE TABLE IF NOT EXISTS cloud_provider_instances (owner_user_id TEXT NOT NULL, id TEXT NOT NULL, instance_json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (owner_user_id, id));
CREATE TABLE IF NOT EXISTS cloud_provider_connections (owner_user_id TEXT NOT NULL, provider_instance_id TEXT NOT NULL, encrypted_credentials TEXT NOT NULL, connection_json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (owner_user_id, provider_instance_id));`,
	}, {
		Version: 6,
		Name:    "owner_scoped_navigation_keys",
		SQL: `ALTER TABLE saved_filters RENAME TO saved_filters_legacy;
CREATE TABLE saved_filters (owner_user_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, route TEXT NOT NULL, workspace_id TEXT, filters_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (owner_user_id, id));
INSERT INTO saved_filters (owner_user_id, id, name, route, workspace_id, filters_json, created_at, updated_at) SELECT owner_user_id, id, name, route, workspace_id, filters_json, created_at, updated_at FROM saved_filters_legacy;
DROP TABLE saved_filters_legacy;
CREATE INDEX saved_filters_owner_updated ON saved_filters (owner_user_id, updated_at DESC);
ALTER TABLE recent_items RENAME TO recent_items_legacy;
CREATE TABLE recent_items (owner_user_id TEXT NOT NULL, item_id TEXT NOT NULL, workspace_id TEXT NOT NULL, title TEXT NOT NULL, subtitle TEXT, route TEXT NOT NULL, opened_at TEXT NOT NULL, PRIMARY KEY (owner_user_id, item_id));
CREATE TABLE pruned_recent_items_v6 (owner_user_id TEXT NOT NULL, item_id TEXT NOT NULL, workspace_id TEXT NOT NULL, title TEXT NOT NULL, subtitle TEXT, route TEXT NOT NULL, opened_at TEXT NOT NULL);
INSERT INTO pruned_recent_items_v6 SELECT owner_user_id, item_id, workspace_id, title, subtitle, route, opened_at FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY owner_user_id ORDER BY opened_at DESC, item_id ASC) AS retention_rank FROM recent_items_legacy) WHERE retention_rank > 50;
INSERT INTO recent_items (owner_user_id, item_id, workspace_id, title, subtitle, route, opened_at) SELECT owner_user_id, item_id, workspace_id, title, subtitle, route, opened_at FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY owner_user_id ORDER BY opened_at DESC, item_id ASC) AS retention_rank FROM recent_items_legacy) WHERE retention_rank <= 50;
DROP TABLE recent_items_legacy;
CREATE INDEX recent_items_owner_opened ON recent_items (owner_user_id, opened_at DESC);
CREATE TABLE IF NOT EXISTS migration_repairs (migration_version INTEGER NOT NULL, repair_name TEXT NOT NULL, affected_rows INTEGER NOT NULL, repaired_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (migration_version, repair_name));
INSERT INTO migration_repairs (migration_version, repair_name, affected_rows) SELECT 6, 'recent_items_retention', COUNT(*) FROM pruned_recent_items_v6;`,
	}, {
		Version: 7,
		Name:    "repair_orphan_workspace_projections",
		SQL: `CREATE TABLE IF NOT EXISTS migration_repairs (migration_version INTEGER NOT NULL, repair_name TEXT NOT NULL, affected_rows INTEGER NOT NULL, repaired_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (migration_version, repair_name));
CREATE TABLE IF NOT EXISTS orphaned_indexed_items_v7 (id TEXT NOT NULL, workspace_id TEXT NOT NULL, branch TEXT NOT NULL, scope TEXT NOT NULL, identifier TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, item_path TEXT NOT NULL, source_mode TEXT NOT NULL, editable INTEGER NOT NULL, metadata_json TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orphaned_branch_scans_v7 (workspace_id TEXT NOT NULL, branch TEXT NOT NULL, branch_ref TEXT, commit_sha TEXT, source_mode TEXT NOT NULL, editable INTEGER NOT NULL, source_configuration_hash TEXT, working_tree_hash TEXT, scanned_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orphaned_scan_warnings_v7 (workspace_id TEXT NOT NULL, branch TEXT NOT NULL, item_path TEXT NOT NULL, code TEXT NOT NULL, message TEXT NOT NULL);
INSERT INTO migration_repairs (migration_version, repair_name, affected_rows) SELECT 7, 'indexed_items', COUNT(*) FROM indexed_items WHERE workspace_id NOT IN (SELECT id FROM workspaces);
INSERT INTO orphaned_indexed_items_v7 SELECT * FROM indexed_items WHERE workspace_id NOT IN (SELECT id FROM workspaces);
DELETE FROM indexed_items WHERE workspace_id NOT IN (SELECT id FROM workspaces);
INSERT INTO migration_repairs (migration_version, repair_name, affected_rows) SELECT 7, 'branch_scans', COUNT(*) FROM branch_scans WHERE workspace_id NOT IN (SELECT id FROM workspaces);
INSERT INTO orphaned_branch_scans_v7 SELECT * FROM branch_scans WHERE workspace_id NOT IN (SELECT id FROM workspaces);
DELETE FROM branch_scans WHERE workspace_id NOT IN (SELECT id FROM workspaces);
INSERT INTO migration_repairs (migration_version, repair_name, affected_rows) SELECT 7, 'scan_warnings', COUNT(*) FROM scan_warnings WHERE workspace_id NOT IN (SELECT id FROM workspaces);
INSERT INTO orphaned_scan_warnings_v7 SELECT * FROM scan_warnings WHERE workspace_id NOT IN (SELECT id FROM workspaces);
DELETE FROM scan_warnings WHERE workspace_id NOT IN (SELECT id FROM workspaces);`,
	}, {
		Version: 8,
		Name:    "legacy_import_coordination",
		SQL:     `CREATE TABLE IF NOT EXISTS import_locks (source_name TEXT PRIMARY KEY, acquired_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP);`,
	}, {
		Version: 9,
		Name:    "cloud_agent_enrollment_tokens",
		SQL:     `CREATE TABLE IF NOT EXISTS cloud_agent_enrollment_tokens (id TEXT PRIMARY KEY, expires_at TEXT NOT NULL, consumed_at TEXT NOT NULL);`,
	}, {
		Version: 10,
		Name:    "cloud_workspace_publication_revisions",
		SQL:     `ALTER TABLE cloud_workspaces ADD COLUMN publication_revision INTEGER NOT NULL DEFAULT 0;`,
	}, {
		Version: 11,
		Name:    "canvas_terminal_dimensions",
		SQL:     `ALTER TABLE canvas_placements ADD COLUMN width REAL; ALTER TABLE canvas_placements ADD COLUMN height REAL;`,
	}, {
		Version: 12,
		Name:    "harness_core",
		SQL:     harnessCoreDDL,
	}, {
		Version: 13,
		Name:    "harness_review_stage",
		SQL:     harnessReviewStageSQL,
	}, {
		Version: 14,
		Name:    "harness_cost_basis",
		SQL:     `ALTER TABLE harness_agent_runs ADD COLUMN cost_basis TEXT NOT NULL DEFAULT '';`,
	}, {
		Version: 15,
		Name:    "drop_cloud_access_state",
		SQL:     dropCloudAccessStateSQL,
	}, {
		Version: 16,
		Name:    "harness_tasks_per_workspace",
		SQL:     harnessTasksPerWorkspaceSQL,
	}, {
		Version: 17,
		Name:    "harness_sequences",
		SQL:     harnessSequencesSQL,
	}, {
		Version: 18,
		Name:    "harness_agent_run_profile",
		SQL:     `ALTER TABLE harness_agent_runs ADD COLUMN profile TEXT NOT NULL DEFAULT '';`,
	}, {
		Version: 19,
		Name:    "chats",
		SQL:     chatsSQL,
	}, {
		Version: 20,
		Name:    "chat_origin",
		SQL:     chatOriginSQL,
	}, {
		Version: 21,
		Name:    "remote_sessions",
		SQL:     remoteSessionsSQL,
	}, {
		Version: 22,
		Name:    "chat_notes",
		SQL:     chatNotesSQL,
	}, {
		Version: 23,
		Name:    "chat_level",
		SQL:     chatLevelSQL,
	}, {
		Version: 24,
		Name:    "harness_default_run_limit",
		SQL:     harnessDefaultRunLimitSQL,
	}}
}

// A chat's row holds its title and no other text of the conversation. A workspace_id of NULL is No Workspace.
const chatsSQL = `CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', workspace_id TEXT, linked_by TEXT NOT NULL DEFAULT '', engine TEXT NOT NULL, conversation_id TEXT NOT NULL DEFAULT '', transcript_path TEXT NOT NULL DEFAULT '', state TEXT NOT NULL, failure TEXT NOT NULL DEFAULT '', turns INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0, conversation_cost_usd REAL NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS chats_owner ON chats (owner_id, updated_at);
CREATE TABLE IF NOT EXISTS chat_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL DEFAULT '', workspace_id TEXT NOT NULL DEFAULT '', task_id TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS chat_events_chat ON chat_events (chat_id, seq);`

// A chat's notes are a person's own text, kept beside the chat. A note's position is its place in the order of the
// board, the lowest first.
const chatNotesSQL = `CREATE TABLE IF NOT EXISTS chat_notes (chat_id TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL, height REAL NOT NULL, color TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', PRIMARY KEY (chat_id, id));`

// The Claude session that a chat continues: its id and where it ran. Both are empty for a chat that started as a chat.
const chatOriginSQL = `ALTER TABLE chats ADD COLUMN origin_conversation TEXT NOT NULL DEFAULT '';
ALTER TABLE chats ADD COLUMN origin_source TEXT NOT NULL DEFAULT '';`

// What a chat may do on its workspace's checkout: its level, and the tools the person allowed for the whole chat, with
// commas between. An item_key names the card it was started from. A work_dir is the checkout that its conversation runs
// in, or empty for the chat's own directory.
const chatLevelSQL = `ALTER TABLE chats ADD COLUMN level TEXT NOT NULL DEFAULT 'read';
ALTER TABLE chats ADD COLUMN item_key TEXT NOT NULL DEFAULT '';
ALTER TABLE chats ADD COLUMN work_dir TEXT NOT NULL DEFAULT '';
ALTER TABLE chats ADD COLUMN allowed_tools TEXT NOT NULL DEFAULT '';`

// A local task file belongs to its workspace, so two workspaces may each hold task T-1.
// A tracker ticket stays one task: the poller looks it up in every workspace.
const harnessTasksPerWorkspaceSQL = `DROP INDEX IF EXISTS harness_tasks_source;
CREATE UNIQUE INDEX IF NOT EXISTS harness_tasks_source ON harness_tasks (workspace_id, source_kind, source_key);`

// A request's key takes the next number of its workspace. A removed request never gives its number back.
const harnessSequencesSQL = `CREATE TABLE IF NOT EXISTS harness_sequences (name TEXT PRIMARY KEY, value BIGINT NOT NULL);`

// The store keeps no per-person workspaces, agents or provider tokens, so these tables go.
const dropCloudAccessStateSQL = `DROP TABLE IF EXISTS cloud_workspaces;
DROP TABLE IF EXISTS cloud_agents;
DROP TABLE IF EXISTS cloud_agent_enrollment_tokens;
DROP TABLE IF EXISTS cloud_provider_instances;
DROP TABLE IF EXISTS cloud_provider_connections;`

const harnessReviewStageSQL = `UPDATE harness_stages SET kind = 'review', data_json = REPLACE(data_json, '"kind":"pr_approval"', '"kind":"review"') WHERE kind = 'pr_approval';
UPDATE harness_approvals SET gate = 'review', data_json = REPLACE(data_json, '"gate":"draft_pr"', '"gate":"review"') WHERE gate = 'draft_pr';
UPDATE harness_runs SET data_json = REPLACE(data_json, '"currentStageKind":"pr_approval"', '"currentStageKind":"review"') WHERE data_json LIKE '%"currentStageKind":"pr_approval"%';`

// Timestamps are fixed-width UTC text, so they sort and compare as text.
const harnessCoreDDL = `CREATE TABLE IF NOT EXISTS harness_tasks (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, source_kind TEXT NOT NULL, source_key TEXT NOT NULL, state TEXT NOT NULL, score REAL NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, run_id TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL, data_json TEXT NOT NULL, discovered_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS harness_tasks_source ON harness_tasks (source_kind, source_key);
CREATE INDEX IF NOT EXISTS harness_tasks_workspace_state ON harness_tasks (workspace_id, state);
CREATE TABLE IF NOT EXISTS harness_runs (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, workspace_id TEXT NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL, data_json TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT);
CREATE INDEX IF NOT EXISTS harness_runs_task ON harness_runs (task_id);
CREATE INDEX IF NOT EXISTS harness_runs_state ON harness_runs (state);
CREATE TABLE IF NOT EXISTS harness_stages (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, kind TEXT NOT NULL, ordinal INTEGER NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL, lease_owner TEXT NOT NULL DEFAULT '', lease_until TEXT, retry_at TEXT, data_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS harness_stages_run ON harness_stages (run_id, ordinal);
CREATE INDEX IF NOT EXISTS harness_stages_kind_state ON harness_stages (kind, state, created_at);
CREATE TABLE IF NOT EXISTS harness_agent_runs (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, stage_id TEXT NOT NULL, role TEXT NOT NULL, engine TEXT NOT NULL, model TEXT NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL, lease_owner TEXT NOT NULL DEFAULT '', lease_until TEXT, cost_usd REAL NOT NULL DEFAULT 0, turns INTEGER NOT NULL DEFAULT 0, queued_at TEXT NOT NULL, finished_at TEXT, data_json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS harness_agent_runs_role_state ON harness_agent_runs (role, state, queued_at);
CREATE INDEX IF NOT EXISTS harness_agent_runs_run ON harness_agent_runs (run_id, stage_id);
CREATE TABLE IF NOT EXISTS harness_approvals (id TEXT PRIMARY KEY, run_id TEXT NOT NULL DEFAULT '', task_id TEXT NOT NULL, stage_id TEXT NOT NULL DEFAULT '', gate TEXT NOT NULL, state TEXT NOT NULL, revision INTEGER NOT NULL, idempotency_key TEXT NOT NULL DEFAULT '', requested_at TEXT NOT NULL, data_json TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS harness_approvals_idempotency ON harness_approvals (idempotency_key) WHERE idempotency_key <> '';
CREATE INDEX IF NOT EXISTS harness_approvals_state ON harness_approvals (state, requested_at);
CREATE TABLE IF NOT EXISTS harness_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, at TEXT NOT NULL, data_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS harness_outbox (id TEXT PRIMARY KEY, event_seq INTEGER NOT NULL, target TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL, data_json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS harness_outbox_due ON harness_outbox (state, next_at);
CREATE TABLE IF NOT EXISTS harness_settings (id TEXT PRIMARY KEY, settings_json TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL);`

// Every stored workspace holds the old default of 1 run at once, which nobody could change. Without the number, the
// workspace takes the default of the code.
const harnessDefaultRunLimitSQL = `UPDATE harness_settings SET settings_json = json_set(settings_json, '$.workspaces', json((SELECT json_group_array(json_remove(value, '$.maxConcurrentRuns')) FROM json_each(settings_json, '$.workspaces')))) WHERE json_type(settings_json, '$.workspaces') = 'array';`
