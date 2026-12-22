// Repo: CarotHeooo/auditpro-api  |  File: worker.js (thay file cu tren GitHub)
// Cloudflare Workers Builds noi repo nay se tu deploy. KHONG sua code tren Cloudflare.
// KHONG ghi token vao file nay / wrangler.toml (repo Public).
// Bien tren Cloudflare: AUTH_TOKEN, ALLOWED_ORIGIN, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
// TELEGRAM_WEBHOOK_SECRET: tuy chon, nen co.
// AuditPro Backend — Cloudflare Worker + D1 (SQLite) + R2 + Telegram Bot
// Giai đoạn 1: Sao lưu đám mây an toàn, đồng bộ 13 store & lưu file bằng chứng.
// Telegram: thông báo backup/sync/upload + lệnh /health /backups /stats /id
// Secrets cần đặt trên Cloudflare (KHÔNG ghi token vào code):
//   AUTH_TOKEN, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET
// LƯU Ý: Gọi Gemini API tiếp tục đi qua Vercel gemini-relay sẵn có (tránh lỗi vùng Cloudflare).

const ALLOWED_STORES = new Set([
  'audits', 'findings', 'documents', 'logs', 'risk_universe',
  'annual_plan', 'reviews', 'samples', 'rcm', 'employees',
  'cases', 'library', 'procedures'
]);

const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25MB

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGIN || 'https://carotheooo.github.io').trim().replace(/\/+$/, '');
  const isLocal = origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:');
  const allowOrigin = (origin === allowed || isLocal) ? origin : allowed;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function jsonResp(data, status, request, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(request, env) },
  });
}

function timingSafeEqualStr(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

function isAuthorized(request, env) {
  const expected = (env.AUTH_TOKEN || '').trim();
  if (!expected) return false;
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return timingSafeEqualStr(token, expected);
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeFileName(name) {
  return String(name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function writeLog(env, action, detail) {
  try {
    await env.DB.prepare('INSERT INTO sync_log (action, detail, created_at) VALUES (?, ?, ?)')
      .bind(String(action), String(detail || '').slice(0, 500), new Date().toISOString()).run();
  } catch (_) {}
}

// ---------- Telegram: thao tac AuditPro bang menu nut bam ----------
function appUrl(env) {
  return (env.APP_URL || 'https://carotheooo.github.io/Kiemtoan/').trim();
}

async function tgApi(env, method, payload) {
  const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return { ok: false, description: 'Thiếu TELEGRAM_BOT_TOKEN' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    return await res.json().catch(() => ({ ok: res.ok }));
  } catch (err) {
    return { ok: false, description: err && err.message ? err.message : String(err) };
  }
}

async function sendTelegramTo(env, chatId, text, replyMarkup) {
  if (!chatId) return false;
  const payload = {
    chat_id: String(chatId),
    text: String(text).slice(0, 4096),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  const data = await tgApi(env, 'sendMessage', payload);
  return Boolean(data && data.ok);
}

async function editTelegramTo(env, chatId, messageId, text, replyMarkup) {
  if (!messageId) return sendTelegramTo(env, chatId, text, replyMarkup);
  const payload = {
    chat_id: String(chatId),
    message_id: messageId,
    text: String(text).slice(0, 4096),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  const data = await tgApi(env, 'editMessageText', payload);
  if (data && data.ok) return true;
  if (data && String(data.description || '').includes('message is not modified')) return true;
  return sendTelegramTo(env, chatId, text, replyMarkup);
}

async function sendTelegram(env, text) {
  const chatId = (env.TELEGRAM_CHAT_ID || '').trim();
  if (!chatId) return false;
  return sendTelegramTo(env, chatId, text);
}

function notify(ctx, env, text) {
  const p = sendTelegram(env, text);
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
}

function btn(text, callbackData) { return { text, callback_data: callbackData }; }
function menuRow() { return [btn('🏠 Menu', 'menu')]; }
function cbData(s) { return new TextEncoder().encode(s).length <= 64 ? s : 'toolong'; }
function shortText(s, n) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  const max = n || 48;
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}
function parseRecordData(row) {
  try { const d = JSON.parse((row && row.data) || '{}'); return d && typeof d === 'object' ? d : {}; }
  catch (_) { return {}; }
}
function pickField(obj, keys) {
  for (const k of keys) {
    const v = obj ? obj[k] : '';
    if ((typeof v === 'string' && v.trim()) || typeof v === 'number') return String(v).trim();
  }
  return '';
}
function recordTitle(row, data) {
  return pickField(data, ['title', 'name', 'ten', 'tieu_de', 'audit_name', 'ten_cuoc_kiem_toan',
    'subject', 'code', 'ma', 'ma_cuoc', 'description', 'mo_ta', 'content', 'noi_dung', 'note', 'ghi_chu']) || String(row.id);
}
function recordStatus(data) {
  return pickField(data, ['status', 'trang_thai', 'state', 'tinh_trang']);
}

const TG_STORE_CODE = { audits: 'a', findings: 'f', documents: 'd' };
const TG_CODE_STORE = { a: 'audits', f: 'findings', d: 'documents' };
const TG_STORE_LABEL = {
  audits: '🗂 Cuộc kiểm toán', findings: '⚠️ Phát hiện', documents: '📁 Tài liệu',
};

function mainKeyboard(env, chatType) {
  const rows = [];
  if (!chatType || chatType === 'private') {
    rows.push([{ text: '📱 Mở AuditPro trong Telegram', web_app: { url: appUrl(env) } }]);
  }
  rows.push([btn('📊 Tổng quan', 'overview'), btn('🗂 Cuộc kiểm toán', 'audits')]);
  rows.push([btn('⚠️ Phát hiện', 'findings'), btn('📁 Tài liệu', 'documents')]);
  rows.push([btn('💾 Sao lưu', 'backups'), btn('🔄 Nhật ký đồng bộ', 'logs')]);
  rows.push([btn('🔎 Tìm kiếm', 'search_help'), btn('❓ Hướng dẫn', 'help')]);
  return { inline_keyboard: rows };
}

function menuScreen(env, chatType) {
  return {
    text: '🤖 <b>AuditPro trên Telegram</b>\nBấm nút để thao tác. Dữ liệu lấy từ bản đã đồng bộ lên Cloudflare.\n\nNhắn thẳng từ khóa để tìm kiếm, gửi ảnh/file để lưu bằng chứng, hoặc gõ /help.',
    keyboard: mainKeyboard(env, chatType),
  };
}

function helpScreen(env, chatType) {
  return {
    text: [
      '❓ <b>Cách thao tác</b>',
      '/menu — menu nút bấm',
      '/app — mở AuditPro trong Telegram',
      '/tongquan — số liệu tổng quan',
      '/kiemtoan — danh sách cuộc kiểm toán',
      '/phathien — danh sách phát hiện',
      '/tailieu — tài liệu, bằng chứng',
      '/tim <b>từ khóa</b> — tìm mọi dữ liệu, hoặc nhắn thẳng từ khóa',
      '/taophathien <b>nội dung</b> — tạo phát hiện nhanh',
      '/ghichu <b>nội dung</b> — lưu ghi chú nhanh',
      '/backup — xem bản sao lưu',
      '/taobackup — tạo backup từ dữ liệu đã đồng bộ',
      '/log — nhật ký đồng bộ',
      '/setup — gắn nút AuditPro cạnh ô nhập tin nhắn',
      '',
      'Gửi ảnh hoặc file vào đây để lưu bằng chứng lên R2.',
      'Thay đổi trên Telegram sẽ về app khi app đồng bộ kéo dữ liệu.',
    ].join('\n'),
    keyboard: mainKeyboard(env, chatType),
  };
}

async function overviewScreen(env) {
  const res = await env.DB.prepare(
    'SELECT store, COUNT(*) AS c FROM records WHERE deleted = 0 GROUP BY store').all();
  const counts = {};
  let total = 0;
  for (const r of (res.results || [])) { counts[r.store] = r.c; total += r.c; }
  const b = await env.DB.prepare('SELECT COUNT(*) AS c FROM backups').first();
  const last = await env.DB.prepare(
    'SELECT id, created_at FROM backups ORDER BY created_at DESC LIMIT 1').first();
  return {
    text: [
      '📊 <b>Tổng quan AuditPro</b>',
      `🗂 Cuộc kiểm toán: <b>${counts.audits || 0}</b>`,
      `⚠️ Phát hiện: <b>${counts.findings || 0}</b>`,
      `📁 Tài liệu: <b>${counts.documents || 0}</b>`,
      `🧾 Tổng bản ghi đã đồng bộ: <b>${total}</b>`,
      `💾 Backup: <b>${b ? b.c : 0}</b> bản`,
      last ? `Backup cuối: <code>${esc(last.id)}</code>\n${esc(last.created_at)}` : 'Chưa có backup nào.',
    ].join('\n'),
    keyboard: { inline_keyboard: [
      [btn('🗂 Cuộc kiểm toán', 'audits'), btn('⚠️ Phát hiện', 'findings')],
      [btn('💾 Sao lưu', 'backups'), btn('🔄 Nhật ký', 'logs')],
      menuRow(),
    ] },
  };
}

async function statsScreen(env) {
  const res = await env.DB.prepare(
    'SELECT store, COUNT(*) AS c FROM records WHERE deleted = 0 GROUP BY store ORDER BY store').all();
  const rows = res.results || [];
  return {
    text: rows.length
      ? '📊 <b>Bản ghi theo store</b>\n' + rows.map((x) => `• ${esc(x.store)}: <b>${x.c}</b>`).join('\n')
      : 'Chưa có bản ghi đồng bộ nào.',
    keyboard: { inline_keyboard: [menuRow()] },
  };
}

async function listScreen(env, store, auditId) {
  let res;
  if (auditId) {
    res = await env.DB.prepare(
      'SELECT id, audit_id, data, updated_at FROM records WHERE store = ? AND audit_id = ? AND deleted = 0 ORDER BY updated_at DESC LIMIT 10'
    ).bind(store, auditId).all();
  } else {
    res = await env.DB.prepare(
      'SELECT id, audit_id, data, updated_at FROM records WHERE store = ? AND deleted = 0 ORDER BY updated_at DESC LIMIT 10'
    ).bind(store).all();
  }
  const rows = res.results || [];
  const label = TG_STORE_LABEL[store] || store;
  if (!rows.length) {
    return {
      text: `${label}\n\nChưa có dữ liệu đã đồng bộ. Mở app và đồng bộ lên trước.`,
      keyboard: { inline_keyboard: [menuRow()] },
    };
  }
  const lines = [`${label} <b>gần nhất</b>`, 'Bấm một mục để xem chi tiết.'];
  const buttons = [];
  rows.forEach((row, i) => {
    const data = parseRecordData(row);
    const title = recordTitle(row, data);
    const status = recordStatus(data);
    lines.push(`${i + 1}. <b>${esc(shortText(title, 80))}</b>${status ? ' — ' + esc(status) : ''}`);
    buttons.push([btn(`${i + 1}. ${shortText(title, 42)}`, cbData(`v:${TG_STORE_CODE[store]}:${row.id}`))]);
  });
  buttons.push(menuRow());
  return { text: lines.join('\n'), keyboard: { inline_keyboard: buttons } };
}

async function detailScreen(env, store, id, chatType, prefix) {
  const row = await env.DB.prepare(
    'SELECT store, id, audit_id, data, updated_at FROM records WHERE store = ? AND id = ? AND deleted = 0'
  ).bind(store, id).first();
  if (!row) {
    return { text: 'Không tìm thấy mục này, có thể đã bị xóa hoặc chưa đồng bộ.',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const data = parseRecordData(row);
  const lines = [];
  if (prefix) lines.push(prefix, '');
  lines.push(`${TG_STORE_LABEL[store] || store}`);
  lines.push(`<b>${esc(shortText(recordTitle(row, data), 160))}</b>`);
  lines.push(`Mã: <code>${esc(row.id)}</code>`);
  const fields = [
    ['Trạng thái', ['status', 'trang_thai', 'state', 'tinh_trang']],
    ['Mức độ', ['risk', 'risk_level', 'muc_do', 'severity', 'priority', 'uu_tien']],
    ['Đơn vị / phòng ban', ['department', 'phong_ban', 'don_vi', 'unit']],
    ['Người phụ trách', ['owner', 'nguoi_phu_trach', 'assignee', 'auditor', 'kiem_toan_vien']],
    ['Ngày bắt đầu', ['start_date', 'ngay_bat_dau', 'from_date']],
    ['Ngày kết thúc', ['end_date', 'ngay_ket_thuc', 'to_date']],
    ['Hạn xử lý', ['due_date', 'deadline', 'han_xu_ly', 'han_hoan_thanh']],
    ['Mô tả', ['description', 'mo_ta', 'detail', 'chi_tiet', 'content', 'noi_dung']],
    ['Khuyến nghị', ['recommendation', 'khuyen_nghi', 'action', 'bien_phap']],
    ['File R2', ['r2_key', 'file_key', 'key']],
  ];
  for (const [label, keys] of fields) {
    const v = pickField(data, keys);
    if (v && v !== recordTitle(row, data)) lines.push(`${label}: ${esc(shortText(v, 500))}`);
  }
  if (row.audit_id) lines.push(`Cuộc kiểm toán: <code>${esc(row.audit_id)}</code>`);
  lines.push(`Cập nhật: ${esc(row.updated_at || '')}`);

  const buttons = [];
  if (store === 'audits') {
    const rel = await env.DB.prepare(
      'SELECT store, COUNT(*) AS c FROM records WHERE audit_id = ? AND deleted = 0 GROUP BY store'
    ).bind(row.id).all();
    const counts = {};
    for (const r of (rel.results || [])) counts[r.store] = r.c;
    lines.push('', `Liên quan: ⚠️ ${counts.findings || 0} phát hiện · 📁 ${counts.documents || 0} tài liệu · 🧪 ${counts.samples || 0} mẫu`);
    buttons.push([btn('⚠️ Phát hiện của cuộc này', cbData(`af:${row.id}`))]);
    buttons.push([btn('⬅ Danh sách kiểm toán', 'audits')]);
  }
  if (store === 'findings') {
    buttons.push([
      btn('🔓 Mở', cbData(`fs:o:${row.id}`)),
      btn('🛠 Đang xử lý', cbData(`fs:p:${row.id}`)),
      btn('✅ Hoàn thành', cbData(`fs:d:${row.id}`)),
    ]);
    buttons.push([btn('⬅ Danh sách phát hiện', 'findings')]);
  }
  if (store === 'documents') buttons.push([btn('⬅ Danh sách tài liệu', 'documents')]);
  if (!chatType || chatType === 'private') {
    buttons.push([{ text: '📱 Mở AuditPro', web_app: { url: appUrl(env) } }]);
  }
  buttons.push(menuRow());
  return { text: lines.join('\n'), keyboard: { inline_keyboard: buttons } };
}

async function backupsScreen(env, prefix) {
  const res = await env.DB.prepare(
    'SELECT id, record_count, note, created_at FROM backups ORDER BY created_at DESC LIMIT 8').all();
  const rows = res.results || [];
  const lines = [];
  if (prefix) lines.push(prefix, '');
  lines.push('💾 <b>Bản sao lưu</b>');
  if (!rows.length) lines.push('Chưa có backup nào.');
  for (const x of rows) {
    lines.push(`• <code>${esc(x.id)}</code> — ${x.record_count} bản ghi`);
    lines.push(`  ${esc(x.created_at)}${x.note ? ' · ' + esc(shortText(x.note, 60)) : ''}`);
  }
  return {
    text: lines.join('\n'),
    keyboard: { inline_keyboard: [
      [btn('➕ Tạo backup ngay', 'backup_now')],
      menuRow(),
    ] },
  };
}

async function logsScreen(env) {
  let rows = [];
  try {
    const res = await env.DB.prepare(
      'SELECT action, detail, created_at FROM sync_log ORDER BY created_at DESC LIMIT 10').all();
    rows = res.results || [];
  } catch (_) { rows = []; }
  return {
    text: rows.length
      ? '🔄 <b>Nhật ký đồng bộ gần nhất</b>\n' + rows.map((x) =>
          `• <b>${esc(x.action)}</b> ${esc(shortText(x.detail || '', 90))}\n  ${esc(x.created_at)}`).join('\n')
      : 'Chưa có nhật ký đồng bộ.',
    keyboard: { inline_keyboard: [[btn('📊 Tổng quan', 'overview')], menuRow()] },
  };
}

async function searchScreen(env, keyword) {
  const kw = String(keyword || '').trim().slice(0, 100);
  if (kw.length < 2) {
    return { text: '🔎 Gõ /tim kèm từ khóa, ví dụ:\n<code>/tim thuế</code>\nHoặc nhắn thẳng từ khóa vào đây.',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const like = '%' + kw.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
  const res = await env.DB.prepare(
    "SELECT store, id, audit_id, data, updated_at FROM records WHERE deleted = 0 AND data LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 15"
  ).bind(like).all();
  const rows = res.results || [];
  if (!rows.length) {
    return { text: `🔎 Không thấy dữ liệu chứa “${esc(kw)}” trong bản đã đồng bộ.`,
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const lines = [`🔎 <b>Kết quả cho “${esc(kw)}”</b>`];
  const buttons = [];
  rows.forEach((row, i) => {
    const data = parseRecordData(row);
    const title = recordTitle(row, data);
    lines.push(`${i + 1}. ${esc(TG_STORE_LABEL[row.store] || row.store)}: <b>${esc(shortText(title, 80))}</b>`);
    if (TG_STORE_CODE[row.store]) {
      buttons.push([btn(`${i + 1}. ${shortText(title, 42)}`,
        cbData(`v:${TG_STORE_CODE[row.store]}:${row.id}`))]);
    }
  });
  buttons.push(menuRow());
  return { text: lines.join('\n'), keyboard: { inline_keyboard: buttons } };
}

async function createRecord(env, store, data, auditId) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    'INSERT INTO records (store, id, audit_id, data, updated_at, deleted) VALUES (?, ?, ?, ?, ?, 0)'
  ).bind(store, String(data.id), String(auditId || ''), JSON.stringify(data), now).run();
  return now;
}

async function createFindingScreen(env, title, chatType) {
  const clean = String(title || '').trim().slice(0, 500);
  if (!clean) {
    return { text: '⚠️ Gõ /taophathien kèm nội dung, ví dụ:\n<code>/taophathien Thiếu biên bản đối chiếu kho</code>',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const now = new Date().toISOString();
  const id = `tgf_${Date.now()}`;
  await createRecord(env, 'findings', {
    id, title: clean, name: clean, status: 'Mới', trang_thai: 'Mới',
    source: 'telegram', created_at: now, updated_at: now,
  }, '');
  await writeLog(env, 'telegram_create_finding', `${id}: ${clean}`);
  return detailScreen(env, 'findings', id, chatType, '✅ Đã tạo phát hiện từ Telegram.');
}

async function createNoteScreen(env, text) {
  const clean = String(text || '').trim().slice(0, 1000);
  if (!clean) {
    return { text: '📝 Gõ /ghichu kèm nội dung cần lưu.',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const now = new Date().toISOString();
  const id = `tgn_${Date.now()}`;
  await createRecord(env, 'logs', {
    id, title: shortText(clean, 120), content: clean, noi_dung: clean,
    source: 'telegram', created_at: now, updated_at: now,
  }, '');
  await writeLog(env, 'telegram_create_note', clean);
  return { text: `✅ Đã lưu ghi chú.\n${esc(clean)}\n\nApp đồng bộ kéo dữ liệu sẽ nhận ghi chú này.`,
    keyboard: { inline_keyboard: [menuRow()] } };
}

async function updateFindingStatus(env, id, code, chatType) {
  const labels = { o: 'Mở', p: 'Đang xử lý', d: 'Hoàn thành' };
  const label = labels[code];
  if (!label) return menuScreen(env, chatType);
  const row = await env.DB.prepare(
    'SELECT store, id, audit_id, data, updated_at FROM records WHERE store = ? AND id = ? AND deleted = 0'
  ).bind('findings', id).first();
  if (!row) return detailScreen(env, 'findings', id, chatType);
  const data = parseRecordData(row);
  const now = new Date().toISOString();
  data.status = label;
  data.trang_thai = label;
  data.updated_at = now;
  await env.DB.prepare(
    'UPDATE records SET data = ?, updated_at = ? WHERE store = ? AND id = ?'
  ).bind(JSON.stringify(data), now, 'findings', id).run();
  await writeLog(env, 'telegram_finding_status', `${id}: ${label}`);
  return detailScreen(env, 'findings', id, chatType, `✅ Đã đổi trạng thái: <b>${esc(label)}</b>`);
}

async function createSnapshotBackup(env) {
  const res = await env.DB.prepare(
    'SELECT store, id, audit_id, data, updated_at FROM records WHERE deleted = 0 ORDER BY store, updated_at LIMIT 10000'
  ).all();
  const dataObj = {};
  ALLOWED_STORES.forEach((s) => { dataObj[s] = []; });
  let recordCount = 0;
  for (const row of (res.results || [])) {
    if (!dataObj[row.store]) continue;
    const data = parseRecordData(row);
    const obj = { id: row.id, ...data };
    if (row.audit_id && !obj.audit_id) obj.audit_id = row.audit_id;
    dataObj[row.store].push(obj);
    recordCount++;
  }
  const serialized = JSON.stringify(dataObj);
  const checksum = await sha256Hex(serialized);
  const now = new Date().toISOString();
  const id = `bk_${now.replace(/[^0-9]/g, '').slice(0, 14)}_${checksum.slice(0, 8)}`;
  const r2Key = `backups/${id}.json`;
  await env.FILES.put(r2Key, serialized, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });
  await env.DB.prepare(
    'INSERT INTO backups (id, schema_version, checksum_sha256, record_count, r2_key, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, 4, checksum, recordCount, r2Key, 'Tạo từ Telegram', now).run();
  await writeLog(env, 'telegram_backup_create', `${id}: ${recordCount} bản ghi`);
  return { id, recordCount, created_at: now };
}

async function handleTelegramFile(env, msg, chatId) {
  const doc = msg.document || null;
  const photos = Array.isArray(msg.photo) ? msg.photo : [];
  const photo = photos.length ? photos[photos.length - 1] : null;
  const fileId = doc ? doc.file_id : (photo ? photo.file_id : '');
  if (!fileId) return false;
  const fileSize = Number((doc && doc.file_size) || (photo && photo.file_size) || 0);
  if (fileSize > 20 * 1024 * 1024) {
    await sendTelegramTo(env, chatId, '❌ File trên 20MB, bot không tải trực tiếp được. Hãy tải bằng app.');
    return true;
  }
  const info = await tgApi(env, 'getFile', { file_id: fileId });
  const filePath = info && info.result && info.result.file_path;
  if (!info.ok || !filePath) {
    await sendTelegramTo(env, chatId, '❌ Không lấy được file từ Telegram: ' +
      esc((info && info.description) || 'lỗi không rõ'));
    return true;
  }
  const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
  const dl = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
  if (!dl.ok) {
    await sendTelegramTo(env, chatId, `❌ Tải file lỗi HTTP ${dl.status}.`);
    return true;
  }
  const buf = await dl.arrayBuffer();
  const caption = String(msg.caption || '').trim().slice(0, 500);
  const rawName = (doc && doc.file_name) || caption || 'bang-chung-telegram.jpg';
  let safeName = safeFileName(rawName);
  if (photo && !/\.[a-z0-9]+$/i.test(safeName)) safeName += '.jpg';
  const key = `evidence/telegram/${Date.now()}_${safeName}`;
  const contentType = (doc && doc.mime_type) || 'image/jpeg';
  await env.FILES.put(key, buf, { httpMetadata: { contentType } });
  const now = new Date().toISOString();
  const id = `tgdoc_${Date.now()}`;
  try {
    await createRecord(env, 'documents', {
      id, title: rawName, name: rawName, r2_key: key, file_key: key,
      caption, source: 'telegram', size: buf.byteLength,
      created_at: now, updated_at: now,
    }, '');
  } catch (_) {}
  await writeLog(env, 'telegram_file_upload', `${key} (${buf.byteLength} bytes)`);
  await sendTelegramTo(env, chatId,
    `✅ Đã lưu bằng chứng lên R2.\nFile: <b>${esc(shortText(rawName, 100))}</b>\nKey: <code>${esc(key)}</code>\n\nChưa gắn vào cuộc kiểm toán nào. App đồng bộ kéo dữ liệu sẽ nhận tài liệu này.`,
    { inline_keyboard: [[btn('📁 Tài liệu', 'documents')], menuRow()] });
  return true;
}

async function setupTelegram(env, chatId, chatType, origin) {
  const lines = ['⚙️ <b>Thiết lập bot</b>'];
  const payload = {
    url: `${origin}/telegram/webhook`,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
  };
  const secret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (secret) payload.secret_token = secret;
  const hook = await tgApi(env, 'setWebhook', payload);
  lines.push(`${hook.ok ? '✅' : '❌'} Webhook nhận lệnh và nút bấm`);
  if (!chatType || chatType === 'private') {
    const menu = await tgApi(env, 'setChatMenuButton', {
      chat_id: Number(chatId),
      menu_button: { type: 'web_app', text: 'AuditPro', web_app: { url: appUrl(env) } },
    });
    lines.push(`${menu.ok ? '✅' : '❌'} Nút AuditPro cạnh ô nhập tin nhắn`);
  }
  const cmds = await tgApi(env, 'setMyCommands', { commands: [
    { command: 'menu', description: 'Menu thao tác AuditPro' },
    { command: 'app', description: 'Mở AuditPro trong Telegram' },
    { command: 'tongquan', description: 'Tổng quan số liệu' },
    { command: 'kiemtoan', description: 'Danh sách cuộc kiểm toán' },
    { command: 'phathien', description: 'Danh sách phát hiện' },
    { command: 'tailieu', description: 'Tài liệu và bằng chứng' },
    { command: 'tim', description: 'Tìm kiếm dữ liệu' },
    { command: 'taophathien', description: 'Tạo phát hiện nhanh' },
    { command: 'ghichu', description: 'Lưu ghi chú nhanh' },
    { command: 'backup', description: 'Xem bản sao lưu' },
    { command: 'taobackup', description: 'Tạo backup ngay' },
    { command: 'log', description: 'Nhật ký đồng bộ' },
    { command: 'help', description: 'Hướng dẫn' },
  ] });
  lines.push(`${cmds.ok ? '✅' : '❌'} Danh sách lệnh khi gõ /`);
  lines.push('', 'Xong. Gõ /menu để thao tác.');
  return { text: lines.join('\n'), keyboard: mainKeyboard(env, chatType) };
}

async function routeTelegramCallback(env, data, chatType) {
  if (data === 'menu') return menuScreen(env, chatType);
  if (data === 'overview') return overviewScreen(env);
  if (data === 'audits') return listScreen(env, 'audits');
  if (data === 'findings') return listScreen(env, 'findings');
  if (data === 'documents') return listScreen(env, 'documents');
  if (data === 'backups') return backupsScreen(env);
  if (data === 'logs') return logsScreen(env);
  if (data === 'help') return helpScreen(env, chatType);
  if (data === 'search_help') return searchScreen(env, '');
  if (data === 'toolong') {
    return { text: 'Mã mục này quá dài cho nút bấm Telegram. Hãy mở AuditPro để xem mục đó.',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  if (data === 'backup_now') {
    const b = await createSnapshotBackup(env);
    return backupsScreen(env, `✅ Đã tạo backup <code>${esc(b.id)}</code> gồm ${b.recordCount} bản ghi.`);
  }
  if (data.startsWith('af:')) return listScreen(env, 'findings', data.slice(3));
  if (data.startsWith('fs:')) {
    const rest = data.slice(3);
    const sep = rest.indexOf(':');
    return updateFindingStatus(env, rest.slice(sep + 1), rest.slice(0, sep), chatType);
  }
  if (data.startsWith('v:')) {
    const rest = data.slice(2);
    const sep = rest.indexOf(':');
    const store = TG_CODE_STORE[rest.slice(0, sep)];
    if (store) return detailScreen(env, store, rest.slice(sep + 1), chatType);
  }
  return menuScreen(env, chatType);
}

async function handleTelegram(request, env) {
  const secret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (secret) {
    const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (!timingSafeEqualStr(got, secret)) return new Response('Forbidden', { status: 403 });
  }
  let update;
  try { update = await request.json(); } catch { return new Response('OK'); }
  const allowedChat = (env.TELEGRAM_CHAT_ID || '').trim();
  const origin = new URL(request.url).origin;

  // Bam nut inline
  if (update.callback_query) {
    const cq = update.callback_query;
    const cqMsg = cq.message || {};
    const chatId = cqMsg.chat ? String(cqMsg.chat.id) : '';
    const chatType = cqMsg.chat ? cqMsg.chat.type : '';
    if (!chatId) {
      await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
      return new Response('OK');
    }
    if (!allowedChat || chatId !== allowedChat) {
      await tgApi(env, 'answerCallbackQuery', {
        callback_query_id: cq.id, text: 'Chat này chưa được cấp quyền.', show_alert: true,
      });
      return new Response('OK');
    }
    await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
    try {
      const screen = await routeTelegramCallback(env, String(cq.data || ''), chatType);
      await editTelegramTo(env, chatId, cqMsg.message_id, screen.text, screen.keyboard);
    } catch (err) {
      await sendTelegramTo(env, chatId, '❌ Lỗi: ' + esc(err && err.message ? err.message : String(err)));
    }
    return new Response('OK');
  }

  const msg = update.message;
  if (!msg || !msg.chat) return new Response('OK');
  const chatId = String(msg.chat.id);
  const chatType = msg.chat.type || '';
  const text = String(msg.text || '').trim();
  const firstToken = (text.split(/\s+/)[0] || '');
  const cmd = firstToken.startsWith('/') ? firstToken.split('@')[0].toLowerCase() : '';
  const arg = text.slice(firstToken.length).trim();

  if (cmd === '/id') {
    await sendTelegramTo(env, chatId, `Chat ID của bạn: <code>${esc(chatId)}</code>\nDán vào biến <b>TELEGRAM_CHAT_ID</b> trên Cloudflare rồi Deploy lại.`);
    return new Response('OK');
  }
  if (!allowedChat) {
    await sendTelegramTo(env, chatId, 'Bot chưa có TELEGRAM_CHAT_ID trên Cloudflare nên chưa mở thao tác. Gõ /id để lấy Chat ID.');
    return new Response('OK');
  }
  if (chatId !== allowedChat) return new Response('OK'); // bo qua nguoi la

  try {
    if (msg.photo || msg.document) {
      await handleTelegramFile(env, msg, chatId);
      return new Response('OK');
    }
    let screen;
    if (cmd === '/start' || cmd === '/menu') screen = menuScreen(env, chatType);
    else if (cmd === '/app') {
      screen = { text: '📱 Bấm nút dưới để mở AuditPro ngay trong Telegram.',
        keyboard: mainKeyboard(env, chatType) };
    }
    else if (cmd === '/setup') screen = await setupTelegram(env, chatId, chatType, origin);
    else if (cmd === '/help') screen = helpScreen(env, chatType);
    else if (cmd === '/tongquan' || cmd === '/health') screen = await overviewScreen(env);
    else if (cmd === '/stats') screen = await statsScreen(env);
    else if (cmd === '/kiemtoan' || cmd === '/audits') screen = await listScreen(env, 'audits');
    else if (cmd === '/phathien' || cmd === '/findings') screen = await listScreen(env, 'findings');
    else if (cmd === '/tailieu' || cmd === '/documents') screen = await listScreen(env, 'documents');
    else if (cmd === '/backup' || cmd === '/backups') screen = await backupsScreen(env);
    else if (cmd === '/taobackup') {
      const b = await createSnapshotBackup(env);
      screen = await backupsScreen(env, `✅ Đã tạo backup <code>${esc(b.id)}</code> gồm ${b.recordCount} bản ghi.`);
    }
    else if (cmd === '/log' || cmd === '/dongbo') screen = await logsScreen(env);
    else if (cmd === '/tim' || cmd === '/search') screen = await searchScreen(env, arg);
    else if (cmd === '/taophathien') screen = await createFindingScreen(env, arg, chatType);
    else if (cmd === '/ghichu') screen = await createNoteScreen(env, arg);
    else if (cmd) {
      screen = { text: 'Lệnh chưa hỗ trợ. Gõ /menu để thao tác bằng nút bấm.',
        keyboard: mainKeyboard(env, chatType) };
    }
    else if (text) screen = await searchScreen(env, text);
    else screen = menuScreen(env, chatType);
    await sendTelegramTo(env, chatId, screen.text, screen.keyboard);
  } catch (err) {
    await sendTelegramTo(env, chatId, '❌ Lỗi: ' + esc(err && err.message ? err.message : String(err)));
  }
  return new Response('OK');
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'GET' && path === '/health') {
      return jsonResp({ ok: true, service: 'auditpro-backend', version: '1.3', stores: ALLOWED_STORES.size,
        telegram: Boolean((env.TELEGRAM_BOT_TOKEN || '').trim() && (env.TELEGRAM_CHAT_ID || '').trim()) },
        200, request, env);
    }

    if (request.method === 'POST' && path === '/telegram/webhook') {
      return handleTelegram(request, env);
    }

    if (!isAuthorized(request, env)) {
      return jsonResp({ error: 'Unauthorized: thiếu hoặc sai AUTH_TOKEN.' }, 401, request, env);
    }

    const cl = Number(request.headers.get('Content-Length') || 0);
    if (cl > MAX_BODY_BYTES) {
      return jsonResp({ error: 'Payload vượt quá giới hạn 25MB.' }, 413, request, env);
    }

    try {
      // --- Telegram admin (cần AUTH_TOKEN) ---
      if (request.method === 'GET' && path === '/api/telegram/test') {
        const sent = await sendTelegram(env, '✅ <b>AuditPro</b> đã kết nối Telegram thành công.');
        return jsonResp({ ok: sent, hint: sent ? 'Đã gửi tin test.' : 'Kiểm tra TELEGRAM_BOT_TOKEN và TELEGRAM_CHAT_ID.' },
          sent ? 200 : 400, request, env);
      }

      // App gui bao cao chu dong sang Telegram. Nam sau isAuthorized o tren:
      // bat buoc Authorization: Bearer AUTH_TOKEN, nguoi ngoai khong spam duoc.
      // Text gui dang plain text, khong parse HTML, an toan voi du lieu kiem toan.
      if (request.method === 'POST' && path === '/api/telegram') {
        const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
        const chatId = (env.TELEGRAM_CHAT_ID || '').trim();
        if (!token || !chatId) {
          return jsonResp({ ok: false, error: 'Thiếu TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID trên Cloudflare.' }, 500, request, env);
        }
        let body = {};
        try { body = await request.json(); } catch (_) {}
        const text = String((body && body.text) || '').trim().slice(0, 4000);
        if (!text) {
          return jsonResp({ ok: false, error: 'Nội dung báo cáo trống.' }, 400, request, env);
        }
        const tgResp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text,
            link_preview_options: { is_disabled: true },
          }),
        });
        const tgData = await tgResp.json().catch(() => ({}));
        if (!tgResp.ok || !tgData.ok) {
          return jsonResp({ ok: false, error: tgData.description || `Telegram HTTP ${tgResp.status}` }, 502, request, env);
        }
        return jsonResp({ ok: true, message_id: tgData.result && tgData.result.message_id }, 200, request, env);
      }

      if (request.method === 'POST' && path === '/api/telegram/set-webhook') {
        const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
        if (!token) return jsonResp({ error: 'Thiếu TELEGRAM_BOT_TOKEN.' }, 400, request, env);
        const webhookUrl = `${url.origin}/telegram/webhook`;
        const payload = { url: webhookUrl, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true };
        const secret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
        if (secret) payload.secret_token = secret;
        const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        return jsonResp({ ok: Boolean(data.ok), webhook: webhookUrl, telegram: data }, data.ok ? 200 : 502, request, env);
      }

      if (request.method === 'GET' && path === '/api/telegram/info') {
        const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
        if (!token) return jsonResp({ error: 'Thiếu TELEGRAM_BOT_TOKEN.' }, 400, request, env);
        const [me, hook] = await Promise.all([
          fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json()).catch(() => ({})),
          fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`).then((r) => r.json()).catch(() => ({})),
        ]);
        return jsonResp({ ok: true, bot: me.result || null, webhook: hook.result || null }, 200, request, env);
      }

      // --- Backup ---
      if (request.method === 'POST' && path === '/api/backup') {
        const rawText = await request.text();
        let body;
        try { body = JSON.parse(rawText); } catch {
          return jsonResp({ error: 'JSON không hợp lệ.' }, 400, request, env);
        }
        const dataObj = (body && body.data && typeof body.data === 'object' && !Array.isArray(body.data)) ? body.data : body;
        if (!dataObj || !Array.isArray(dataObj.audits) || !Array.isArray(dataObj.findings)) {
          return jsonResp({ error: 'Backup thiếu mảng audits hoặc findings.' }, 400, request, env);
        }
        const serialized = JSON.stringify(dataObj);
        const checksum = await sha256Hex(serialized);
        const now = new Date().toISOString();
        const id = `bk_${now.replace(/[^0-9]/g, '').slice(0, 14)}_${checksum.slice(0, 8)}`;
        const r2Key = `backups/${id}.json`;
        const schemaVersion = Number(body.schema_version) || 4;
        const note = String(body.note || '').slice(0, 200);
        let recordCount = 0;
        ALLOWED_STORES.forEach((s) => { if (Array.isArray(dataObj[s])) recordCount += dataObj[s].length; });

        await env.FILES.put(r2Key, serialized, { httpMetadata: { contentType: 'application/json; charset=utf-8' } });
        await env.DB.prepare(
          'INSERT INTO backups (id, schema_version, checksum_sha256, record_count, r2_key, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, schemaVersion, checksum, recordCount, r2Key, note, now).run();
        await writeLog(env, 'backup_create', `${id}: ${recordCount} bản ghi`);
        notify(ctx, env, `✅ <b>AuditPro Backup</b>\nID: <code>${esc(id)}</code>\nBản ghi: <b>${recordCount}</b>\nSHA-256: <code>${checksum.slice(0, 16)}…</code>\n${esc(now)}`);

        return jsonResp({ ok: true, id, checksum_sha256: checksum, record_count: recordCount, created_at: now }, 201, request, env);
      }

      if (request.method === 'GET' && path === '/api/backups') {
        const res = await env.DB.prepare(
          'SELECT id, schema_version, checksum_sha256, record_count, note, created_at FROM backups ORDER BY created_at DESC LIMIT 50'
        ).all();
        return jsonResp({ ok: true, backups: res.results || [] }, 200, request, env);
      }

      if (request.method === 'GET' && path.startsWith('/api/backup/')) {
        const id = decodeURIComponent(path.slice('/api/backup/'.length));
        const meta = await env.DB.prepare('SELECT * FROM backups WHERE id = ?').bind(id).first();
        if (!meta) return jsonResp({ error: 'Không tìm thấy bản sao lưu.' }, 404, request, env);
        const obj = await env.FILES.get(meta.r2_key);
        if (!obj) return jsonResp({ error: 'File sao lưu trên R2 không tồn tại.' }, 404, request, env);
        const text = await obj.text();
        const actualSha = await sha256Hex(text);
        if (actualSha !== meta.checksum_sha256) {
          notify(ctx, env, `🚨 <b>Cảnh báo toàn vẹn backup</b>\nID: <code>${esc(id)}</code>\nSHA-256 không khớp!`);
          return jsonResp({ error: 'Cảnh báo toàn vẹn: SHA-256 không khớp!' }, 500, request, env);
        }
        return jsonResp({ ok: true, id: meta.id, schema_version: meta.schema_version,
          checksum_sha256: actualSha, record_count: meta.record_count,
          created_at: meta.created_at, data: JSON.parse(text) }, 200, request, env);
      }

      // --- Sync ---
      if (request.method === 'POST' && path === '/api/sync/push') {
        const body = await request.json();
        const items = Array.isArray(body && body.items) ? body.items : [];
        if (!items.length) return jsonResp({ ok: true, upserted: 0 }, 200, request, env);
        if (items.length > 500) return jsonResp({ error: 'Mỗi lượt đồng bộ tối đa 500 bản ghi.' }, 400, request, env);
        const now = new Date().toISOString();
        const stmts = [];
        for (const it of items) {
          if (!it || !ALLOWED_STORES.has(it.store) || !it.id) {
            return jsonResp({ error: `Store hoặc id không hợp lệ: ${it && it.store}/${it && it.id}` }, 400, request, env);
          }
          const rec = it.data && typeof it.data === 'object' ? it.data : {};
          const updatedAt = String(it.updated_at || now);
          const deleted = it.deleted ? 1 : 0;
          const auditId = String(rec.audit_id || '');
          stmts.push(env.DB.prepare(
            `INSERT INTO records (store, id, audit_id, data, updated_at, deleted)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(store, id) DO UPDATE SET
               audit_id = excluded.audit_id, data = excluded.data,
               updated_at = excluded.updated_at, deleted = excluded.deleted
             WHERE excluded.updated_at >= records.updated_at`
          ).bind(it.store, String(it.id), auditId, JSON.stringify(rec), updatedAt, deleted));
        }
        await env.DB.batch(stmts);
        await writeLog(env, 'sync_push', `${stmts.length} bản ghi`);
        notify(ctx, env, `🔄 <b>AuditPro Sync</b>: ${stmts.length} bản ghi\n${esc(now)}`);
        return jsonResp({ ok: true, upserted: stmts.length, server_time: now }, 200, request, env);
      }

      if (request.method === 'GET' && path === '/api/sync/pull') {
        const since = url.searchParams.get('since') || '1970-01-01T00:00:00.000Z';
        const storeFilter = url.searchParams.get('store') || '';
        let res;
        if (storeFilter) {
          if (!ALLOWED_STORES.has(storeFilter)) {
            return jsonResp({ error: 'Tên store không hợp lệ.' }, 400, request, env);
          }
          res = await env.DB.prepare(
            'SELECT store, id, data, updated_at, deleted FROM records WHERE store = ? AND updated_at > ? ORDER BY updated_at ASC'
          ).bind(storeFilter, since).all();
        } else {
          res = await env.DB.prepare(
            'SELECT store, id, data, updated_at, deleted FROM records WHERE updated_at > ? ORDER BY updated_at ASC'
          ).bind(since).all();
        }
        const items = (res.results || []).map((r) => ({
          store: r.store, id: r.id, data: JSON.parse(r.data),
          updated_at: r.updated_at, deleted: Boolean(r.deleted),
        }));
        return jsonResp({ ok: true, count: items.length, server_time: new Date().toISOString(), items }, 200, request, env);
      }

      // --- Files ---
      if (request.method === 'POST' && path === '/api/files/upload') {
        const body = await request.json();
        const name = safeFileName(body && body.name);
        const contentType = String((body && body.contentType) || 'application/octet-stream');
        const b64 = String((body && body.base64) || '');
        if (!b64) return jsonResp({ error: 'Thiếu dữ liệu file base64.' }, 400, request, env);
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const key = `evidence/${Date.now()}_${name}`;
        await env.FILES.put(key, bin, { httpMetadata: { contentType } });
        await writeLog(env, 'file_upload', `${key} (${bin.length} bytes)`);
        notify(ctx, env, `📎 <b>File bằng chứng</b>\n<code>${esc(key)}</code>\n${bin.length} bytes`);
        return jsonResp({ ok: true, key, size: bin.length }, 201, request, env);
      }

      if (request.method === 'GET' && path.startsWith('/api/files/')) {
        const key = decodeURIComponent(path.slice('/api/files/'.length));
        const obj = await env.FILES.get(key);
        if (!obj) return jsonResp({ error: 'Không tìm thấy file.' }, 404, request, env);
        const ct = (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream';
        return new Response(obj.body, { status: 200, headers: { 'Content-Type': ct, ...corsHeaders(request, env) } });
      }

      return jsonResp({ error: 'Endpoint không tồn tại.' }, 404, request, env);
    } catch (err) {
      return jsonResp({ error: 'Lỗi server: ' + (err && err.message ? err.message : String(err)) }, 500, request, env);
    }
  }
};
