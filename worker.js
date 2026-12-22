// Repo: CarotHeooo/auditpro-api | File: worker.js
// AuditPro Backend v1.4: dong bo D1/R2 cho app AuditPro + dieu khien qua Telegram.
// Bien Cloudflare can dat dang Secret: AUTH_TOKEN, TELEGRAM_BOT_TOKEN,
// TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET. Bien tuy chon: ALLOWED_ORIGIN, APP_URL.
// KHONG ghi token vao file nay (repo public).

const VERSION = '1.4';
const STORES = [
  'audits', 'findings', 'documents', 'logs', 'risk_universe',
  'annual_plan', 'reviews', 'samples', 'rcm', 'procedures',
  'employees', 'cases', 'library'
];
const STORE_SET = new Set(STORES);
const MAX_BODY_BYTES = 25 * 1024 * 1024;
const CLOSED_STATUSES = new Set(['Đã khắc phục', 'Đã đóng', 'Hoàn thành', 'closed']);
let schemaPromise = null;

function nowISO() { return new Date().toISOString(); }
function uid(prefix) {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}
function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGIN || 'https://carotheooo.github.io').trim().replace(/\/+$/, '');
  const isLocal = origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:');
  return {
    'Access-Control-Allow-Origin': (origin === allowed || isLocal) ? origin : allowed,
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}
function jsonResp(data, status, request, env) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(request, env) }
  });
}
async function readJson(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY_BYTES) throw new Error('Dữ liệu gửi lên quá lớn (tối đa 25MB).');
  const text = await request.text();
  if (!text) return {};
  if (text.length > MAX_BODY_BYTES) throw new Error('Dữ liệu gửi lên quá lớn (tối đa 25MB).');
  try { return JSON.parse(text); } catch (_) { throw new Error('Dữ liệu JSON không hợp lệ.'); }
}
function timingSafeEqual(a, b) {
  const x = String(a || ''), y = String(b || '');
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x.charCodeAt(i % Math.max(x.length, 1)) || 0) ^ (y.charCodeAt(i % Math.max(y.length, 1)) || 0);
  return diff === 0 && x.length > 0;
}
function isAuthorized(request, env) {
  const expected = String(env.AUTH_TOKEN || '').trim();
  if (!expected) return false;
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return timingSafeEqual(token, expected);
}
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
function parseData(row) {
  try { return JSON.parse(row.data); } catch (_) { return null; }
}
function auditIdOf(data, item) {
  return String((data && (data.audit_id || data.auditId)) || (item && item.audit_id) || '');
}

/* ---------------- D1 schema (tuong thich ban cu va ban co account_id) ---------------- */
async function tableColumns(env, table) {
  const res = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
  return (res.results || []).map((r) => r.name);
}
function ensureSchema(env) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS records (
          store TEXT NOT NULL, id TEXT NOT NULL, audit_id TEXT NOT NULL DEFAULT '',
          data TEXT NOT NULL, updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (store, id))`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS backups (
          id TEXT PRIMARY KEY, created_at TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 4,
          note TEXT NOT NULL DEFAULT '', record_count INTEGER NOT NULL DEFAULT 0,
          checksum_sha256 TEXT NOT NULL DEFAULT '', data TEXT)`)
      ]);
      const recordCols = await tableColumns(env, 'records');
      const backupCols = await tableColumns(env, 'backups');
      await env.DB.batch([
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_updated ON records(updated_at)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_store_audit ON records(store, audit_id)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_backups_created ON backups(created_at)')
      ]);
      return {
        recordsHasAccount: recordCols.includes('account_id'),
        backupCols: new Set(backupCols)
      };
    })().catch((err) => { schemaPromise = null; throw err; });
  }
  return schemaPromise;
}
function accountWhere(schema) { return schema.recordsHasAccount ? " AND account_id = 'legacy'" : ''; }

async function upsertRecord(env, schema, store, id, data, updatedAt, deleted) {
  const auditId = auditIdOf(data, null);
  const values = schema.recordsHasAccount
    ? ['legacy', store, id, auditId, JSON.stringify(data), updatedAt, deleted ? 1 : 0]
    : [store, id, auditId, JSON.stringify(data), updatedAt, deleted ? 1 : 0];
  const cols = schema.recordsHasAccount
    ? '(account_id, store, id, audit_id, data, updated_at, deleted)'
    : '(store, id, audit_id, data, updated_at, deleted)';
  const conflict = schema.recordsHasAccount ? '(account_id, store, id)' : '(store, id)';
  const sql = `INSERT INTO records ${cols} VALUES (${values.map(() => '?').join(',')})
    ON CONFLICT${conflict} DO UPDATE SET audit_id = excluded.audit_id, data = excluded.data,
    updated_at = excluded.updated_at, deleted = excluded.deleted
    WHERE excluded.updated_at >= records.updated_at`;
  return env.DB.prepare(sql).bind(...values);
}
async function listRecords(env, schema, store, limit) {
  const res = await env.DB.prepare(
    `SELECT data, updated_at FROM records WHERE store = ? AND deleted = 0${accountWhere(schema)}
     ORDER BY updated_at DESC LIMIT ?`
  ).bind(store, limit || 50).all();
  return (res.results || []).map(parseData).filter(Boolean);
}
async function getRecord(env, schema, store, id) {
  const row = await env.DB.prepare(
    `SELECT data, updated_at FROM records WHERE store = ? AND id = ? AND deleted = 0${accountWhere(schema)}`
  ).bind(store, id).first();
  return row ? parseData(row) : null;
}
async function createRecord(env, schema, store, data) {
  const now = nowISO();
  const rec = { ...data, updated_at: now };
  const stmt = await upsertRecord(env, schema, store, String(rec.id), rec, now, false);
  await stmt.run();
  return rec;
}

/* ---------------- Backup ---------------- */
async function createBackup(env, schema, dataObj, note, schemaVersion) {
  const clean = {};
  let recordCount = 0;
  for (const store of STORES) {
    clean[store] = Array.isArray(dataObj && dataObj[store]) ? dataObj[store] : [];
    recordCount += clean[store].length;
  }
  const id = uid('bk');
  const createdAt = nowISO();
  const json = JSON.stringify(clean);
  const checksum = await sha256Hex(json);
  const r2Key = `backups/legacy/${id}.json`;
  if (schema.backupCols.has('r2_key')) {
    await env.FILES.put(r2Key, json, { httpMetadata: { contentType: 'application/json; charset=utf-8' } });
  }
  const values = {
    id, account_id: 'legacy', created_at: createdAt,
    schema_version: Number(schemaVersion) || 4,
    note: String(note || '').slice(0, 200), record_count: recordCount,
    checksum_sha256: checksum, data: json, r2_key: r2Key
  };
  const cols = Object.keys(values).filter((c) => schema.backupCols.has(c));
  await env.DB.prepare(
    `INSERT INTO backups (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
  ).bind(...cols.map((c) => values[c])).run();
  return { id, created_at: createdAt, record_count: recordCount, checksum_sha256: checksum };
}
async function listBackups(env, schema) {
  const where = schema.backupCols.has('account_id') ? " WHERE account_id = 'legacy'" : '';
  const res = await env.DB.prepare(
    `SELECT * FROM backups${where} ORDER BY created_at DESC LIMIT 50`
  ).all();
  return (res.results || []).map((b) => ({
    id: b.id, created_at: b.created_at, schema_version: b.schema_version,
    note: b.note || '', record_count: Number(b.record_count) || 0,
    checksum_sha256: b.checksum_sha256 || ''
  }));
}

/* ---------------- Telegram ---------------- */
function tgConfigured(env) {
  return Boolean(String(env.TELEGRAM_BOT_TOKEN || '').trim() && String(env.TELEGRAM_CHAT_ID || '').trim());
}
async function tg(env, method, payload) {
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) throw new Error('Chưa cấu hình TELEGRAM_BOT_TOKEN.');
  const resp = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data || data.ok !== true) {
    throw new Error('Telegram lỗi: ' + ((data && data.description) || ('HTTP ' + resp.status)));
  }
  return data.result;
}
function btn(text, data) { return { text, callback_data: data }; }
function appUrl(env) { return String(env.APP_URL || 'https://carotheooo.github.io/Kiemtoan/').trim(); }
function menuKeyboard(env) {
  return { inline_keyboard: [
    [btn('📊 Tổng quan', 'overview'), btn('📋 Cuộc kiểm toán', 'list:audits')],
    [btn('🔎 Phát hiện', 'list:findings'), btn('📄 Chứng từ', 'list:documents')],
    [btn('💾 Sao lưu', 'list:backups'), btn('🧾 Nhật ký', 'list:logs')],
    [btn('➕ Tạo phát hiện', 'hint:finding'), btn('📝 Ghi chú', 'hint:note')],
    [{ text: '🌐 Mở AuditPro', url: appUrl(env) }]
  ] };
}
async function sendText(env, chatId, text, keyboard) {
  const payload = { chat_id: chatId, text: String(text).slice(0, 4000), disable_web_page_preview: true };
  if (keyboard) payload.reply_markup = keyboard;
  return tg(env, 'sendMessage', payload);
}
async function showScreen(env, chatId, messageId, text, keyboard) {
  if (messageId) {
    try {
      const payload = { chat_id: chatId, message_id: messageId, text: String(text).slice(0, 4000), disable_web_page_preview: true };
      if (keyboard) payload.reply_markup = keyboard;
      return await tg(env, 'editMessageText', payload);
    } catch (_) { /* tin nhan cu khong sua duoc thi gui moi */ }
  }
  return sendText(env, chatId, text, keyboard);
}
function pickField(rec, keys) {
  for (const k of keys) {
    const v = rec ? rec[k] : null;
    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}
function recordTitle(rec) {
  return pickField(rec, ['title', 'name', 'doc_number', 'vendor', 'ten', 'tieu_de', 'code', 'subject', 'content', 'noi_dung']) || String(rec.id || '(không tên)');
}
function shortText(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}
const STORE_LABELS = {
  audits: '📋 Cuộc kiểm toán', findings: '🔎 Phát hiện',
  documents: '📄 Chứng từ', logs: '🧾 Nhật ký'
};
async function overviewScreen(env, schema) {
  const res = await env.DB.prepare(
    `SELECT store, COUNT(*) AS c FROM records WHERE deleted = 0${accountWhere(schema)} GROUP BY store`
  ).all();
  const counts = {};
  for (const r of res.results || []) counts[r.store] = Number(r.c) || 0;
  const findings = await listRecords(env, schema, 'findings', 1000);
  const open = findings.filter((f) => !CLOSED_STATUSES.has(String(f.status || ''))).length;
  const backups = await listBackups(env, schema);
  const last = await env.DB.prepare(
    `SELECT MAX(updated_at) AS m FROM records WHERE 1 = 1${accountWhere(schema)}`
  ).first();
  const lines = [
    '📊 TỔNG QUAN AUDITPRO',
    `• Cuộc kiểm toán: ${counts.audits || 0}`,
    `• Phát hiện: ${counts.findings || 0} (đang mở: ${open})`,
    `• Chứng từ: ${counts.documents || 0}`,
    `• Nhật ký: ${counts.logs || 0}`,
    `• Bản sao lưu Cloud: ${backups.length}`,
    backups.length ? `• Sao lưu gần nhất: ${String(backups[0].created_at || '').slice(0, 19).replace('T', ' ')}` : '• Chưa có bản sao lưu Cloud',
    last && last.m ? `• Đồng bộ gần nhất: ${String(last.m).slice(0, 19).replace('T', ' ')}` : '• Chưa có dữ liệu đồng bộ. Vào app bấm Push trước.'
  ];
  return { text: lines.join('\n'), keyboard: { inline_keyboard: [
    [btn('📋 Cuộc kiểm toán', 'list:audits'), btn('🔎 Phát hiện', 'list:findings')],
    [btn('📄 Chứng từ', 'list:documents'), btn('💾 Sao lưu', 'list:backups')],
    [btn('🏠 Menu', 'menu')]
  ] } };
}
async function listScreen(env, schema, store) {
  if (store === 'backups') {
    const backups = await listBackups(env, schema);
    const lines = ['💾 SAO LƯU CLOUD'];
    if (!backups.length) lines.push('Chưa có bản sao lưu nào.');
    backups.slice(0, 8).forEach((b, i) => {
      lines.push(`${i + 1}. ${String(b.created_at || '').slice(0, 19).replace('T', ' ')} • ${b.record_count} bản ghi${b.note ? ' • ' + shortText(b.note, 40) : ''}`);
    });
    return { text: lines.join('\n'), keyboard: { inline_keyboard: [
      [btn('➕ Tạo sao lưu từ dữ liệu Cloud', 'backup:create')],
      [btn('🏠 Menu', 'menu')]
    ] } };
  }
  const rows = await listRecords(env, schema, store, 10);
  const lines = [STORE_LABELS[store] || store];
  if (!rows.length) lines.push('Chưa có dữ liệu. Vào app bấm Push để đẩy lên Cloud.');
  rows.forEach((r, i) => {
    const extra = store === 'findings' ? ` [${r.risk || 'Chưa rõ'} • ${r.status || 'Chưa rõ'}]` : '';
    lines.push(`${i + 1}. ${shortText(recordTitle(r), 70)}${extra}`);
  });
  const keyboard = { inline_keyboard: rows.map((r, i) => [
    btn(`${i + 1}. ${shortText(recordTitle(r), 42)}`, `detail|${store}|${r.id}`)
  ]) };
  keyboard.inline_keyboard.push([btn('🏠 Menu', 'menu')]);
  return { text: lines.join('\n'), keyboard };
}
function detailScreen(store, rec) {
  const fields = [
    ['Mã cuộc kiểm toán', ['code']],
    ['Trạng thái', ['status', 'trang_thai']],
    ['Mức rủi ro', ['risk', 'muc_do']],
    ['Số chứng từ', ['doc_number']],
    ['Nhà cung cấp', ['vendor']],
    ['Ngày chứng từ', ['doc_date']],
    ['Số tiền', ['total', 'amount']],
    ['Hiện trạng', ['condition']],
    ['Ảnh hưởng', ['effect']],
    ['Phạm vi', ['scope']],
    ['Mục tiêu', ['objective']],
    ['Người phụ trách', ['owner']],
    ['Hạn xử lý', ['due_date']],
    ['Khuyến nghị', ['recommendation']],
    ['File R2', ['r2_key', 'file_key']]
  ];
  const lines = [`${STORE_LABELS[store] || store}`, recordTitle(rec), `Mã: ${rec.id}`];
  for (const [label, keys] of fields) {
    const v = pickField(rec, keys);
    if (v) lines.push(`• ${label}: ${shortText(v, 300)}`);
  }
  const desc = pickField(rec, ['desc', 'description', 'mo_ta', 'detail', 'chi_tiet', 'content', 'noi_dung', 'notes', 'caption']);
  if (desc && desc !== recordTitle(rec)) lines.push('', shortText(desc, 1200));
  const rows = [];
  if (store === 'findings') {
    rows.push([btn('🟡 Mở', `fs:o:${rec.id}`), btn('🔵 Đang xử lý', `fs:p:${rec.id}`), btn('✅ Đã khắc phục', `fs:d:${rec.id}`)]);
  }
  if (store === 'audits') rows.push([btn('🔎 Phát hiện của cuộc này', `auditfindings:${rec.id}`)]);
  rows.push([btn('⬅️ Danh sách', `list:${store}`), btn('🏠 Menu', 'menu')]);
  return { text: lines.join('\n'), keyboard: { inline_keyboard: rows } };
}
async function createFinding(env, schema, title) {
  const clean = String(title || '').trim().slice(0, 300);
  if (!clean) throw new Error('Thiếu nội dung phát hiện.');
  return createRecord(env, schema, 'findings', {
    id: uid('fn'), audit_id: '', title: clean, name: clean,
    status: 'Mở', trang_thai: 'Mở', risk: 'Trung bình', condition: clean,
    source: 'telegram', created_at: nowISO().slice(0, 10)
  });
}
async function createNote(env, schema, text) {
  const clean = String(text || '').trim().slice(0, 1000);
  if (!clean) throw new Error('Thiếu nội dung ghi chú.');
  return createRecord(env, schema, 'logs', {
    id: uid('log'), title: shortText(clean, 80), content: clean,
    source: 'telegram', created_at: nowISO()
  });
}
async function updateFindingStatus(env, schema, id, code) {
  const labels = { o: 'Mở', p: 'Đang xử lý', d: 'Đã khắc phục' };
  const rec = await getRecord(env, schema, 'findings', id);
  if (!rec) throw new Error('Không tìm thấy phát hiện này trên Cloud.');
  rec.status = labels[code] || 'Mở';
  rec.trang_thai = rec.status;
  const now = nowISO();
  rec.updated_at = now;
  const stmt = await upsertRecord(env, schema, 'findings', String(rec.id), rec, now, false);
  await stmt.run();
  return rec;
}
function safeFileName(name) {
  return String(name || 'file').replace(/[^\w.\-]+/g, '_').slice(0, 100) || 'file';
}
async function handleTelegramFile(env, schema, chatId, msg) {
  let fileId = '', rawName = '', mime = 'application/octet-stream';
  if (Array.isArray(msg.photo) && msg.photo.length) {
    fileId = msg.photo[msg.photo.length - 1].file_id;
    rawName = `anh_telegram_${Date.now()}.jpg`;
    mime = 'image/jpeg';
  } else if (msg.document) {
    fileId = msg.document.file_id;
    rawName = msg.document.file_name || `tai_lieu_${Date.now()}`;
    mime = msg.document.mime_type || mime;
  } else if (msg.video) {
    fileId = msg.video.file_id; rawName = msg.video.file_name || `video_${Date.now()}.mp4`; mime = msg.video.mime_type || 'video/mp4';
  } else if (msg.voice) {
    fileId = msg.voice.file_id; rawName = `ghi_am_${Date.now()}.ogg`; mime = msg.voice.mime_type || 'audio/ogg';
  } else if (msg.audio) {
    fileId = msg.audio.file_id; rawName = msg.audio.file_name || `am_thanh_${Date.now()}.mp3`; mime = msg.audio.mime_type || 'audio/mpeg';
  }
  if (!fileId) return false;
  const info = await tg(env, 'getFile', { file_id: fileId });
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const resp = await fetch(`https://api.telegram.org/file/bot${token}/${info.file_path}`);
  if (!resp.ok) throw new Error('Không tải được file từ Telegram (HTTP ' + resp.status + ').');
  const buf = await resp.arrayBuffer();
  const now = nowISO();
  const key = `evidence/telegram/${now.slice(0, 10)}/${uid('tg')}-${safeFileName(rawName)}`;
  await env.FILES.put(key, buf, { httpMetadata: { contentType: mime } });
  const caption = String(msg.caption || '').trim().slice(0, 500);
  await createRecord(env, schema, 'documents', {
    id: uid('doc'), audit_id: '', title: rawName, name: rawName,
    r2_key: key, file_key: key, caption, source: 'telegram', size: buf.byteLength,
    doc_type: 'Bằng chứng Telegram', doc_number: rawName, vendor: 'Telegram',
    doc_date: now.slice(0, 10), total: 0, notes: caption, has_signature: 'Chưa rõ',
    created_at: now
  });
  await sendText(env, chatId,
    `✅ Đã lưu bằng chứng lên Cloud.\n• File: ${rawName}\n• Dung lượng: ${Math.round(buf.byteLength / 1024)} KB\nVào app bấm Pull để kéo về máy.`,
    { inline_keyboard: [[btn('📄 Chứng từ', 'list:documents')], [btn('🏠 Menu', 'menu')]] });
  return true;
}
async function handleCallback(env, schema, chatId, messageId, data) {
  if (data === 'menu') {
    return showScreen(env, chatId, messageId, '🤖 AUDITPRO\nChọn chức năng bên dưới, hoặc gửi ảnh/tài liệu vào đây để lưu bằng chứng lên Cloud.', menuKeyboard(env));
  }
  if (data === 'overview') {
    const s = await overviewScreen(env, schema);
    return showScreen(env, chatId, messageId, s.text, s.keyboard);
  }
  if (data.startsWith('list:')) {
    const s = await listScreen(env, schema, data.slice(5));
    return showScreen(env, chatId, messageId, s.text, s.keyboard);
  }
  if (data.startsWith('detail|')) {
    const parts = data.split('|');
    const store = parts[1], id = parts.slice(2).join('|');
    const rec = await getRecord(env, schema, store, id);
    if (!rec) return showScreen(env, chatId, messageId, 'Không tìm thấy bản ghi này trên Cloud.', menuKeyboard(env));
    const s = detailScreen(store, rec);
    return showScreen(env, chatId, messageId, s.text, s.keyboard);
  }
  if (data.startsWith('auditfindings:')) {
    const auditId = data.slice('auditfindings:'.length);
    const all = await listRecords(env, schema, 'findings', 200);
    const rows = all.filter((f) => String(f.audit_id || f.auditId || '') === auditId).slice(0, 10);
    const lines = ['🔎 Phát hiện của cuộc kiểm toán này'];
    if (!rows.length) lines.push('Chưa có phát hiện nào gắn với cuộc này trên Cloud.');
    rows.forEach((r, i) => lines.push(`${i + 1}. ${shortText(recordTitle(r), 70)} [${r.risk || 'Chưa rõ'} • ${r.status || 'Chưa rõ'}]`));
    const keyboard = { inline_keyboard: rows.map((r, i) => [btn(`${i + 1}. ${shortText(recordTitle(r), 42)}`, `detail|findings|${r.id}`)]) };
    keyboard.inline_keyboard.push([btn('⬅️ Cuộc kiểm toán', 'list:audits'), btn('🏠 Menu', 'menu')]);
    return showScreen(env, chatId, messageId, lines.join('\n'), keyboard);
  }
  if (data.startsWith('fs:')) {
    const parts = data.split(':');
    const rec = await updateFindingStatus(env, schema, parts.slice(2).join(':'), parts[1]);
    const s = detailScreen('findings', rec);
    return showScreen(env, chatId, messageId, `✅ Đã đổi trạng thái thành: ${rec.status}\nVào app bấm Pull để cập nhật.\n\n${s.text}`, s.keyboard);
  }
  if (data === 'backup:create') {
    const dataObj = {};
    for (const store of STORES) dataObj[store] = await listRecords(env, schema, store, 10000);
    const b = await createBackup(env, schema, dataObj, 'Tạo từ Telegram', 4);
    const s = await listScreen(env, schema, 'backups');
    return showScreen(env, chatId, messageId, `✅ Đã tạo sao lưu ${b.id} gồm ${b.record_count} bản ghi.\n\n${s.text}`, s.keyboard);
  }
  if (data === 'hint:finding') {
    return showScreen(env, chatId, messageId, '➕ Tạo phát hiện bằng cách gõ:\n/taophathien Nội dung phát hiện\n\nVí dụ: /taophathien Hóa đơn thiếu chữ ký phê duyệt', menuKeyboard(env));
  }
  if (data === 'hint:note') {
    return showScreen(env, chatId, messageId, '📝 Ghi chú bằng cách gõ:\n/ghichu Nội dung ghi chú', menuKeyboard(env));
  }
  return showScreen(env, chatId, messageId, 'Chức năng này chưa có. Bấm Menu để chọn lại.', menuKeyboard(env));
}
async function handleTelegramUpdate(env, schema, update) {
  const msg = update.message || update.edited_message || null;
  const cb = update.callback_query || null;
  const chatId = cb ? cb.message.chat.id : (msg && msg.chat ? msg.chat.id : null);
  if (chatId === null || chatId === undefined) return;
  const configuredChat = String(env.TELEGRAM_CHAT_ID || '').trim();
  if (!configuredChat) {
    await sendText(env, chatId, `Chưa cấu hình TELEGRAM_CHAT_ID.\nChat ID của cuộc trò chuyện này là: ${chatId}\nĐặt giá trị này vào Secret TELEGRAM_CHAT_ID trên Cloudflare rồi gõ /menu.`);
    return;
  }
  if (String(chatId) !== configuredChat) return; // chat la: bo qua im lang
  if (cb) {
    try { await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id }); } catch (_) {}
    await handleCallback(env, schema, chatId, cb.message.message_id, String(cb.data || ''));
    return;
  }
  if (!msg) return;
  if (await handleTelegramFile(env, schema, chatId, msg)) return;
  const text = String(msg.text || '').trim();
  if (!text) return;
  const firstSpace = text.indexOf(' ');
  const rawCmd = (firstSpace === -1 ? text : text.slice(0, firstSpace)).toLowerCase();
  const cmd = rawCmd.split('@')[0];
  const arg = firstSpace === -1 ? '' : text.slice(firstSpace + 1).trim();
  if (cmd === '/start' || cmd === '/menu' || cmd === '/help') {
    await sendText(env, chatId,
      '🤖 AUDITPRO\nChọn chức năng bên dưới, hoặc gửi ảnh/tài liệu vào đây để lưu bằng chứng lên Cloud.\n\nLệnh nhanh:\n/tongquan\n/cuockiemtoan\n/phathien\n/chungtu\n/taophathien Nội dung\n/ghichu Nội dung',
      menuKeyboard(env));
  } else if (cmd === '/setup') {
    await tg(env, 'setMyCommands', { commands: [
      { command: 'menu', description: 'Menu AuditPro' },
      { command: 'tongquan', description: 'Tổng quan dữ liệu Cloud' },
      { command: 'cuockiemtoan', description: 'Danh sách cuộc kiểm toán' },
      { command: 'phathien', description: 'Danh sách phát hiện' },
      { command: 'chungtu', description: 'Danh sách chứng từ' },
      { command: 'taophathien', description: 'Tạo phát hiện mới' },
      { command: 'ghichu', description: 'Thêm ghi chú' }
    ] });
    await sendText(env, chatId, '✅ Đã cài menu lệnh cho bot. Gõ /menu để dùng.', menuKeyboard(env));
  } else if (cmd === '/tongquan') {
    const s = await overviewScreen(env, schema);
    await sendText(env, chatId, s.text, s.keyboard);
  } else if (cmd === '/cuockiemtoan' || cmd === '/audits') {
    const s = await listScreen(env, schema, 'audits');
    await sendText(env, chatId, s.text, s.keyboard);
  } else if (cmd === '/phathien' || cmd === '/findings') {
    const s = await listScreen(env, schema, 'findings');
    await sendText(env, chatId, s.text, s.keyboard);
  } else if (cmd === '/chungtu' || cmd === '/tailieu' || cmd === '/documents') {
    const s = await listScreen(env, schema, 'documents');
    await sendText(env, chatId, s.text, s.keyboard);
  } else if (cmd === '/saoluu' || cmd === '/backup') {
    const s = await listScreen(env, schema, 'backups');
    await sendText(env, chatId, s.text, s.keyboard);
  } else if (cmd === '/taophathien') {
    if (!arg) {
      await sendText(env, chatId, 'Gõ theo mẫu:\n/taophathien Nội dung phát hiện', menuKeyboard(env));
    } else {
      const rec = await createFinding(env, schema, arg);
      await sendText(env, chatId, `✅ Đã tạo phát hiện (trạng thái: Mở).\n${rec.title}\nVào app bấm Pull để kéo về máy.`,
        { inline_keyboard: [[btn('🔎 Phát hiện', 'list:findings')], [btn('🏠 Menu', 'menu')]] });
    }
  } else if (cmd === '/ghichu') {
    if (!arg) {
      await sendText(env, chatId, 'Gõ theo mẫu:\n/ghichu Nội dung ghi chú', menuKeyboard(env));
    } else {
      await createNote(env, schema, arg);
      await sendText(env, chatId, '✅ Đã lưu ghi chú lên Cloud. Vào app bấm Pull để kéo về máy.', menuKeyboard(env));
    }
  } else {
    await sendText(env, chatId, 'Tôi chưa hiểu lệnh này. Gõ /menu để xem chức năng, hoặc gửi ảnh/tài liệu để lưu bằng chứng.', menuKeyboard(env));
  }
}

/* ---------------- API ---------------- */
function base64ToBytes(b64) {
  const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders(request, env) });
      }
      if (path === '/health' && request.method === 'GET') {
        return jsonResp({
          ok: true, service: 'auditpro-backend', version: VERSION,
          stores: STORES.length, telegram: tgConfigured(env), time: nowISO()
        }, 200, request, env);
      }
      if (path === '/telegram/webhook' && request.method === 'POST') {
        const secret = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
        if (secret && !timingSafeEqual(request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '', secret)) {
          return jsonResp({ ok: false, error: 'Sai webhook secret.' }, 401, request, env);
        }
        const update = await readJson(request);
        try {
          const schema = await ensureSchema(env);
          await handleTelegramUpdate(env, schema, update);
        } catch (err) {
          const chatId = String(env.TELEGRAM_CHAT_ID || '').trim();
          if (chatId && env.TELEGRAM_BOT_TOKEN) {
            try { await sendText(env, chatId, '⚠️ Lỗi xử lý: ' + (err && err.message ? err.message : String(err))); } catch (_) {}
          }
        }
        return jsonResp({ ok: true }, 200, request, env);
      }
      if (!path.startsWith('/api/')) {
        return jsonResp({ ok: false, error: 'Endpoint không tồn tại.' }, 404, request, env);
      }
      if (!String(env.AUTH_TOKEN || '').trim()) {
        return jsonResp({ ok: false, error: 'Worker chưa cấu hình AUTH_TOKEN.' }, 500, request, env);
      }
      if (!isAuthorized(request, env)) {
        return jsonResp({ ok: false, error: 'Sai hoặc thiếu AUTH_TOKEN.' }, 401, request, env);
      }
      const schema = await ensureSchema(env);

      if (path === '/api/telegram/set-webhook' && request.method === 'POST') {
        const body = await readJson(request);
        const webhookUrl = String(body.url || `${url.origin}/telegram/webhook`).trim();
        const payload = { url: webhookUrl, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false };
        const secret = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
        if (secret) payload.secret_token = secret;
        const result = await tg(env, 'setWebhook', payload);
        return jsonResp({ ok: true, webhook_url: webhookUrl, result }, 200, request, env);
      }
      if (path === '/api/telegram/info' && request.method === 'GET') {
        const me = await tg(env, 'getMe', {});
        const info = await tg(env, 'getWebhookInfo', {});
        return jsonResp({ ok: true, bot: me.username || '', has_chat_id: Boolean(String(env.TELEGRAM_CHAT_ID || '').trim()), webhook: info }, 200, request, env);
      }
      if (path === '/api/telegram/test' && request.method === 'POST') {
        if (!tgConfigured(env)) return jsonResp({ ok: false, error: 'Chưa cấu hình TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID.' }, 400, request, env);
        await sendText(env, String(env.TELEGRAM_CHAT_ID).trim(), '✅ AuditPro kết nối Telegram thành công. Gõ /menu để dùng.', menuKeyboard(env));
        return jsonResp({ ok: true }, 200, request, env);
      }
      if (path === '/api/telegram' && request.method === 'POST') {
        if (!tgConfigured(env)) return jsonResp({ ok: false, error: 'Chưa cấu hình TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID.' }, 400, request, env);
        const body = await readJson(request);
        const text = String(body.text || body.message || [body.title, body.body].filter(Boolean).join('\n') || '').trim();
        if (!text) return jsonResp({ ok: false, error: 'Thiếu nội dung text.' }, 400, request, env);
        await sendText(env, String(env.TELEGRAM_CHAT_ID).trim(), text.slice(0, 4000), null);
        return jsonResp({ ok: true }, 200, request, env);
      }
      if (path === '/api/sync/push' && request.method === 'POST') {
        const body = await readJson(request);
        const items = Array.isArray(body.items) ? body.items : [];
        if (items.length > 500) return jsonResp({ ok: false, error: 'Mỗi lượt Push tối đa 500 bản ghi.' }, 400, request, env);
        const stmts = [];
        for (const item of items) {
          if (!item || !STORE_SET.has(item.store) || !item.id || !item.data || typeof item.data !== 'object') continue;
          stmts.push(await upsertRecord(
            env, schema, item.store, String(item.id), item.data,
            String(item.updated_at || item.data.updated_at || nowISO()),
            Boolean(item.deleted || item.data._deleted)
          ));
        }
        if (stmts.length) await env.DB.batch(stmts);
        return jsonResp({ ok: true, upserted: stmts.length, server_time: nowISO() }, 200, request, env);
      }
      if (path === '/api/sync/pull' && request.method === 'GET') {
        const since = String(url.searchParams.get('since') || '1970-01-01T00:00:00.000Z');
        const res = await env.DB.prepare(
          `SELECT store, id, data, updated_at, deleted FROM records
           WHERE updated_at > ?${accountWhere(schema)} ORDER BY updated_at ASC LIMIT 5000`
        ).bind(since).all();
        const items = [];
        for (const row of res.results || []) {
          const data = parseData(row);
          if (!data) continue;
          items.push({ store: row.store, id: row.id, data, updated_at: row.updated_at, deleted: Boolean(row.deleted) });
        }
        const serverTime = items.length ? items[items.length - 1].updated_at
          : (since.startsWith('1970-') ? nowISO() : since);
        return jsonResp({ ok: true, items, server_time: serverTime }, 200, request, env);
      }
      if (path === '/api/backup' && request.method === 'POST') {
        const body = await readJson(request);
        if (!body.data || typeof body.data !== 'object') {
          return jsonResp({ ok: false, error: 'Thiếu dữ liệu sao lưu.' }, 400, request, env);
        }
        const b = await createBackup(env, schema, body.data, body.note, body.schema_version);
        return jsonResp({ ok: true, ...b }, 200, request, env);
      }
      if (path === '/api/backups' && request.method === 'GET') {
        return jsonResp({ ok: true, backups: await listBackups(env, schema) }, 200, request, env);
      }
      if (path.startsWith('/api/backup/') && request.method === 'GET') {
        const id = decodeURIComponent(path.slice('/api/backup/'.length));
        const row = await env.DB.prepare('SELECT * FROM backups WHERE id = ?').bind(id).first();
        if (!row) return jsonResp({ ok: false, error: 'Không tìm thấy bản sao lưu.' }, 404, request, env);
        let dataText = row.data || '';
        if (!dataText && row.r2_key) {
          const obj = await env.FILES.get(row.r2_key);
          if (obj) dataText = await obj.text();
        }
        if (!dataText) return jsonResp({ ok: false, error: 'Bản sao lưu không có dữ liệu.' }, 404, request, env);
        let data;
        try { data = JSON.parse(dataText); } catch (_) {
          return jsonResp({ ok: false, error: 'Dữ liệu sao lưu bị hỏng.' }, 500, request, env);
        }
        return jsonResp({
          ok: true, id: row.id, created_at: row.created_at,
          record_count: Number(row.record_count) || 0,
          checksum_sha256: row.checksum_sha256 || '', data
        }, 200, request, env);
      }
      if (path === '/api/files/upload' && request.method === 'POST') {
        const body = await readJson(request);
        const name = safeFileName(body.name || 'evidence_file');
        const contentType = String(body.contentType || body.content_type || 'application/octet-stream');
        if (!body.base64) return jsonResp({ ok: false, error: 'Thiếu dữ liệu file (base64).' }, 400, request, env);
        const bytes = base64ToBytes(body.base64);
        const key = `evidence/${nowISO().slice(0, 10)}/${uid('file')}-${name}`;
        await env.FILES.put(key, bytes, { httpMetadata: { contentType } });
        return jsonResp({ ok: true, key, name, size: bytes.byteLength }, 200, request, env);
      }
      if (path.startsWith('/api/files/') && request.method === 'GET') {
        const key = decodeURIComponent(path.slice('/api/files/'.length));
        if (!key || key.includes('..')) return jsonResp({ ok: false, error: 'Khóa file không hợp lệ.' }, 400, request, env);
        const obj = await env.FILES.get(key);
        if (!obj) return jsonResp({ ok: false, error: 'Không tìm thấy file.' }, 404, request, env);
        const ct = (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream';
        return new Response(obj.body, {
          status: 200,
          headers: { 'Content-Type': ct, ...corsHeaders(request, env) }
        });
      }
      return jsonResp({ ok: false, error: 'Endpoint không tồn tại.' }, 404, request, env);
    } catch (err) {
      return jsonResp({ ok: false, error: 'Lỗi server: ' + (err && err.message ? err.message : String(err)) }, 500, request, env);
    }
  }
};
