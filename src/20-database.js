
const ALLOWED_PRAGMA_TABLES = new Set(['accounts', 'sessions', 'records', 'backups', 'sync_log', 'blobs', 'telegram_links', 'telegram_link_codes', 'ai_usage', 'audit_logs', 'settings', 'sync_meta']);
async function tableColumns(env, table) {
  const t = String(table || '').trim();
  if (!ALLOWED_PRAGMA_TABLES.has(t)) throw new Error('Invalid table name for PRAGMA table_info');
  const res = await env.DB.prepare(`PRAGMA table_info(${t})`).all();
  return (res.results || []).map((r) => r.name);
}
async function ensureSchema(env) {
  if (env && env.DB && _schemaReadyDbs.has(env.DB)) return;
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS accounts (
          id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'user', password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
          password_iterations INTEGER NOT NULL DEFAULT 100000, must_change_password INTEGER NOT NULL DEFAULT 1,
          disabled INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_login_at TEXT)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, account_id TEXT NOT NULL,
          created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_seen_at TEXT NOT NULL)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS telegram_links (
          chat_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, telegram_user_id TEXT NOT NULL DEFAULT '',
          telegram_username TEXT NOT NULL DEFAULT '', linked_at TEXT NOT NULL)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS link_codes (
          code_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires_at TEXT NOT NULL,
          used_at TEXT, created_at TEXT NOT NULL)`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS login_attempts (
          attempt_key TEXT NOT NULL, attempted_at TEXT NOT NULL, success INTEGER NOT NULL DEFAULT 0)`),
      ]);

      const recordCols = await tableColumns(env, 'records');
      if (!recordCols.length) {
        await env.DB.prepare(`CREATE TABLE records (
          account_id TEXT NOT NULL, store TEXT NOT NULL, id TEXT NOT NULL,
          audit_id TEXT NOT NULL DEFAULT '', data TEXT NOT NULL,
          updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (account_id, store, id))`).run();
      } else if (!recordCols.includes('account_id')) {
        await env.DB.batch([
          env.DB.prepare(`CREATE TABLE IF NOT EXISTS records_new (
            account_id TEXT NOT NULL, store TEXT NOT NULL, id TEXT NOT NULL,
            audit_id TEXT NOT NULL DEFAULT '', data TEXT NOT NULL,
            updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (account_id, store, id))`),
          env.DB.prepare(`INSERT OR IGNORE INTO records_new
            (account_id, store, id, audit_id, data, updated_at, deleted)
            SELECT 'legacy', store, id, COALESCE(audit_id, ''), data, updated_at, COALESCE(deleted, 0) FROM records`),
          env.DB.prepare('DROP TABLE records'),
          env.DB.prepare('ALTER TABLE records_new RENAME TO records'),
        ]);
      }

      const backupCols = await tableColumns(env, 'backups');
      if (!backupCols.length) {
        await env.DB.prepare(`CREATE TABLE backups (
          id TEXT PRIMARY KEY, account_id TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 4,
          checksum_sha256 TEXT NOT NULL, record_count INTEGER NOT NULL DEFAULT 0,
          r2_key TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`).run();
      } else if (!backupCols.includes('account_id')) {
        await env.DB.prepare("ALTER TABLE backups ADD COLUMN account_id TEXT NOT NULL DEFAULT 'legacy'").run();
      }

      const logCols = await tableColumns(env, 'sync_log');
      if (!logCols.length) {
        await env.DB.prepare(`CREATE TABLE sync_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL DEFAULT 'legacy',
          action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`).run();
      } else if (!logCols.includes('account_id')) {
        await env.DB.prepare("ALTER TABLE sync_log ADD COLUMN account_id TEXT NOT NULL DEFAULT 'legacy'").run();
      }

      await env.DB.batch([
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_account_store_updated ON records(account_id, store, updated_at)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_account_audit ON records(account_id, audit_id, deleted)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_backups_account_created ON backups(account_id, created_at)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_telegram_links_account ON telegram_links(account_id)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_login_attempts_key_time ON login_attempts(attempt_key, attempted_at)'),
      ]);
  await pruneOldOperationalLogs(env);
  if (env && env.DB) _schemaReadyDbs.add(env.DB);
}
async function pruneOldOperationalLogs(env) {
  try {
    const loginCutoff = new Date(Date.now() - 7 * 86400000).toISOString();
    const logCutoff = new Date(Date.now() - 30 * 86400000).toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM login_attempts WHERE attempted_at < ?').bind(loginCutoff),
      env.DB.prepare('DELETE FROM sync_log WHERE created_at < ?').bind(logCutoff),
    ]);
  } catch (_) {}
}

async function writeLog(env, accountId, action, detail) {
  try {
    await env.DB.prepare('INSERT INTO sync_log (account_id, action, detail, created_at) VALUES (?, ?, ?, ?)')
      .bind(String(accountId || 'legacy'), String(action), String(detail || '').slice(0, 500), nowISO()).run();
  } catch (_) {}
}
