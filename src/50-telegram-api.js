// Telegram limits visible characters. Leave room for an ellipsis and closing tags.
function telegramHtml(text){
  const raw=String(text??'');
  if(raw.length<=4096)return raw;
  const open=[];
  let out='';
  for(const [token] of raw.matchAll(/<[^>]*>|&(?:#\d+|#x[\da-f]+|[a-z]+);|[\s\S]/giu)){
    if(out.length+token.length>4000)break;
    const tag=token.match(/^<(\/?)([a-z0-9-]+)/i);
    if(tag){if(tag[1])open.pop();else open.push(tag[2]);}
    out+=token;
  }
  return out+'…'+open.reverse().map(tag=>'</'+tag+'>').join('');
}

async function tgApi(env, method, payload) {
  const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return { ok: false, description: 'Thiếu TELEGRAM_BOT_TOKEN' };
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    return await res.json().catch(() => ({ ok: res.ok }));
  } catch (err) {
    if (err && err.name === 'AbortError') return { ok: false, description: 'Quá thời gian chờ Telegram API (10s).' };
    return { ok: false, description: err && err.message ? err.message : String(err) };
  } finally {
    clearTimeout(tid);
  }
}
async function sendTelegramTo(env, chatId, text, replyMarkup) {
  if (!chatId) return false;
  const payload = {
    chat_id: String(chatId), text: telegramHtml(text), parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  const data = await tgApi(env, 'sendMessage', payload);
  return Boolean(data && data.ok);
}
async function editTelegramTo(env, chatId, messageId, text, replyMarkup) {
  if (!messageId) return sendTelegramTo(env, chatId, text, replyMarkup);
  const payload = {
    chat_id: String(chatId), message_id: messageId, text: telegramHtml(text),
    parse_mode: 'HTML', link_preview_options: { is_disabled: true },
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  const data = await tgApi(env, 'editMessageText', payload);
  if (data && data.ok) return true;
  if (data && String(data.description || '').includes('message is not modified')) return true;
  return sendTelegramTo(env, chatId, text, replyMarkup);
}
async function notifyAccount(ctx, env, accountId, text) {
  const p = (async () => {
    try {
      const res = await env.DB.prepare('SELECT chat_id FROM telegram_links WHERE account_id = ?')
        .bind(accountId).all();
      for (const r of (res.results || [])) await sendTelegramTo(env, r.chat_id, text);
    } catch (_) { console.warn('[AuditPro] notifyTelegram'); }
  })();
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
  catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:telegram] invalid record JSON:', row && row.id, e && e.message); return {}; }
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
function recordStatus(data) { return pickField(data, ['status', 'trang_thai', 'state', 'tinh_trang']); }
const TG_STORE_CODE = { audits: 'a', findings: 'f', documents: 'd' };
const TG_CODE_STORE = { a: 'audits', f: 'findings', d: 'documents' };
const TG_STORE_LABEL = { audits: '🗂 Cuộc kiểm toán', findings: '⚠️ Phát hiện', documents: '📁 Tài liệu' };

function mainKeyboard(env, chatType, account) {
  const rows = [];
  if (!chatType || chatType === 'private') {
    rows.push([{ text: '📱 Mở AuditPro trong Telegram', web_app: { url: appUrl(env) } }]);
  }
  if (!account) {
    rows.push([btn('🔗 Cách liên kết tài khoản', 'link_help'), btn('❓ Hướng dẫn', 'help')]);
    return { inline_keyboard: rows };
  }
  rows.push([btn('📊 Tổng quan', 'overview'), btn('📒 Kế toán', 'accounting')]);
  rows.push([btn('🗂 Cuộc kiểm toán', 'audits'), btn('⚠️ Phát hiện', 'findings')]);
  rows.push([btn('📁 Tài liệu', 'documents'), btn('💾 Sao lưu', 'backups')]);
  rows.push([btn('🔄 Nhật ký đồng bộ', 'logs'), btn('🔎 Tìm kiếm', 'search_help')]);
  rows.push([btn('🤖 Hỏi AI', 'ai_help'), btn('❓ Hướng dẫn', 'help')]);
  return { inline_keyboard: rows };
}
function menuScreen(env, chatType, account) {
  if (!account) {
    return {
      text: '🤖 <b>AuditPro trên Telegram</b>\nChat này chưa liên kết tài khoản.\n\nMở AuditPro, đăng nhập, vào <b>Cài đặt → Tài khoản & Cloud → Tạo mã liên kết Telegram</b>, rồi gửi vào đây:\n<code>/link 123456</code>',
      keyboard: mainKeyboard(env, chatType, null),
    };
  }
  return {
    text: `🤖 <b>AuditPro trên Telegram</b>\nTài khoản: <b>${esc(account.display_name || account.username)}</b> (@${esc(account.username)})\nDữ liệu lấy từ Cloudflare của riêng tài khoản này.\n\nNhắn thẳng từ khóa để tìm kiếm, gửi ảnh/file để lưu bằng chứng, hoặc gõ /help.`,
    keyboard: mainKeyboard(env, chatType, account),
  };
}
function helpScreen(env, chatType, account) {
  const lines = ['❓ <b>Cách thao tác</b>', '/menu — menu nút bấm', '/app — mở AuditPro trong Telegram',
    '/whoami — tài khoản đang liên kết', '/link <b>mã 6 số</b> — liên kết tài khoản', '/unlink — hủy liên kết chat này'];
  if (account) {
    lines.push('/tongquan — số liệu tổng quan',
      '/ketoan — tóm tắt sổ sách kế toán kỳ hiện tại',
      '/thue — thuế GTGT, HĐ nghi trùng & cảnh báo NĐ 181/2025',
      '/soatloi — soát lỗi nhanh chứng từ & bút toán kế toán',
      '/kiemtoan — danh sách cuộc kiểm toán',
      '/phathien — danh sách phát hiện', '/tailieu — tài liệu, bằng chứng',
      '/tim <b>từ khóa</b> — tìm dữ liệu của tài khoản, hoặc nhắn thẳng từ khóa',
      '/taophathien <b>nội dung</b> — tạo phát hiện nhanh', '/ghichu <b>nội dung</b> — lưu ghi chú nhanh',
      '/backup — xem bản sao lưu', '/taobackup — tạo backup ngay', '/log — nhật ký đồng bộ',
      '/ai <b>câu hỏi</b> — hỏi AI kế toán/kiểm toán kèm số liệu tài khoản', '',
      'Gửi ảnh hoặc file vào đây để lưu bằng chứng vào đúng tài khoản.');
  } else {
    lines.push('', 'Chưa liên kết thì bot không đọc được dữ liệu nào.');
  }
  return { text: lines.join('\n'), keyboard: mainKeyboard(env, chatType, account) };
}

// Only send original evidence to the account's verified private Telegram chat.
async function sendEvidenceDocument(env, accountId, bytes, storedName, displayName) {
  const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) return {sent:false,error:'Chưa cấu hình bot Telegram.'};
  const ctrl = new AbortController();
  const timer = setTimeout(()=>ctrl.abort(),18000);
  try {
    const {results} = await env.DB.prepare(
      'SELECT chat_id,telegram_user_id FROM telegram_links WHERE account_id=? LIMIT 2'
    ).bind(accountId).all();
    const link = results[0];
    if (results.length!==1 || !/^[1-9]\d*$/.test(link.chat_id) || link.chat_id!==link.telegram_user_id)
      return {sent:false,error:'Hãy liên kết một cuộc trò chuyện Telegram riêng với tài khoản này.'};
    const check = verifyUploadBytes(storedName,'',bytes);
    if (!check.ok) return {sent:false,error:check.error};
    const candidate = String(displayName || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"\u202a-\u202e\u2066-\u2069]/g,'_').trim();
    const filename = candidate.toLowerCase().endsWith(check.ext) && candidate.length>check.ext.length
      ? Array.from(candidate.slice(0,-check.ext.length)).slice(0,150).join('')+candidate.slice(-check.ext.length)
      : storedName;
    const form = new FormData();
    form.append('chat_id',link.chat_id);
    form.append('document',new Blob([bytes],{type:check.contentType}),filename);
    form.append('disable_content_type_detection','true');
    form.append('caption','📎 Chứng từ gốc · '+bytes.byteLength+' byte');
    const resp = await fetch('https://api.telegram.org/bot'+token+'/sendDocument',
      {method:'POST',body:form,signal:ctrl.signal});
    const result = await resp.json();
    const doc = result?.result?.document;
    if (resp.ok && result.ok && doc?.file_id && (doc.file_size==null || doc.file_size===bytes.byteLength))
      return {sent:true};
    return {sent:false,error:resp.status===429?'Telegram đang giới hạn lượt gửi. Hãy thử lại sau.':'Telegram chưa xác nhận tệp. Kiểm tra bot và quyền gửi tài liệu.'};
  } catch {
    return {sent:false,error:'Chưa nhận được xác nhận của Telegram. Kiểm tra cuộc trò chuyện trước khi gửi lại.'};
  } finally {clearTimeout(timer);}
}
