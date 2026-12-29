async function overviewScreen(env, account) {
  const res = await env.DB.prepare(
    "SELECT store, COUNT(*) AS c FROM records WHERE account_id = ? AND deleted = 0 AND store <> 'app_state' GROUP BY store"
  ).bind(account.id).all();
  const counts = {}; let total = 0;
  for (const r of (res.results || [])) { counts[r.store] = r.c; total += r.c; }
  const b = await env.DB.prepare('SELECT COUNT(*) AS c FROM backups WHERE delete_started=0 AND account_id = ?').bind(account.id).first();
  const last = await env.DB.prepare(
    'SELECT id, created_at FROM backups WHERE delete_started=0 AND account_id = ? ORDER BY created_at DESC LIMIT 1').bind(account.id).first();
  const s=await loadAccountingSnapshot(env,account);
  const ledger = s ? [
    '📒 <b>Kế toán trên Cloud</b> · '+esc(s.wsName)+' · '+esc(s.periodLabel),
    'Đồng bộ: '+esc(formatDateTimeVN(s.updatedAt)),
    'Chứng từ: '+s.voucherCount+' · Bút toán đã ghi: '+s.entryCount,
    ...(s.entryCount ? ['Doanh thu: '+fmtVndTg(s.revenue),'Chi phí: '+fmtVndTg(s.expenses),'Lợi nhuận: '+fmtVndTg(s.profit)]
      : ['Chưa có bút toán đã ghi trong kỳ.'])
  ] : ['📒 Chưa có sổ kế toán đồng bộ. Chọn “Lưu trên Cloud” trong ứng dụng.'];
  return {
    text: ['📊 <b>Tổng quan AuditPro</b>', `Tài khoản: <b>@${esc(account.username)}</b>`,
      `🗂 Cuộc kiểm toán: <b>${counts.audits || 0}</b>`, `⚠️ Phát hiện: <b>${counts.findings || 0}</b>`,
      `📁 Tài liệu: <b>${counts.documents || 0}</b>`, `🧾 Bản ghi ngoài sổ kế toán: <b>${total}</b>`,
      `💾 Backup: <b>${b ? b.c : 0}</b> bản`,
      last ? `Backup cuối: <code>${esc(last.id)}</code>\n${esc(formatDateTimeVN(last.created_at))}` : 'Chưa có backup nào.', '', ...ledger, 'Tệp R2 lưu riêng, không tự ghi sổ.'].join('\n'),
    keyboard: { inline_keyboard: [
      [btn('🗂 Cuộc kiểm toán', 'audits'), btn('⚠️ Phát hiện', 'findings')],
      [btn('💾 Sao lưu', 'backups'), btn('🔄 Nhật ký', 'logs')], menuRow()] },
  };
}
async function statsScreen(env, account) {
  const res = await env.DB.prepare(
    "SELECT store, COUNT(*) AS c FROM records WHERE account_id = ? AND deleted = 0 AND store <> 'app_state' GROUP BY store ORDER BY store"
  ).bind(account.id).all();
  const rows = res.results || [];
  return {
    text: rows.length ? '📊 <b>Bản ghi theo store</b>\n' + rows.map((x) => `• ${esc(x.store)}: <b>${x.c}</b>`).join('\n')
      : 'Chưa có bản ghi nào trong tài khoản này.',
    keyboard: { inline_keyboard: [menuRow()] },
  };
}
async function listScreen(env, account, store, auditId='', page=0) {
  const res=await env.DB.prepare(
    `SELECT id,audit_id,data,updated_at FROM records WHERE account_id=? AND store=? AND deleted=0
     ${auditId?'AND audit_id=?':''} ORDER BY updated_at DESC,id DESC LIMIT 11 OFFSET ?`
  ).bind(account.id,store,...(auditId?[auditId]:[]),page*10).all();
  const rows=res.results.slice(0,10);
  const label = TG_STORE_LABEL[store] || store;
  if (!rows.length) {
    return { text: `${label}\n\nTài khoản này chưa có dữ liệu.`, keyboard: { inline_keyboard: [menuRow()] } };
  }
  const lines = [`${label} <b>· Trang ${page+1}</b>`, 'Bấm một mục để xem chi tiết.'];
  const buttons = [];
  rows.forEach((row, i) => {
    const data = parseRecordData(row); const title = recordTitle(row, data); const status = recordStatus(data);
    lines.push(`${i + 1}. <b>${esc(shortText(title, 80))}</b>${status ? ' — ' + esc(status) : ''}`);
    buttons.push([btn(`${i + 1}. ${shortText(title, 42)}`, cbData(`v:${TG_STORE_CODE[store]}:${row.id}`))]);
  });
  const nav=[];
  const pageKey=n=>cbData(`pg:${TG_STORE_CODE[store]}:${n}:${auditId}`);
  if(page)nav.push(btn('← Trước',pageKey(page-1)));
  if(res.results.length>10)nav.push(btn('Tiếp →',pageKey(page+1)));
  if(nav.length)buttons.push(nav);
  buttons.push(menuRow());
  return { text: lines.join('\n'), keyboard: { inline_keyboard: buttons } };
}
async function detailScreen(env, account, store, id, chatType, prefix) {
  const row = await env.DB.prepare(
    'SELECT store, id, audit_id, data, updated_at FROM records WHERE account_id = ? AND store = ? AND id = ? AND deleted = 0'
  ).bind(account.id, store, id).first();
  if (!row) {
    return { text: 'Không tìm thấy mục này trong tài khoản đang liên kết.',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const data = parseRecordData(row); const lines = [];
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
  lines.push(`Cập nhật: ${esc(formatDateTimeVN(row.updated_at || ''))}`);
  const buttons = [];
  if (store === 'audits') {
    const rel = await env.DB.prepare(
      'SELECT store, COUNT(*) AS c FROM records WHERE account_id = ? AND audit_id = ? AND deleted = 0 GROUP BY store'
    ).bind(account.id, row.id).all();
    const counts = {};
    for (const r of (rel.results || [])) counts[r.store] = r.c;
    lines.push('', `Liên quan: ⚠️ ${counts.findings || 0} phát hiện · 📁 ${counts.documents || 0} tài liệu · 🧪 ${counts.samples || 0} mẫu`);
    buttons.push([btn('⚠️ Phát hiện của cuộc này', cbData(`af:${row.id}`))]);
    buttons.push([btn('⬅ Danh sách kiểm toán', 'audits')]);
  }
  if (store === 'findings') {
    const rev = Date.parse(row.updated_at).toString(36);
    buttons.push([btn('🔓 Mở', cbData(`fs:o:${rev}:${row.id}`)), btn('🛠 Đang xử lý', cbData(`fs:p:${rev}:${row.id}`)),
      btn('✅ Hoàn thành', cbData(`fs:d:${rev}:${row.id}`))]);
    buttons.push([btn('⬅ Danh sách phát hiện', 'findings')]);
  }
  if (store === 'documents') buttons.push([btn('⬅ Danh sách tài liệu', 'documents')]);
  if (!chatType || chatType === 'private') buttons.push([{ text: '📱 Mở AuditPro', web_app: { url: appUrl(env) } }]);
  buttons.push(menuRow());
  return { text: lines.join('\n'), keyboard: { inline_keyboard: buttons } };
}
async function backupsScreen(env, account, prefix, page=0) {
  const res = await env.DB.prepare(
    'SELECT id, record_count, note, created_at FROM backups WHERE delete_started=0 AND account_id = ? ORDER BY created_at DESC,id DESC LIMIT 9 OFFSET ?'
  ).bind(account.id,page*8).all();
  const rows = res.results.slice(0,8); const lines = [];
  if (prefix) lines.push(prefix, '');
  lines.push('💾 <b>Bản sao lưu của tài khoản</b>');
  if (!rows.length) lines.push('Chưa có backup nào.');
  for (const x of rows) {
    lines.push(`• <code>${esc(x.id)}</code> — ${x.record_count} bản ghi`);
    lines.push(`  ${esc(formatDateTimeVN(x.created_at))}${x.note ? ' · ' + esc(shortText(x.note, 60)) : ''}`);
  }
  const nav=[];
  if(page)nav.push(btn('← Trước','bk:'+(page-1)));
  if(res.results.length>8)nav.push(btn('Tiếp →','bk:'+(page+1)));
  return { text: lines.join('\n'),
    keyboard: { inline_keyboard: [...(nav.length?[nav]:[]),[btn('➕ Tạo backup ngay', 'backup_now')], menuRow()] } };
}
async function logsScreen(env, account) {
  const res = await env.DB.prepare(
     "SELECT action, detail, created_at FROM sync_log WHERE account_id = ? AND COALESCE(detail,'') NOT GLOB 'reserved:rl_*' ORDER BY created_at DESC LIMIT 10"
  ).bind(account.id).all();
  const rows = res.results || [];
  return {
    text: rows.length ? '🔄 <b>Nhật ký đồng bộ gần nhất</b>\n' + rows.map((x) =>
      `• <b>${esc(x.action)}</b> ${esc(shortText(x.detail || '', 90))}\n  ${esc(formatDateTimeVN(x.created_at))}`).join('\n')
      : 'Chưa có nhật ký đồng bộ cho tài khoản này.',
    keyboard: { inline_keyboard: [[btn('📊 Tổng quan', 'overview')], menuRow()] },
  };
}
async function searchScreen(env, account, keyword) {
  const kw = String(keyword || '').trim().slice(0, 100);
  if (kw.length < 2) {
    return { text: '🔎 Gõ /tim kèm từ khóa, ví dụ:\n<code>/tim thuế</code>\nHoặc nhắn thẳng từ khóa vào đây.',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  // SQLite LIKE không gấp chữ hoa/thường tiếng Việt. Chỉ xét giá trị, không dò tên khóa JSON.
  const needle=kw.normalize('NFC').toLowerCase();
  const rows=[];
  let cursor=null;
  for(let page=0; page<30 && rows.length<15; page++){
    const sql=`SELECT store,id,audit_id,data,updated_at FROM records
      WHERE account_id=? AND deleted=0 AND store<>'app_state'
      ${cursor?'AND (updated_at,store,id)<(?,?,?)':''}
      ORDER BY updated_at DESC,store DESC,id DESC LIMIT 50`;
    const batch=(await env.DB.prepare(sql).bind(account.id,...(cursor||[])).all()).results || [];
    for(const row of batch){
      let found=false;
      const values=[parseRecordData(row)];
      while(values.length && !found){
        const v=values.pop();
        if(v && typeof v==='object'){
          for(const child of Object.values(v)) values.push(child);
        }else if(typeof v==='string'||typeof v==='number'){
          found=String(v).normalize('NFC').toLowerCase().includes(needle);
        }
      }
      if(found) rows.push(row);
      if(rows.length===15) break;
    }
    const last=batch.at(-1);
    cursor=batch.length===50?[last.updated_at,last.store,last.id]:null;
    if(!cursor) break;
  }
  const limitNote=cursor||rows.length===15?'\nĐã giới hạn kết quả. Mở web để tra cứu toàn bộ.':'';
  if (!rows.length) {
    return { text: `🔎 Không thấy dữ liệu chứa “${esc(kw)}” trong tài khoản này.${limitNote}`,
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const lines = [`🔎 <b>Kết quả cho “${esc(kw)}”</b>${limitNote}`]; const buttons = [];
  rows.forEach((row, i) => {
    const data = parseRecordData(row); const title = recordTitle(row, data);
    lines.push(`${i + 1}. ${esc(TG_STORE_LABEL[row.store] || row.store)}: <b>${esc(shortText(title, 80))}</b>`);
    if (TG_STORE_CODE[row.store]) {
      buttons.push([btn(`${i + 1}. ${shortText(title, 42)}`, cbData(`v:${TG_STORE_CODE[row.store]}:${row.id}`))]);
    }
  });
  buttons.push(menuRow());
  return { text: lines.join('\n'), keyboard: { inline_keyboard: buttons } };
}
function recordInsert(env,account,store,data,auditId,proof=null){
  const condition=proof?' AND EXISTS(SELECT 1 FROM cloud_files WHERE account_id=? AND key=? AND sha256=? AND ref_count>0)':'';
  return env.DB.prepare(`INSERT INTO records (account_id,store,id,audit_id,data,updated_at,deleted)
    SELECT ?,?,?,?,json_set(?, '$.updated_at', stamp),stamp,0 FROM sync_clock WHERE account_id=?${condition}`)
    .bind(account.id,store,String(data.id),String(auditId||''),JSON.stringify(data),account.id,...(proof?[account.id,proof.key,proof.sha]:[]));
}
async function createRecord(env,account,store,data,auditId){
  await env.DB.batch([syncClockStatement(env,account),recordInsert(env,account,store,data,auditId)]);
}
async function createFindingScreen(env, account, title, chatType) {
  const clean = String(title || '').trim().slice(0, 500);
  if (!clean) {
    return { text: '⚠️ Gõ /taophathien kèm nội dung, ví dụ:\n<code>/taophathien Thiếu biên bản đối chiếu kho</code>',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const now = nowISO(); const id = `tgf_${Date.now()}_${randomToken(4)}`;
  await createRecord(env, account, 'findings', {
    id, title: clean, name: clean, status: 'Mới', trang_thai: 'Mới',
    source: 'telegram', created_at: now, updated_at: now,
  }, '');
  await writeLog(env, account.id, 'telegram_create_finding', `${id}: ${clean}`);
  return detailScreen(env, account, 'findings', id, chatType, '✅ Đã tạo phát hiện từ Telegram.');
}
async function createNoteScreen(env, account, text) {
  const clean = String(text || '').trim().slice(0, 1000);
  if (!clean) return { text: '📝 Gõ /ghichu kèm nội dung cần lưu.', keyboard: { inline_keyboard: [menuRow()] } };
  const now = nowISO(); const id = `tgn_${Date.now()}_${randomToken(4)}`;
  const noteHash = await sha256Hex(`${id}|${now}|${clean}`);
  await createRecord(env, account, 'logs', {
    id, time: now, action: 'Ghi chú Telegram', detail: clean, hash: noteHash.slice(0, 16),
    title: shortText(clean, 120), content: clean, noi_dung: clean,
    source: 'telegram', created_at: now, updated_at: now,
  }, '');
  await writeLog(env, account.id, 'telegram_create_note', clean);
  return { text: `✅ Đã lưu ghi chú vào tài khoản @${esc(account.username)}.\n${esc(clean)}`,
    keyboard: { inline_keyboard: [menuRow()] } };
}
async function updateFindingStatus(env, account, id, code, chatType, rev) {
  const labels = { o: 'Mở', p: 'Đang xử lý', d: 'Hoàn thành' };
  const label = labels[code];
  if (!label) return menuScreen(env, chatType, account);
  const row = await env.DB.prepare(
    'SELECT store, id, audit_id, data, updated_at FROM records WHERE account_id = ? AND store = ? AND id = ? AND deleted = 0'
  ).bind(account.id, 'findings', id).first();
  if (!row) return detailScreen(env, account, 'findings', id, chatType);
  const conflict=()=>detailScreen(env,account,'findings',id,chatType,'⚠️ Dữ liệu đã thay đổi. Kiểm tra lại trước khi đổi trạng thái.');
  if (!Number.isFinite(Date.parse(row.updated_at)) || Date.parse(row.updated_at).toString(36)!==rev) return conflict();
  const data=readProtectedBook(row.data);
  data.status=label;
  data.trang_thai=label;
  const update=env.DB.prepare(`UPDATE records SET
    data=json_set(?, '$.updated_at',(SELECT stamp FROM sync_clock WHERE account_id=?)),
    updated_at=(SELECT stamp FROM sync_clock WHERE account_id=?)
    WHERE account_id=? AND store='findings' AND id=? AND updated_at=? AND deleted=0`)
    .bind(JSON.stringify(data),account.id,account.id,account.id,id,row.updated_at);
  const [,result]=await env.DB.batch([syncClockStatement(env,account),update]);
  if(!result.meta.changes) return conflict();
  await writeLog(env, account.id, 'telegram_finding_status', `${id}: ${label}`);
  return detailScreen(env, account, 'findings', id, chatType, `✅ Đã đổi trạng thái: <b>${esc(label)}</b>`);
}
// Cloud snapshots are standalone. References into a device or journal bucket
// are not a substitute for the entries needed during a restore.
class SnapshotError extends Error {}
function validateSnapshotStore(store,rows){
  if(!Array.isArray(rows))throw Error('Kho '+store+' phải là danh sách.');
  const seen=new Set();
  for(const row of rows){
    if(!row||!['string','number'].includes(typeof row.id)||!row.id||!String(row.id).trim()||seen.has(String(row.id)))
      throw Error('Thiếu hoặc trùng ID ở kho '+store+'.');
    seen.add(String(row.id));
    if(store!=='app_state')continue;
    const d=row.data??row;
    if(row.id==='smart_scan_queue_v1'){
      const q=typeof d.queue==='string'?JSON.parse(d.queue):d.queue;
      validateSnapshotStore('Smart Scan',q?.records);
      continue;
    }
    const ws=String(row.id).startsWith('accounting_state_ws_')?row.id.slice(20):'';
    const states=ws?{[ws]:d.state}:row.id==='accounting_state_v1'?d.states:null;
    if(!states||typeof states!=='object'||Array.isArray(states)||ws&&d.workspaceId!==undefined&&ws!==d.workspaceId)
      throw Error('Không xác nhận được hồ sơ kế toán.');
    for(const [key,state] of Object.entries(states)){
      if(!/^[a-zA-Z0-9_-]{1,48}$/.test(key)||['__proto__','constructor','prototype'].includes(key)||
         state?.bookV2||state?.journalPack||!['accounts','vouchers','journalEntries'].every(k=>Array.isArray(state?.[k])))
        throw new SnapshotError('Sổ thiếu dữ liệu hoặc chỉ chứa tham chiếu. Hãy sao lưu riêng bằng R2 hoặc JSON trong Kế toán.');
    }
  }
}
async function createSnapshotBackup(env, account, note) {
  const res = await env.DB.prepare(
    'SELECT store, id, audit_id, data, updated_at FROM records WHERE account_id = ? AND deleted = 0 ORDER BY store, updated_at LIMIT 10001'
  ).bind(account.id).all();
  const truncated = (res.results || []).length > 10000;
  if (truncated) {
    throw new SnapshotError('Dữ liệu vượt giới hạn snapshot Telegram (10.000 bản ghi) — từ chối tạo backup cắt cụt. Hãy sao lưu từ web AuditPro.');
  }
  const dataObj = {};
  ALLOWED_STORES.forEach((s) => { dataObj[s] = []; });
  let recordCount = 0;
  for (const row of (res.results || [])) {
    if (!ALLOWED_STORES.has(row.store))throw Error('Không xác minh được kho dữ liệu.');
    const data=readProtectedBook(row.data);
    if(data.id!=null&&String(data.id)!==row.id)throw Error('Sai ID bản ghi sao lưu.');
    const obj = {...data,id:row.id};
    if (row.audit_id && !obj.audit_id) obj.audit_id = row.audit_id;
    dataObj[row.store].push(obj); recordCount++;
  }
  for(const store of ALLOWED_STORES)validateSnapshotStore(store,dataObj[store]);
  const serialized = JSON.stringify(dataObj);
  const checksum = await sha256Hex(serialized);
  const now = nowISO();
  const id = `bk_${now.replace(/[^0-9]/g, '').slice(0, 14)}_${checksum.slice(0, 8)}_${randomToken(4)}`;
  const r2Key = `backups/${account.id}/${id}.json`;
  await guardedBucketPut(env,r2Key, serialized, { httpMetadata: { contentType: 'application/json; charset=utf-8' } });
  await env.DB.prepare(
    'INSERT INTO backups (id, account_id, schema_version, checksum_sha256, record_count, r2_key, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, account.id, 4, checksum, recordCount, r2Key, String(note || 'Tạo từ Telegram').slice(0, 200), now).run();
  await writeLog(env, account.id, 'backup_create', `${id}: ${recordCount} bản ghi${truncated ? ' (cắt tại giới hạn 10.000)' : ''}`);
  return { id, recordCount, truncated, created_at: now, checksum_sha256: checksum };
}
async function handleTelegramFile(env, account, msg, chatId) {
  const doc = msg.document || null;
  const photos = Array.isArray(msg.photo) ? msg.photo : [];
  const photo = photos.length ? photos[photos.length - 1] : null;
  const fileId = doc ? doc.file_id : (photo ? photo.file_id : '');
  if (!fileId) return false;
  const fileSize = Number((doc && doc.file_size) || (photo && photo.file_size) || 0);
  if (fileSize > MAX_UPLOAD_BYTES) {
    await sendTelegramTo(env, chatId, '❌ File vượt giới hạn 10 MB. Hãy nén nhỏ hoặc tải file dưới 10 MB.');
    return true;
  }
  const info = await tgApi(env, 'getFile', { file_id: fileId });
  const filePath = info && info.result && info.result.file_path;
  if (!info.ok || !filePath) {
    await sendTelegramTo(env, chatId, '❌ Không lấy được file từ Telegram: ' + esc((info && info.description) || 'lỗi không rõ'));
    return true;
  }
  const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),20000);
  let buf;
  try {
    const dl=await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`,{signal:controller.signal});
    if(!dl.ok || Number(dl.headers.get('content-length'))>MAX_UPLOAD_BYTES) throw Error('download');
    buf=await dl.arrayBuffer();
    if(!buf.byteLength || buf.byteLength>MAX_UPLOAD_BYTES) throw Error('size');
  } catch {
    await sendTelegramTo(env,chatId,'❌ Chưa tải được tệp. Kiểm tra kết nối và giới hạn 10 MB rồi thử lại.');
    return true;
  } finally { clearTimeout(timer); }
  const caption = String(msg.caption || '').trim().slice(0, 500);
  const rawName = (doc && doc.file_name) || caption || 'bang-chung-telegram.jpg';
  const safeName = photo ? safeFileName(rawName).replace(/\.jpe?g$/i,'').slice(0,76)+'.jpg' : safeFileName(rawName);
  const contentType = photo ? 'image/jpeg' : (doc?.mime_type || '');
  const tgCheck = verifyUploadBytes(safeName, contentType, new Uint8Array(buf));
  if (!tgCheck.ok) {
    await sendTelegramTo(env, chatId, '❌ File bị từ chối: ' + esc(tgCheck.error));
    return true;
  }
  const bytes=new Uint8Array(buf);
  const sha=await sha256BytesHex(bytes);
  const now=nowISO(), id='tgdoc_'+crypto.randomUUID();
  const existing=await env.DB.prepare('SELECT key,category,ref_count FROM cloud_files WHERE account_id=? AND sha256=? LIMIT 1')
    .bind(account.id,sha).first();
  const key=existing?.key || `evidence/${account.id}/telegram/${crypto.randomUUID()}_${safeName}`;
  const category=existing?.category || classifyR2Category(key,tgCheck.ext);
  if(category==='backup' || (existing && (!existing.ref_count || !(await env.FILES.get(key))))) {
    await sendTelegramTo(env,chatId,'Không thể liên kết tệp sao lưu hoặc tệp gốc bị thiếu. Hãy kiểm tra trên web.');
    return true;
  }
  if(!existing) await guardedBucketPut(env,key,bytes,{httpMetadata:{contentType:tgCheck.contentType}});
  const register=existing ? env.DB.prepare(
    'UPDATE cloud_files SET ref_count=ref_count+1,updated_at=? WHERE account_id=? AND key=? AND sha256=? AND ref_count>0'
  ).bind(now,account.id,key,sha) : registerFile(env,account,key,safeName,tgCheck.contentType,category,sha,bytes.length,now);
  const documentData={id,title:rawName,name:safeName,r2_key:key,file_key:key,caption,sha256:sha,
    source:'telegram',size:bytes.length,created_at:now};
  // D1 ghi danh mục và chứng từ cùng giao dịch. Không liên kết khi một lần tải khác thắng.
  const insert=recordInsert(env,account,'documents',documentData,'',{key,sha});
  try {
    const [,file,record]=await env.DB.batch([syncClockStatement(env,account),register,insert]);
    if(!file.meta.changes || !record.meta.changes) throw Error('File registration conflict');
  } catch(err) {
    // Sau timeout D1 có thể đã commit. Chỉ dọn đối tượng riêng khi xác nhận chưa có tham chiếu.
    if(!existing && !await env.DB.prepare('SELECT key FROM cloud_files WHERE key=?').bind(key).first()) await env.FILES.delete(key);
    throw err;
  }
  await writeLog(env, account.id, 'telegram_file_upload', `${key} (${buf.byteLength} bytes)`);
  await sendTelegramTo(env, chatId,
    `✅ Đã lưu bằng chứng vào tài khoản @${esc(account.username)}.\nFile: <b>${esc(shortText(rawName, 100))}</b>\nKey: <code>${esc(key)}</code>`,
    { inline_keyboard: [[btn('📁 Tài liệu', 'documents')], menuRow()] });
  return true;
}
