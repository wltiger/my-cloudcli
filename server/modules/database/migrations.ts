import type { Database } from 'better-sqlite3';

import {
  APP_CONFIG_TABLE_SCHEMA_SQL,
  LAST_SCANNED_AT_SQL,
  NOTIFICATION_CHANNEL_ENDPOINTS_TABLE_SCHEMA_SQL,
  PROJECTS_TABLE_SCHEMA_SQL,
  PROVIDER_MODELS_TABLE_SCHEMA_SQL,
  PUSH_SUBSCRIPTIONS_TABLE_SCHEMA_SQL,
  SESSION_DRAFTS_TABLE_SCHEMA_SQL,
  SUPERSEDED_PROVIDER_SESSIONS_TABLE_SCHEMA_SQL,
  SCHEDULED_MESSAGES_TABLE_SCHEMA_SQL,
  SESSIONS_TABLE_SCHEMA_SQL,
  SESSION_PINS_TABLE_SCHEMA_SQL,
  USER_PREFERENCES_TABLE_SCHEMA_SQL,
  USER_NOTIFICATION_PREFERENCES_TABLE_SCHEMA_SQL,
  VAPID_KEYS_TABLE_SCHEMA_SQL,
} from '@/modules/database/schema.js';
import { normalizeProjectPath } from '@/shared/utils.js';

const SQLITE_UUID_SQL = `
lower(hex(randomblob(4))) || '-' ||
lower(hex(randomblob(2))) || '-' ||
lower(hex(randomblob(2))) || '-' ||
lower(hex(randomblob(2))) || '-' ||
lower(hex(randomblob(6)))
`;

type TableInfoRow = {
  name: string;
  pk: number;
};

const addColumnToTableIfNotExists = (
  db: Database,
  tableName: string,
  columnNames: string[],
  columnName: string,
  columnType: string
) => {
  if (!columnNames.includes(columnName)) {
    console.log(`Running migration: Adding ${columnName} column to ${tableName} table`);
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnType}`);
  }
};

const tableExists = (db: Database, tableName: string): boolean =>
  Boolean(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName)
  );

const getTableInfo = (db: Database, tableName: string): TableInfoRow[] =>
  db.prepare(`PRAGMA table_info(${tableName})`).all() as TableInfoRow[];

const migrateLegacySessionNames = (db: Database): void => {
  const hasLegacySessionNamesTable = tableExists(db, 'session_names');
  const hasSessionsTable = tableExists(db, 'sessions');

  if (!hasLegacySessionNamesTable) {
    return;
  }

  if (hasSessionsTable) {
    console.log('Running migration: Merging session_names into sessions');
    db.exec(`
      INSERT INTO sessions (session_id, provider, custom_name, created_at, updated_at)
      SELECT
        session_id,
        COALESCE(provider, 'claude'),
        custom_name,
        COALESCE(created_at, CURRENT_TIMESTAMP),
        COALESCE(updated_at, CURRENT_TIMESTAMP)
      FROM session_names
      WHERE true
      ON CONFLICT(session_id) DO UPDATE SET
        provider = excluded.provider,
        custom_name = COALESCE(excluded.custom_name, sessions.custom_name),
        created_at = COALESCE(sessions.created_at, excluded.created_at),
        updated_at = COALESCE(excluded.updated_at, sessions.updated_at)
    `);
    db.exec('DROP TABLE session_names');
    return;
  }

  console.log('Running migration: Renaming session_names table to sessions');
  db.exec('ALTER TABLE session_names RENAME TO sessions');
};

const migrateLegacyWorkspaceTableIntoProjects = (db: Database): void => {
  db.exec(PROJECTS_TABLE_SCHEMA_SQL);

  if (!tableExists(db, 'workspace_original_paths')) {
    return;
  }

  console.log('Running migration: Migrating workspace_original_paths data into projects');
  db.exec(`
    INSERT INTO projects (project_id, project_path, custom_project_name, isStarred, isArchived)
    SELECT
      CASE
        WHEN workspace_id IS NULL OR trim(workspace_id) = ''
        THEN ${SQLITE_UUID_SQL}
        ELSE workspace_id
      END,
      workspace_path,
      custom_workspace_name,
      COALESCE(isStarred, 0),
      0
    FROM workspace_original_paths
    WHERE workspace_path IS NOT NULL AND trim(workspace_path) <> ''
    ON CONFLICT(project_path) DO UPDATE SET
      custom_project_name = COALESCE(projects.custom_project_name, excluded.custom_project_name),
      isStarred = COALESCE(projects.isStarred, excluded.isStarred)
  `);
};

const rebuildProjectsTableWithPrimaryKeySchema = (db: Database): void => {
  const hasProjectsTable = tableExists(db, 'projects');
  if (!hasProjectsTable) {
    db.exec(PROJECTS_TABLE_SCHEMA_SQL);
    return;
  }

  const projectsTableInfo = getTableInfo(db, 'projects');
  const columnNames = projectsTableInfo.map((column) => column.name);
  const hasProjectIdPrimaryKey = projectsTableInfo.some(
    (column) => column.name === 'project_id' && column.pk === 1,
  );

  if (hasProjectIdPrimaryKey) {
    addColumnToTableIfNotExists(db, 'projects', columnNames, 'custom_project_name', 'TEXT DEFAULT NULL');
    addColumnToTableIfNotExists(db, 'projects', columnNames, 'isStarred', 'BOOLEAN DEFAULT 0');
    addColumnToTableIfNotExists(db, 'projects', columnNames, 'isArchived', 'BOOLEAN DEFAULT 0');
    db.exec(`
      UPDATE projects
      SET project_id = ${SQLITE_UUID_SQL}
      WHERE project_id IS NULL OR trim(project_id) = ''
    `);
    return;
  }

  console.log('Running migration: Rebuilding projects table to enforce project_id primary key');

  const projectPathExpression = columnNames.includes('project_path')
    ? 'project_path'
    : columnNames.includes('workspace_path')
      ? 'workspace_path'
      : 'NULL';

  const customProjectNameExpression = columnNames.includes('custom_project_name')
    ? 'custom_project_name'
    : columnNames.includes('custom_workspace_name')
      ? 'custom_workspace_name'
      : 'NULL';

  const isStarredExpression = columnNames.includes('isStarred') ? 'COALESCE(isStarred, 0)' : '0';

  const isArchivedExpression = columnNames.includes('isArchived') ? 'COALESCE(isArchived, 0)' : '0';

  const projectIdExpression = columnNames.includes('project_id')
    ? `CASE
         WHEN project_id IS NULL OR trim(project_id) = ''
         THEN ${SQLITE_UUID_SQL}
         ELSE project_id
       END`
    : SQLITE_UUID_SQL;

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN TRANSACTION');
    db.exec('DROP TABLE IF EXISTS projects__new');
    db.exec(`
      CREATE TABLE projects__new (
        project_id TEXT PRIMARY KEY NOT NULL,
        project_path TEXT NOT NULL UNIQUE,
        custom_project_name TEXT DEFAULT NULL,
        isStarred BOOLEAN DEFAULT 0,
        isArchived BOOLEAN DEFAULT 0
      )
    `);
    db.exec(`
      WITH source_rows AS (
        SELECT
          ${projectPathExpression} AS project_path,
          ${customProjectNameExpression} AS custom_project_name,
          ${isStarredExpression} AS isStarred,
          ${isArchivedExpression} AS isArchived,
          ${projectIdExpression} AS candidate_project_id,
          rowid AS source_rowid
        FROM projects
        WHERE ${projectPathExpression} IS NOT NULL AND trim(${projectPathExpression}) <> ''
      ),
      deduped_paths AS (
        SELECT
          project_path,
          custom_project_name,
          isStarred,
          isArchived,
          candidate_project_id,
          source_rowid,
          ROW_NUMBER() OVER (PARTITION BY project_path ORDER BY source_rowid) AS project_path_rank
        FROM source_rows
      ),
      prepared_rows AS (
        SELECT
          CASE
            WHEN ROW_NUMBER() OVER (PARTITION BY candidate_project_id ORDER BY source_rowid) = 1
            THEN candidate_project_id
            ELSE ${SQLITE_UUID_SQL}
          END AS project_id,
          project_path,
          custom_project_name,
          isStarred,
          isArchived
        FROM deduped_paths
        WHERE project_path_rank = 1
      )
      INSERT INTO projects__new (
        project_id,
        project_path,
        custom_project_name,
        isStarred,
        isArchived
      )
      SELECT
        project_id,
        project_path,
        custom_project_name,
        isStarred,
        isArchived
      FROM prepared_rows
    `);
    db.exec('DROP TABLE projects');
    db.exec('ALTER TABLE projects__new RENAME TO projects');
    db.exec('COMMIT');
  } catch (migrationError) {
    db.exec('ROLLBACK');
    throw migrationError;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
};

const rebuildSessionsTableWithProjectSchema = (db: Database): void => {
  const hasSessions = tableExists(db, 'sessions');
  if (!hasSessions) {
    db.exec(SESSIONS_TABLE_SCHEMA_SQL);
    return;
  }

  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);
  const primaryKeyColumns = sessionsTableInfo
    .filter((column) => column.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((column) => column.name);

  const shouldRebuild =
    !columnNames.includes('project_path') ||
    primaryKeyColumns.length !== 1 ||
    primaryKeyColumns[0] !== 'session_id' ||
    !columnNames.includes('provider');

  if (!shouldRebuild) {
    addColumnToTableIfNotExists(db, 'sessions', columnNames, 'jsonl_path', 'TEXT');
    addColumnToTableIfNotExists(db, 'sessions', columnNames, 'isArchived', 'BOOLEAN DEFAULT 0');
    addColumnToTableIfNotExists(db, 'sessions', columnNames, 'created_at', 'DATETIME');
    addColumnToTableIfNotExists(db, 'sessions', columnNames, 'updated_at', 'DATETIME');
    db.exec('UPDATE sessions SET isArchived = COALESCE(isArchived, 0)');
    db.exec('UPDATE sessions SET created_at = COALESCE(created_at, CURRENT_TIMESTAMP)');
    db.exec('UPDATE sessions SET updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP)');
    return;
  }

  console.log('Running migration: Rebuilding sessions table to project-based schema');

  const projectPathExpression = columnNames.includes('project_path')
    ? 'project_path'
    : columnNames.includes('workspace_path')
      ? 'workspace_path'
      : 'NULL';

  const providerExpression = columnNames.includes('provider')
    ? "COALESCE(provider, 'claude')"
    : "'claude'";

  const customNameExpression = columnNames.includes('custom_name')
    ? 'custom_name'
    : 'NULL';

  const jsonlPathExpression = columnNames.includes('jsonl_path')
    ? 'jsonl_path'
    : 'NULL';

  const isArchivedExpression = columnNames.includes('isArchived')
    ? 'COALESCE(isArchived, 0)'
    : '0';

  const createdAtExpression = columnNames.includes('created_at')
    ? 'COALESCE(created_at, CURRENT_TIMESTAMP)'
    : 'CURRENT_TIMESTAMP';

  const updatedAtExpression = columnNames.includes('updated_at')
    ? 'COALESCE(updated_at, CURRENT_TIMESTAMP)'
    : 'CURRENT_TIMESTAMP';

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN TRANSACTION');
    db.exec('DROP TABLE IF EXISTS sessions__new');
    db.exec(`
      CREATE TABLE sessions__new (
        session_id TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'claude',
        custom_name TEXT,
        project_path TEXT,
        jsonl_path TEXT,
        isArchived BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (session_id),
        FOREIGN KEY (project_path) REFERENCES projects(project_path)
        ON DELETE SET NULL
        ON UPDATE CASCADE
      )
    `);
    db.exec(`
      WITH source_rows AS (
        SELECT
          session_id,
          ${providerExpression} AS provider,
          ${customNameExpression} AS custom_name,
          ${projectPathExpression} AS project_path,
          ${jsonlPathExpression} AS jsonl_path,
          ${isArchivedExpression} AS isArchived,
          ${createdAtExpression} AS created_at,
          ${updatedAtExpression} AS updated_at,
          rowid AS source_rowid
        FROM sessions
        WHERE session_id IS NOT NULL AND trim(session_id) <> ''
      ),
      ranked_rows AS (
        SELECT
          session_id,
          provider,
          custom_name,
          project_path,
          jsonl_path,
          isArchived,
          created_at,
          updated_at,
          ROW_NUMBER() OVER (
            PARTITION BY session_id
            ORDER BY datetime(COALESCE(updated_at, created_at)) DESC, source_rowid DESC
          ) AS session_rank
        FROM source_rows
      )
      INSERT INTO sessions__new (
        session_id,
        provider,
        custom_name,
        project_path,
        jsonl_path,
        isArchived,
        created_at,
        updated_at
      )
      SELECT
        session_id,
        provider,
        custom_name,
        project_path,
        jsonl_path,
        isArchived,
        created_at,
        updated_at
      FROM ranked_rows
      WHERE session_rank = 1
    `);
    db.exec('DROP TABLE sessions');
    db.exec('ALTER TABLE sessions__new RENAME TO sessions');
    db.exec('COMMIT');
  } catch (migrationError) {
    db.exec('ROLLBACK');
    throw migrationError;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
};

/**
 * Adds the `provider_session_id` mapping column used by the session gateway.
 *
 * Rows that existed before this migration were always keyed directly by the
 * provider-native session id, so backfilling `provider_session_id` with
 * `session_id` keeps every legacy row resolvable through the new mapping.
 */
const addProviderSessionIdMapping = (db: Database): void => {
  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);

  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'provider_session_id', 'TEXT');
  db.exec(`
    UPDATE sessions
    SET provider_session_id = session_id
    WHERE provider_session_id IS NULL
  `);
};

/**
 * Adds the `forked_from_session_id` column recording where a branched session
 * came from.
 *
 * Nothing is backfilled: a session that predates forking was not forked.
 */
/**
 * Adds the transcript path to the superseded-session record.
 *
 * Only rows written before this column existed lack it, and there is nothing
 * to backfill from — the session stopped pointing at that file when the row
 * was created — so they keep a NULL and the delete path skips them.
 */
const addSupersededTranscriptPathColumn = (db: Database): void => {
  const columnNames = getTableInfo(db, 'superseded_provider_sessions').map((column) => column.name);
  addColumnToTableIfNotExists(db, 'superseded_provider_sessions', columnNames, 'jsonl_path', 'TEXT');
};

/**
 * Adds the reason a session left a provider session behind.
 *
 * Every row written before clearing context existed came from an edit, which
 * is what the column defaults to.
 */
const addSupersededReasonColumn = (db: Database): void => {
  const columnNames = getTableInfo(db, 'superseded_provider_sessions').map((column) => column.name);
  addColumnToTableIfNotExists(db, 'superseded_provider_sessions', columnNames, 'reason', "TEXT NOT NULL DEFAULT 'edit'");
};

const addForkedFromSessionIdColumn = (db: Database): void => {
  const columnNames = getTableInfo(db, 'sessions').map((column) => column.name);
  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'forked_from_session_id', 'TEXT');
};

/**
 * Adds the `external_running_at` marker for conversations a provider can run
 * outside CloudCLI.
 *
 * Pre-existing rows keep a NULL, which reads as "idle" — the correct answer
 * for every row written before the marker existed, and the one the next
 * synchronizer pass overwrites anyway for the provider that owns it.
 *
 * Idempotent through `addColumnToTableIfNotExists`: a second run sees the
 * column in `PRAGMA table_info` and does nothing.
 */
const addSessionExternalRunningAtColumn = (db: Database): void => {
  const columnNames = getTableInfo(db, 'sessions').map((column) => column.name);
  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'external_running_at', 'DATETIME');
};

/**
 * Adds the `model` column that records which model each session runs with.
 *
 * Left NULL for pre-existing rows on purpose: the model resolver falls back to
 * the provider-native lookup for sessions the app has never sent on, so a
 * backfilled guess would only mask the real value.
 */
const addSessionModelColumn = (db: Database): void => {
  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);

  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'model', 'TEXT');
};

/**
 * Adds the `effort` column that records a session's reasoning-effort choice.
 *
 * Existing rows stay NULL so clients can continue falling back to their
 * per-provider preference until the user selects an effort or sends a turn.
 */
const addSessionEffortColumn = (db: Database): void => {
  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);

  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'effort', 'TEXT');
};

/**
 * Adds the `permission_mode` column that records a session's permission mode.
 *
 * Existing rows stay NULL; the composer then falls back to the mode it kept in
 * browser storage for that session before this column existed.
 */
const addSessionPermissionModeColumn = (db: Database): void => {
  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);

  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'permission_mode', 'TEXT');
};

/**
 * Drops the retired `scheduled_triggers` table and its indexes.
 *
 * Scheduling now lives entirely in upstream's `scheduled_messages`. Pending
 * rows are deliberately dropped rather than migrated across: a trigger stored
 * a wall-clock time and re-read the session's *current* model/effort/
 * permission mode at fire time, whereas a scheduled message stores an
 * absolute instant plus the settings it was scheduled with. Copying rows over
 * would silently change what each pending item means and when it fires.
 */
const dropLegacyScheduledTriggersTable = (db: Database): void => {
  db.exec('DROP INDEX IF EXISTS idx_scheduled_triggers_status_time');
  db.exec('DROP INDEX IF EXISTS idx_scheduled_triggers_session');

  if (tableExists(db, 'scheduled_triggers')) {
    console.log('Running migration: Dropping retired scheduled_triggers table');
    db.exec('DROP TABLE scheduled_triggers');
  }
};

/**
 * Adds the `base_url`/`api_key`/`context_window` columns that let a Claude
 * custom model override the SDK's endpoint/credential and declare the context
 * window it really accepts.
 *
 * Left NULL for every pre-existing row (and every non-Claude row going
 * forward): the runtime only overrides the SDK environment when both
 * base_url/api_key are set, and only declares a window when context_window is
 * set. The fork's former `effort_levels` column is no longer added here — see
 * `copyProviderModelEffortLevels`.
 */
const addProviderModelCustomEndpointColumns = (db: Database): void => {
  const providerModelsTableInfo = getTableInfo(db, 'provider_models');
  const columnNames = providerModelsTableInfo.map((column) => column.name);

  addColumnToTableIfNotExists(db, 'provider_models', columnNames, 'base_url', 'TEXT');
  addColumnToTableIfNotExists(db, 'provider_models', columnNames, 'api_key', 'TEXT');
  addColumnToTableIfNotExists(db, 'provider_models', columnNames, 'context_window', 'INTEGER');
};

/**
 * Widens the provider_models `CHECK` to accept `antigravity`.
 *
 * A `CREATE TABLE IF NOT EXISTS` cannot alter a table that already exists, so
 * a pre-existing database keeps the old constraint until this rebuilds the
 * table with the widened list. Rebuild order matters: the new table is created
 * from the full canonical column set (the custom-endpoint, effort and system
 * prompt columns are guaranteed present by the time this runs, and the effort
 * and system prompt columns stay last, in that order, to match a fresh
 * install), and the provider-order index is recreated by
 * the `CREATE INDEX IF NOT EXISTS` that follows in `runMigrations`. A legacy
 * `effort_levels` column is left behind by the rebuild on purpose: its data was
 * copied into `effort_values` just before this runs.
 *
 * Merge rule (recorded in fork-customizations.md): if upstream ever widens the
 * same `CHECK`, the list is always the union of both sides and this fork's
 * rebuild migration sorts after upstream's.
 */
const widenProviderModelsProviderCheck = (db: Database): void => {
  if (!tableExists(db, 'provider_models')) {
    return;
  }

  const tableSql = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'provider_models'")
    .get() as { sql: string } | undefined;
  if (!tableSql || tableSql.sql.includes("'antigravity'")) {
    return;
  }

  console.log('Running migration: Widening provider_models CHECK to accept antigravity');

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN TRANSACTION');
    db.exec(`
      CREATE TABLE provider_models__new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider TEXT NOT NULL CHECK (provider IN ('claude', 'cursor', 'codex', 'opencode', 'antigravity')),
        model_id TEXT NOT NULL,
        model_name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        base_url TEXT,
        api_key TEXT,
        context_window INTEGER,
        effort_values TEXT DEFAULT NULL,
        effort_default TEXT DEFAULT NULL,
        system_prompt_agent TEXT DEFAULT NULL,
        system_prompt TEXT DEFAULT NULL,
        UNIQUE(provider, model_id)
      )
    `);
    db.exec(`
      INSERT INTO provider_models__new (
        id, provider, model_id, model_name, sort_order, created_at, updated_at,
        base_url, api_key, context_window, effort_values, effort_default,
        system_prompt_agent, system_prompt
      )
      SELECT
        id, provider, model_id, model_name, sort_order, created_at, updated_at,
        base_url, api_key, context_window, effort_values, effort_default,
        system_prompt_agent, system_prompt
      FROM provider_models
    `);
    db.exec('DROP TABLE provider_models');
    db.exec('ALTER TABLE provider_models__new RENAME TO provider_models');
    db.exec('COMMIT');
  } catch (migrationError) {
    db.exec('ROLLBACK');
    throw migrationError;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
};

/**
 * Adds the `name_is_provisional` column that marks a session name as the
 * placeholder made from the first message.
 *
 * Existing rows get 0, so sessions named before this column existed keep the
 * name they have.
 */
const addSessionNameIsProvisionalColumn = (db: Database): void => {
  const sessionsTableInfo = getTableInfo(db, 'sessions');
  const columnNames = sessionsTableInfo.map((column) => column.name);

  addColumnToTableIfNotExists(db, 'sessions', columnNames, 'name_is_provisional', 'BOOLEAN DEFAULT 0');
};

/**
 * Adds the reasoning-effort metadata columns to the custom-model library.
 *
 * Existing rows stay NULL on purpose: no effort levels were ever declared for
 * them, and a guessed list could offer levels the model rejects. Those models
 * keep hiding the composer's Reasoning section until the user declares levels.
 */
const addProviderModelEffortColumns = (db: Database): void => {
  const columnNames = getTableInfo(db, 'provider_models').map((column) => column.name);
  addColumnToTableIfNotExists(db, 'provider_models', columnNames, 'effort_values', 'TEXT DEFAULT NULL');
  addColumnToTableIfNotExists(db, 'provider_models', columnNames, 'effort_default', 'TEXT DEFAULT NULL');
};

/**
 * Adds the `system_prompt_agent`/`system_prompt` columns that let a Claude
 * custom model replace Claude Code's default system prompt.
 *
 * Left NULL for every pre-existing row: both NULL means "use the default
 * prompt", so old models behave exactly as before. Must run before
 * `widenProviderModelsProviderCheck`, whose rebuild lists these columns.
 */
const addProviderModelSystemPromptColumns = (db: Database): void => {
  const columnNames = getTableInfo(db, 'provider_models').map((column) => column.name);
  addColumnToTableIfNotExists(db, 'provider_models', columnNames, 'system_prompt_agent', 'TEXT DEFAULT NULL');
  addColumnToTableIfNotExists(db, 'provider_models', columnNames, 'system_prompt', 'TEXT DEFAULT NULL');
};

/**
 * Carries the fork's former `effort_levels` declarations into upstream's
 * `effort_values` column, while the old column still exists to read from.
 *
 * Runs after `addProviderModelEffortColumns` and before
 * `widenProviderModelsProviderCheck`, whose rebuild no longer lists
 * `effort_levels`. `effort_default` stays NULL: the catalog derives a default
 * from the declared levels. A value already set through the new column — or
 * cleared there — is never overwritten.
 */
const copyProviderModelEffortLevels = (db: Database): void => {
  const columnNames = getTableInfo(db, 'provider_models').map((column) => column.name);
  if (!columnNames.includes('effort_levels')) {
    return;
  }

  db.exec(`
    UPDATE provider_models SET effort_values = effort_levels
    WHERE effort_levels IS NOT NULL AND effort_values IS NULL
  `);
};

/**
 * Drops the fork's former `effort_levels` column once its data has been
 * copied into `effort_values` (see `copyProviderModelEffortLevels`). A table
 * the CHECK widening rebuilt has already lost it, and a fresh install never had
 * it.
 */
const dropProviderModelEffortLevelsColumn = (db: Database): void => {
  const columnNames = getTableInfo(db, 'provider_models').map((column) => column.name);
  if (!columnNames.includes('effort_levels')) {
    return;
  }

  console.log('Running migration: Dropping retired provider_models.effort_levels column');
  db.exec('ALTER TABLE provider_models DROP COLUMN effort_levels');
};

const ensureProjectsForSessionPaths = (db: Database): void => {
  if (!tableExists(db, 'sessions')) {
    return;
  }

  db.exec(`
    INSERT INTO projects (project_id, project_path, custom_project_name, isStarred, isArchived)
    SELECT
      ${SQLITE_UUID_SQL},
      project_path,
      NULL,
      0,
      0
    FROM sessions
    WHERE project_path IS NOT NULL AND trim(project_path) <> ''
    ON CONFLICT(project_path) DO NOTHING
  `);
};

type ProjectMergeRow = {
  project_id: string;
  project_path: string;
  custom_project_name: string | null;
  isStarred: number;
  isArchived: number;
};

/**
 * Merges `projects` rows that differ only by path casing into one row.
 *
 * Before `normalizeProjectPath` case-folded Windows-style paths, the same
 * directory could be indexed under two spellings — e.g. a `D:` drive letter
 * reported by one provider's CLI and `d:` by another's — producing two
 * `projects` rows (and two disconnected sidebar entries) for one real
 * directory. This collapses any such existing duplicates into the
 * now-canonical (case-folded) path so upgraded installs self-heal.
 */
const mergeCaseInsensitiveDuplicateProjectPaths = (db: Database): void => {
  if (!tableExists(db, 'projects')) {
    return;
  }

  const rows = db.prepare(`
    SELECT project_id, project_path, custom_project_name, isStarred, isArchived
    FROM projects
  `).all() as ProjectMergeRow[];

  const groupsByCanonicalPath = new Map<string, ProjectMergeRow[]>();
  for (const row of rows) {
    const canonicalPath = normalizeProjectPath(row.project_path);
    if (!canonicalPath) {
      continue;
    }
    const group = groupsByCanonicalPath.get(canonicalPath);
    if (group) {
      group.push(row);
    } else {
      groupsByCanonicalPath.set(canonicalPath, [row]);
    }
  }

  const duplicateGroups = [...groupsByCanonicalPath.entries()].filter(([, group]) => group.length > 1);
  if (duplicateGroups.length === 0) {
    return;
  }

  console.log(`Running migration: Merging ${duplicateGroups.length} case-duplicate project path group(s)`);

  const countSessionsByPath = db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE project_path = ?');
  const repointSessions = db.prepare('UPDATE sessions SET project_path = ? WHERE project_path = ?');
  const renameProject = db.prepare('UPDATE projects SET project_path = ? WHERE project_id = ?');
  const updateProjectMeta = db.prepare(`
    UPDATE projects
    SET custom_project_name = ?, isStarred = ?, isArchived = ?
    WHERE project_id = ?
  `);
  const deleteProject = db.prepare('DELETE FROM projects WHERE project_id = ?');

  const mergeGroup = db.transaction((canonicalPath: string, group: ProjectMergeRow[]) => {
    const sessionCountOf = (row: ProjectMergeRow) =>
      (countSessionsByPath.get(row.project_path) as { count: number }).count;

    const keeper = [...group].sort((a, b) => {
      const aIsCanonical = a.project_path === canonicalPath ? 1 : 0;
      const bIsCanonical = b.project_path === canonicalPath ? 1 : 0;
      if (aIsCanonical !== bIsCanonical) {
        return bIsCanonical - aIsCanonical;
      }
      return sessionCountOf(b) - sessionCountOf(a);
    })[0];

    const mergedIsStarred = group.some((row) => row.isStarred) ? 1 : 0;
    const mergedIsArchived = group.every((row) => row.isArchived) ? 1 : 0;
    const mergedCustomName = group.find((row) => row.custom_project_name)?.custom_project_name ?? null;

    // Move the keeper to the canonical path first (and manually repoint its
    // sessions, since this connection does not run with `PRAGMA foreign_keys
    // = ON`, so `ON UPDATE CASCADE` does not fire) so the canonical path
    // always resolves to a live project row before any duplicate is deleted.
    if (keeper.project_path !== canonicalPath) {
      const previousPath = keeper.project_path;
      renameProject.run(canonicalPath, keeper.project_id);
      repointSessions.run(canonicalPath, previousPath);
    }

    for (const row of group) {
      if (row.project_id === keeper.project_id) {
        continue;
      }
      repointSessions.run(canonicalPath, row.project_path);
      deleteProject.run(row.project_id);
    }

    updateProjectMeta.run(mergedCustomName, mergedIsStarred, mergedIsArchived, keeper.project_id);
  });

  for (const [canonicalPath, group] of duplicateGroups) {
    mergeGroup(canonicalPath, group);
  }
};

export const runMigrations = (db: Database) => {
  try {
    const usersTableInfo = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
    const userColumnNames = usersTableInfo.map((column) => column.name);

    addColumnToTableIfNotExists(db, 'users', userColumnNames, 'git_name', 'TEXT');
    addColumnToTableIfNotExists(db, 'users', userColumnNames, 'git_email', 'TEXT');
    addColumnToTableIfNotExists(
      db,
      'users',
      userColumnNames,
      'has_completed_onboarding',
      'BOOLEAN DEFAULT 0'
    );

    db.exec(APP_CONFIG_TABLE_SCHEMA_SQL);
    db.exec(USER_NOTIFICATION_PREFERENCES_TABLE_SCHEMA_SQL);
    db.exec(VAPID_KEYS_TABLE_SCHEMA_SQL);
    db.exec(PUSH_SUBSCRIPTIONS_TABLE_SCHEMA_SQL);
    db.exec('CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id)');
    db.exec(NOTIFICATION_CHANNEL_ENDPOINTS_TABLE_SCHEMA_SQL);
    db.exec('CREATE INDEX IF NOT EXISTS idx_notification_channel_endpoints_user_channel ON notification_channel_endpoints(user_id, channel)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notification_channel_endpoints_enabled ON notification_channel_endpoints(enabled)');
    db.exec(PROVIDER_MODELS_TABLE_SCHEMA_SQL);
    addProviderModelCustomEndpointColumns(db);
    // Order matters: the effort columns and the legacy `effort_levels` data
    // must be in place before the CHECK widening rebuilds the table without it.
    addProviderModelEffortColumns(db);
    addProviderModelSystemPromptColumns(db);
    copyProviderModelEffortLevels(db);
    widenProviderModelsProviderCheck(db);
    dropProviderModelEffortLevelsColumn(db);
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_provider_models_provider_order
      ON provider_models(provider, sort_order, id)
    `);
    db.exec(USER_PREFERENCES_TABLE_SCHEMA_SQL);
    db.exec(SESSION_DRAFTS_TABLE_SCHEMA_SQL);
    db.exec(SUPERSEDED_PROVIDER_SESSIONS_TABLE_SCHEMA_SQL);
    addSupersededTranscriptPathColumn(db);
    addSupersededReasonColumn(db);

    db.exec(PROJECTS_TABLE_SCHEMA_SQL);
    rebuildProjectsTableWithPrimaryKeySchema(db);

    migrateLegacyWorkspaceTableIntoProjects(db);
    // Runs before the sessions rebuild below so the retired table's foreign key
    // into sessions is already gone by the time sessions is recreated.
    dropLegacyScheduledTriggersTable(db);
    rebuildSessionsTableWithProjectSchema(db);
    migrateLegacySessionNames(db);
    addProviderSessionIdMapping(db);
    addSessionModelColumn(db);
    addSessionEffortColumn(db);
    addSessionPermissionModeColumn(db);
    addSessionNameIsProvisionalColumn(db);
    addForkedFromSessionIdColumn(db);
    addSessionExternalRunningAtColumn(db);
    // Create after legacy session-table repairs so the foreign key names the canonical app id.
    db.exec(SESSION_PINS_TABLE_SCHEMA_SQL);
    ensureProjectsForSessionPaths(db);
    mergeCaseInsensitiveDuplicateProjectPaths(db);
    db.exec(SCHEDULED_MESSAGES_TABLE_SCHEMA_SQL);

    db.exec('CREATE INDEX IF NOT EXISTS idx_session_ids_lookup ON sessions(session_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_provider_session_id ON sessions(provider_session_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_project_path ON sessions(project_path)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_forked_from ON sessions(forked_from_session_id)');
    // The due-message poll runs on a timer; without this it table-scans.
    db.exec('CREATE INDEX IF NOT EXISTS idx_scheduled_messages_due ON scheduled_messages(status, scheduled_for)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_scheduled_messages_session ON scheduled_messages(session_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_is_archived ON sessions(isArchived)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_projects_is_starred ON projects(isStarred)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_projects_is_archived ON projects(isArchived)');

    db.exec('DROP INDEX IF EXISTS idx_session_names_lookup');
    db.exec('DROP INDEX IF EXISTS idx_sessions_workspace_path');
    db.exec('DROP INDEX IF EXISTS idx_workspace_original_paths_is_starred');
    db.exec('DROP INDEX IF EXISTS idx_workspace_original_paths_workspace_id');

    if (tableExists(db, 'workspace_original_paths')) {
      console.log('Running migration: Dropping legacy workspace_original_paths table');
      db.exec('DROP TABLE workspace_original_paths');
    }

    db.exec(LAST_SCANNED_AT_SQL);
    console.log('Database migrations completed successfully');
  } catch (error: any) {
    console.error('Error running migrations:', error.message);
    throw error;
  }
};
