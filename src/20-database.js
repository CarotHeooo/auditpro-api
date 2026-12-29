
const ALLOWED_PRAGMA_TABLES = new Set(['accounts', 'sessions', 'records', 'backups', 'sync_log', 'blobs', 'telegram_links', 'telegram_link_codes', 'ai_usage', 'audit_logs', 'settings', 'sync_meta', 'cloud_files']);
async function tableColumns(env, table) {
  const t = String(table || '').trim();
  if (!ALLOWED_PRAGMA_TABLES.has(t)) throw new Error('Invalid table name for PRAGMA table_info');
  const res = await env.DB.prepare(`PRAGMA table_info(${t})`).all();
  return (res.results || []).map((r) => r.name);
}
async function ensureSchema(env) {
  if (env && env.DB && _schemaReadyDbs.has(env.DB)) return;
      await env.DB.batch([
        env.DB.prepare('CREATE TABLE IF NOT EXISTS sync_clock(account_id TEXT PRIMARY KEY, stamp TEXT NOT NULL)'),
        env.DB.prepare('CREATE TABLE IF NOT EXISTS telegram_updates (id TEXT PRIMARY KEY, received TEXT NOT NULL)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS telegram_updates_time ON telegram_updates(received)'),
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
      if (!backupCols.includes('delete_started')) {
        try {
          await env.DB.prepare('ALTER TABLE backups ADD COLUMN delete_started INTEGER NOT NULL DEFAULT 0').run();
        } catch (err) {
          // Concurrent Worker cold starts may have already migrated this table.
          if (!(await tableColumns(env,'backups')).includes('delete_started')) throw err;
        }
      }

      const logCols = await tableColumns(env, 'sync_log');
      if (!logCols.length) {
        await env.DB.prepare(`CREATE TABLE sync_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL DEFAULT 'legacy',
          action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`).run();
      } else if (!logCols.includes('account_id')) {
        await env.DB.prepare("ALTER TABLE sync_log ADD COLUMN account_id TEXT NOT NULL DEFAULT 'legacy'").run();
      }

      const cloudFileCols = await tableColumns(env, 'cloud_files');
      if (!cloudFileCols.length) {
        await env.DB.prepare(`CREATE TABLE cloud_files (
          key TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          name TEXT NOT NULL,
          content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
          category TEXT NOT NULL DEFAULT 'evidence',
          sha256 TEXT NOT NULL,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          ref_count INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL)`).run();
      }
      await env.DB.batch([
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_cloud_files_account_sha ON cloud_files(account_id, sha256)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_cloud_files_account_cat ON cloud_files(account_id, category)'),
      ]);

      await env.DB.batch([
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_cursor ON records(account_id, updated_at, store, id)'),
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
      env.DB.prepare('DELETE FROM telegram_updates WHERE received < ?').bind(loginCutoff),
      env.DB.prepare('DELETE FROM login_attempts WHERE attempted_at < ?').bind(loginCutoff),
      env.DB.prepare('DELETE FROM sync_log WHERE created_at < ?').bind(logCutoff),
    ]);
  } catch (_) { console.warn('[AuditPro] dbCleanup'); }
}

async function writeLog(env, accountId, action, detail) {
  try {
    await env.DB.prepare('INSERT INTO sync_log (account_id, action, detail, created_at) VALUES (?, ?, ?, ?)')
      .bind(String(accountId || 'legacy'), String(action), String(detail || '').slice(0, 500), nowISO()).run();
  } catch (_) { console.warn('[AuditPro] logWrite'); }
}

// ---------- Cloud Storage Quota, SHA-256 & Dedup (v2.4.21) ----------
async function sha256BytesHex(bin) {
  const bytes = bin instanceof Uint8Array ? bin : new Uint8Array(bin || 0);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function classifyR2Category(key, ext) {
  const k = String(key || '').toLowerCase();
  const e = String(ext || '').toLowerCase();
  if (k.startsWith('journals/') || k.startsWith('backups/') || k.includes('accounting-pro/') || /(?:^|[/_])accounting_[\w-]+\.json$/i.test(k)) return 'backup';
  if (['.pdf', '.xlsx', '.xls', '.csv', '.xml', '.doc', '.docx', '.txt', '.json'].includes(e)) return 'docs';
  return 'evidence';
}

function storageLevel(pct) {
  const p = Number(pct) || 0;
  if (p >= R2_HARD_STOP_PCT) return 'block95';
  if (p >= R2_WARN_85_PCT) return 'warn85';
  if (p >= R2_WARN_70_PCT) return 'warn70';
  return 'ok';
}

async function computeStorageUsage(env, accountId) {
  let evidenceBytes = 0;
  let docsBytes = 0;
  let backupBytes = 0;
  let fileCount = 0;
  let dedupSavedBytes = 0;
  let seenFromMeta = new Set();
  try {
    const cf = await env.DB.prepare(
      'SELECT key, category, size_bytes, ref_count FROM cloud_files WHERE account_id = ?'
    ).bind(accountId).all();
    for (const r of (cf.results || [])) {
      const sz = Number(r.size_bytes) || 0;
      const rc = Math.max(1, Number(r.ref_count) || 1);
      seenFromMeta.add(String(r.key));
      fileCount++;
      if (rc > 1) dedupSavedBytes += sz * (rc - 1);
      if (r.category === 'backup') backupBytes += sz;
      else if (r.category === 'docs') docsBytes += sz;
      else evidenceBytes += sz;
    }
  } catch (_) { console.warn('[AuditPro] storageEstimate'); }
  let incomplete=false;
  // Include legacy R2 objects uploaded before cloud_files tracking (bounded scan)
  for (const prefix of [`evidence/${accountId}/`, `backups/${accountId}/`, `journals/${accountId}/`]) {
    let cursor;
    let pages = 0;
    do {
      const listed = await env.FILES.list({ prefix, limit: 1000, cursor });
      for (const obj of (listed && Array.isArray(listed.objects) ? listed.objects : [])) {
        const k = String(obj.key || '');
        if (seenFromMeta.has(k)) continue;
        const sz = Number(obj.size) || 0;
        const dot = k.lastIndexOf('.');
        const cat = classifyR2Category(k, dot >= 0 ? k.slice(dot) : '');
        fileCount++;
        if (cat === 'backup') backupBytes += sz;
        else if (cat === 'docs') docsBytes += sz;
        else evidenceBytes += sz;
      }
      cursor = listed && listed.truncated ? listed.cursor : undefined;
      pages++;
      if(listed?.truncated && !cursor) incomplete=true;
    } while (cursor && pages < 40);
    if(cursor) incomplete=true;
  }
  const totalR2 = evidenceBytes + docsBytes + backupBytes;
  const r2Pct = Math.round((totalR2 / R2_QUOTA_BYTES) * 1000) / 10;

  let recCount = 0;
  let bakCount = 0;
  let approxD1Bytes = 0;
  try {
    const rc = await env.DB.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0) AS b FROM records WHERE account_id = ?').bind(accountId).first();
    recCount = Number(rc && rc.c) || 0;
    approxD1Bytes += Number(rc && rc.b) || 0;
    const bc = await env.DB.prepare('SELECT COUNT(*) AS c FROM backups WHERE delete_started=0 AND account_id = ?').bind(accountId).first();
    bakCount = Number(bc && bc.c) || 0;
    approxD1Bytes += bakCount * 512;
  } catch (err) { console.error('D1 usage unavailable'); throw err; }
  const d1Pct = Math.round((approxD1Bytes / D1_QUOTA_BYTES) * 1000) / 10;

  return {
    r2: {
      total_bytes: totalR2,
      quota_bytes: R2_QUOTA_BYTES,
      pct: r2Pct,
      level: storageLevel(r2Pct),
      evidence_bytes: evidenceBytes,
      evidence_quota_bytes: R2_CAT_EVIDENCE_BYTES,
      docs_bytes: docsBytes,
      docs_quota_bytes: R2_CAT_DOCS_BYTES,
      backup_bytes: backupBytes,
      backup_quota_bytes: R2_CAT_BACKUP_BYTES,
      count: fileCount, incomplete,
      dedup_saved_bytes: dedupSavedBytes,
      upload_blocked: r2Pct >= R2_HARD_STOP_PCT,
    },
    d1: {
      records_count: recCount,
      backups_count: bakCount,
      approx_bytes: approxD1Bytes,
      quota_bytes: D1_QUOTA_BYTES,
      pct: d1Pct,
      level: storageLevel(d1Pct),
    },
    warnings: [
      incomplete ? 'Chưa kiểm kê hết R2. Dung lượng hiển thị chỉ là mức tối thiểu.' : '',
      r2Pct >= R2_HARD_STOP_PCT ? `R2 đã đạt ${r2Pct}% (≥95%) — tạm khóa tải lên mới để giữ gói $0.` :
      r2Pct >= R2_WARN_85_PCT ? `Cảnh báo: R2 đã dùng ${r2Pct}% (≥85%). Nên dọn bớt bản sao lưu cũ.` :
      r2Pct >= R2_WARN_70_PCT ? `Lưu ý: R2 đã dùng ${r2Pct}% (≥70%).` : '',
      d1Pct >= R2_WARN_85_PCT ? `Cảnh báo: D1 đã dùng ~${d1Pct}% hạn mức 500 MB/DB.` :
      d1Pct >= R2_WARN_70_PCT ? `Lưu ý: D1 đã dùng ~${d1Pct}% hạn mức 500 MB/DB.` : '',
    ].filter(Boolean),
  };
}

// Count the whole bound bucket, including legacy files and Telegram, without exposing keys.
async function bucketInventory(env){
  let bytes=0,cursor;
  for(let page=0;page<40;page++){
    const part=await env.FILES.list({limit:1000,cursor});
    for(const file of part.objects){
      if(!Number.isSafeInteger(file.size)||file.size<0)throw Error('Không đọc được dung lượng R2.');
      bytes+=file.size;
    }
    if(!part.truncated)return bytes;
    if(!part.cursor||part.cursor===cursor)break;
    cursor=part.cursor;
  }
  throw Error('Chưa kiểm kê đủ dung lượng R2.');
}
// Reserve before listing: another upload is either still reserved or already visible in R2.
// A completed upload can be counted twice briefly, which is safer than overbooking.
async function guardedBucketPut(env,key,data,opts){
  const bytes=typeof data==='string'?new TextEncoder().encode(data).length:data.byteLength;
  if(!Number.isSafeInteger(bytes)||bytes<1)throw Error('Tệp rỗng hoặc không rõ dung lượng.');
  const id=crypto.randomUUID(),now=Date.now();
  const sql=q=>env.DB.prepare(q);
  await sql('CREATE TABLE IF NOT EXISTS r2_inflight (id TEXT PRIMARY KEY, bytes INTEGER NOT NULL, expires INTEGER NOT NULL)').run();
  await sql('DELETE FROM r2_inflight WHERE expires < ?').bind(now).run();
  await sql('INSERT INTO r2_inflight(id,bytes,expires) VALUES (?,?,?)').bind(id,bytes,now+900000).run();
  try{
    const pending=await sql('SELECT SUM(bytes) AS total FROM r2_inflight').first();
    if(!Number.isSafeInteger(pending?.total)||pending.total<bytes)throw Error('Không xác minh được dung lượng đang ghi.');
    const current=await bucketInventory(env);
    if(current+pending.total>Math.floor(R2_QUOTA_BYTES*R2_HARD_STOP_PCT/100)){
      throw Object.assign(Error('Chạm ngưỡng 95% kho R2 dùng chung. Chưa lưu tệp mới.'),{code:'STORAGE_QUOTA_95'});
    }
    if(Date.now()-now>600000)throw Error('Phiên giữ chỗ R2 quá hạn.');
    const out=await env.FILES.put(key,data,opts);
    if(key.startsWith('backups/')&&typeof data==='string'){
      const check=await env.FILES.get(key);
      if(!check||await check.text()!==data)throw Error('Không xác minh được bản sao lưu trên R2.');
    }
    return out;
  }finally{
    try{await sql('DELETE FROM r2_inflight WHERE id=?').bind(id).run();}catch(_){/* expires automatically on next cleanup */}
  }
}

function syncClockStatement(env,account){
  return env.DB.prepare(`INSERT INTO sync_clock(account_id,stamp)
          VALUES(?,max(?,coalesce((SELECT strftime('%Y-%m-%dT%H:%M:%fZ',max(updated_at),'+0.001 seconds')
            FROM records WHERE account_id=?),'')))
          ON CONFLICT(account_id) DO UPDATE SET stamp=max(excluded.stamp,
            strftime('%Y-%m-%dT%H:%M:%fZ',sync_clock.stamp,'+0.001 seconds')) RETURNING stamp`)
          .bind(account.id,nowISO(),account.id);
}
function registerFile(env,account,key,name,contentType,cat,sha256,size,nowIso){
  return env.DB.prepare(
          `INSERT INTO cloud_files (key, account_id, name, content_type, category, sha256, size_bytes, ref_count, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, 1, ?, ?
           WHERE NOT EXISTS (SELECT 1 FROM cloud_files WHERE account_id=? AND sha256=?)`
        ).bind(key, account.id, name, contentType, cat, sha256, size, nowIso, nowIso,account.id,sha256);
}
