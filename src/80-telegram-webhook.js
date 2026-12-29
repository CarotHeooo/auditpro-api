async function setupTelegram(env, account, chatId, chatType, origin) {
  const lines = ['⚙️ <b>Thiết lập bot</b>'];
  const secret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    return { text: '❌ Thiếu biến bí mật TELEGRAM_WEBHOOK_SECRET trên Cloudflare. Không cài webhook để tránh tự khóa bot (503).', keyboard: mainKeyboard(env, chatType, account) };
  }
  const payload = { url: `${origin}/telegram/webhook`, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false, secret_token: secret };
  const hook = await tgApi(env, 'setWebhook', payload);
  lines.push(`${hook.ok ? '✅' : '❌'} Webhook nhận lệnh và nút bấm`);
  if (!chatType || chatType === 'private') {
    const menu = await tgApi(env, 'setChatMenuButton', {
      chat_id: Number(chatId), menu_button: { type: 'web_app', text: 'AuditPro', web_app: { url: appUrl(env) } },
    });
    lines.push(`${menu.ok ? '✅' : '❌'} Nút AuditPro cạnh ô nhập tin nhắn`);
  }
  const cmds = await tgApi(env, 'setMyCommands', { commands: [
    { command: 'menu', description: 'Menu thao tác AuditPro' },
    { command: 'app', description: 'Mở AuditPro trong Telegram' },
    { command: 'link', description: 'Liên kết tài khoản bằng mã 6 số' },
    { command: 'whoami', description: 'Tài khoản đang liên kết' },
    { command: 'unlink', description: 'Hủy liên kết chat này' },
    { command: 'tongquan', description: 'Tổng quan số liệu' },
    { command: 'ketoan', description: 'Tổng quan kế toán' },
    { command: 'thue', description: 'Thuế GTGT' },
    { command: 'soatloi', description: 'Soát lỗi kế toán' },
    { command: 'kiemtoan', description: 'Danh sách cuộc kiểm toán' },
    { command: 'phathien', description: 'Danh sách phát hiện' },
    { command: 'tailieu', description: 'Tài liệu và bằng chứng' },
    { command: 'tim', description: 'Tìm kiếm dữ liệu' },
    { command: 'taophathien', description: 'Tạo phát hiện nhanh' },
    { command: 'ghichu', description: 'Lưu ghi chú nhanh' },
    { command: 'backup', description: 'Xem bản sao lưu' },
    { command: 'taobackup', description: 'Tạo backup ngay' },
    { command: 'log', description: 'Nhật ký đồng bộ' },
    { command: 'ai', description: 'Hỏi AI kế toán/kiểm toán' },
    { command: 'help', description: 'Hướng dẫn' },
  ] });
  lines.push(`${cmds.ok ? '✅' : '❌'} Danh sách lệnh khi gõ /`, '', 'Xong. Gõ /menu để thao tác.');
  return { text: lines.join('\n'), keyboard: mainKeyboard(env, chatType, account) };
}
function readOnlyAccount(account){
  return ['readonly','viewer','read_only'].includes(String(account?.role).trim().toLowerCase());
}
async function getLinkedAccount(env, chatId) {
  const row = await env.DB.prepare(
    `SELECT a.*, l.telegram_user_id AS telegram_user_id, l.telegram_username AS telegram_username
     FROM telegram_links l JOIN accounts a ON a.id = l.account_id
     WHERE l.chat_id = ?`).bind(String(chatId)).first();
  if (!row || row.disabled || row.must_change_password) return null;
  return row;
}
async function routeTelegramCallback(env, account, data, chatType) {
  if (data === 'menu') return menuScreen(env, chatType, account);
  if (data === 'help') return helpScreen(env, chatType, account);
  if (data === 'link_help') return menuScreen(env, chatType, null);
  if (!account) return menuScreen(env, chatType, null);
  const page=/^pg:([afd]):([0-9]{1,6}):(.*)$/.exec(data);
  if(page)return listScreen(env,account,TG_CODE_STORE[page[1]],page[3],Number(page[2]));
  if(/^bk:[0-9]{1,6}$/.test(data))return backupsScreen(env,account,'',Number(data.slice(3)));
  if (data === 'overview') return overviewScreen(env, account);
  if (data === 'accounting') return accountingSummaryScreen(env, account);
  if (data === 'acc_tax') return accountingTaxScreen(env, account);
  if (data === 'acc_check') return accountingCheckScreen(env, account);
  if (data === 'audits') return listScreen(env, account, 'audits');
  if (data === 'findings') return listScreen(env, account, 'findings');
  if (data === 'documents') return listScreen(env, account, 'documents');
  if (data === 'backups') return backupsScreen(env, account);
  if (data === 'logs') return logsScreen(env, account);
  if (data === 'search_help') return searchScreen(env, account, '');
  if (data === 'ai_help') return { text: '🤖 Gõ /ai kèm câu hỏi, ví dụ:\n<code>/ai Hóa đơn đầu vào 6 triệu trả tiền mặt có được khấu trừ GTGT không?</code>', keyboard: { inline_keyboard: [menuRow()] } };
  if (data === 'toolong') {
    return { text: 'Mã mục này quá dài cho nút bấm Telegram. Hãy mở AuditPro để xem mục đó.',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  if(readOnlyAccount(account)&&(data==='backup_now'||data.startsWith('fs:')))
    return {text:'Tài khoản chỉ được xem dữ liệu.',keyboard:{inline_keyboard:[menuRow()]}};
  if (data === 'backup_now') {
    const b = await createSnapshotBackup(env, account, 'Tạo từ Telegram');
    return backupsScreen(env, account, `✅ Đã tạo backup <code>${esc(b.id)}</code> gồm ${b.recordCount} bản ghi.`);
  }
  if (data.startsWith('af:')) return listScreen(env, account, 'findings', data.slice(3));
  if (data.startsWith('fs:')) {
    const rest = data.slice(3); const sep = rest.indexOf(':');
    const args=rest.slice(sep+1);
    const cut=args.indexOf(':');
    if(cut<1) return {text:'Nút cũ đã hết hiệu lực. Mở lại phát hiện.',keyboard:{inline_keyboard:[menuRow()]}};
    return updateFindingStatus(env,account,args.slice(cut+1),rest.slice(0,sep),chatType,args.slice(0,cut));
  }
  if (data.startsWith('v:')) {
    const rest = data.slice(2); const sep = rest.indexOf(':');
    const store = TG_CODE_STORE[rest.slice(0, sep)];
    if (store) return detailScreen(env, account, store, rest.slice(sep + 1), chatType);
  }
  return menuScreen(env, chatType, account);
}
async function isDuplicateTgUpdate(db,updateId){
  if(updateId==null)return false;
  const r=await db.prepare('INSERT OR IGNORE INTO telegram_updates(id,received) VALUES(?,?)').bind(String(updateId),nowISO()).run();
  return r.meta.changes===0;
}
async function handleTelegram(request, env) {
  await ensureSchema(env);
  const secret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (!secret) return new Response('Webhook secret chưa được cấu hình (bắt buộc).', { status: 503 });
  const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!timingSafeEqualStr(got, secret)) return new Response('Forbidden', { status: 403 });
  let update;
  try { update = await request.json(); } catch { return new Response('OK'); }
  if (update && await isDuplicateTgUpdate(env.DB,update.update_id)) return new Response('OK');
  try { return await processTelegramUpdate(request,env,update); }
  catch(error){
    if(update?.update_id!=null)await env.DB.prepare('DELETE FROM telegram_updates WHERE id=?').bind(String(update.update_id)).run();
    throw error;
  }
}
async function processTelegramUpdate(request,env,update){
  const origin = new URL(request.url).origin;

  if (update.callback_query) {
    const cq = update.callback_query; const cqMsg = cq.message || {};
    const chatId = cqMsg.chat ? String(cqMsg.chat.id) : '';
    const chatType = cqMsg.chat ? cqMsg.chat.type : '';
    if (!chatId) {
      await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
      return new Response('OK');
    }
    if (chatType !== 'private') {
      await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Chỉ hỗ trợ thao tác trong chat riêng với bot.', show_alert: true });
      return new Response('OK');
    }
    const account = await getLinkedAccount(env, chatId);
    if (account && account.telegram_user_id && cq.from && String(cq.from.id) !== String(account.telegram_user_id)) {
      await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: 'Tài khoản Telegram không khớp người liên kết.', show_alert: true });
      return new Response('OK');
    }
    await tgApi(env, 'answerCallbackQuery', { callback_query_id: cq.id });
    try {
      const screen = await routeTelegramCallback(env, account, String(cq.data || ''), chatType);
      await editTelegramTo(env, chatId, cqMsg.message_id, screen.text, screen.keyboard);
    } catch (err) {
      if(err instanceof SnapshotError) {
        await sendTelegramTo(env,chatId,'⚠️ '+esc(err.message));
        return new Response('OK');
      }
      console.error('Telegram callback error',err?.name);
      await sendTelegramTo(env, chatId, '❌ Không thể xử lý thao tác lúc này. Vui lòng thử lại sau (mã: TG_CALLBACK_ERR).');
    }
    return new Response('OK');
  }

  const msg = update.message;
  if (!msg || !msg.chat) return new Response('OK');
  const chatId = String(msg.chat.id); const chatType = msg.chat.type || '';
  const text = String(msg.text || '').trim();
  const firstToken = (text.split(/\s+/)[0] || '');
  const cmd = firstToken.startsWith('/') ? firstToken.split('@')[0].toLowerCase() : '';
  const arg = text.slice(firstToken.length).trim();

  try {
    if (cmd === '/id') {
      await sendTelegramTo(env, chatId, `Chat ID của bạn: <code>${esc(chatId)}</code>`);
      return new Response('OK');
    }
    if (cmd === '/link' || cmd === '/lienket') {
      if (chatType !== 'private') {
        await sendTelegramTo(env, chatId, '🔒 Vì lý do bảo mật, không được liên kết hoặc thao tác dữ liệu trong nhóm. Hãy nhắn tin riêng trực tiếp cho bot.');
        return new Response('OK');
      }
      const attemptKey = 'tglink:' + chatId;
      const sinceIso = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const fails = await env.DB.prepare(
        'SELECT COUNT(*) AS c FROM login_attempts WHERE attempt_key = ? AND success = 0 AND attempted_at > ?'
      ).bind(attemptKey, sinceIso).first();
      if (fails && Number(fails.c) >= 5) {
        await sendTelegramTo(env, chatId, '⏳ Quá nhiều lần nhập sai mã liên kết trong 15 phút. Vui lòng thử lại sau.');
        return new Response('OK');
      }
      const code = arg.replace(/\D/g, '');
      if (!/^\d{6}$/.test(code)) {
        await sendTelegramTo(env, chatId, 'Gõ /link kèm mã 6 số lấy trong AuditPro.\nVí dụ: <code>/link 123456</code>');
        return new Response('OK');
      }
      const codeHash = await sha256Hex('link:' + code);
      const row = await env.DB.prepare(
        `SELECT c.account_id, a.username, a.display_name, a.disabled
         FROM link_codes c JOIN accounts a ON a.id = c.account_id
         WHERE c.code_hash = ? AND c.used_at IS NULL AND c.expires_at > ?`
      ).bind(codeHash, nowISO()).first();
      if (!row || row.disabled) {
        await env.DB.prepare('INSERT INTO login_attempts (attempt_key, attempted_at, success) VALUES (?, ?, 0)')
          .bind(attemptKey, nowISO()).run();
        await sendTelegramTo(env, chatId, '❌ Mã liên kết sai hoặc đã hết hạn. Tạo mã mới trong AuditPro.');
        return new Response('OK');
      }
      const now = nowISO();
      // Atomic single-use claim: chống 2 chat dùng lại cùng mã liên kết khi gửi đồng thời
      const claimRes = await env.DB.prepare(
        'UPDATE link_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?'
      ).bind(now, codeHash, now).run();
      if (Number((claimRes && claimRes.meta && claimRes.meta.changes) || 0) < 1) {
        await sendTelegramTo(env, chatId, '❌ Mã liên kết đã được sử dụng hoặc hết hạn. Tạo mã mới trong AuditPro.');
        return new Response('OK');
      }
      await env.DB.prepare(
        `INSERT INTO telegram_links (chat_id, account_id, telegram_user_id, telegram_username, linked_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(chat_id) DO UPDATE SET account_id = excluded.account_id,
           telegram_user_id = excluded.telegram_user_id,
           telegram_username = excluded.telegram_username, linked_at = excluded.linked_at`
      ).bind(chatId, row.account_id, String((msg.from && msg.from.id) || ''),
        String((msg.from && msg.from.username) || ''), now).run();
      await writeLog(env, row.account_id, 'telegram_link', `chat ${chatId}`);
      const account = await getLinkedAccount(env, chatId);
      const screen = menuScreen(env, chatType, account);
      await sendTelegramTo(env, chatId,
        `✅ Đã liên kết chat này với tài khoản <b>@${esc(row.username)}</b>.\n\n${screen.text}`, screen.keyboard);
      return new Response('OK');
    }
    if (cmd === '/unlink') {
      if (chatType !== 'private') {
        await sendTelegramTo(env, chatId, '🔒 Chỉ hủy liên kết trong chat riêng với bot.');
        return new Response('OK');
      }
      const account = await getLinkedAccount(env, chatId);
      await env.DB.prepare('DELETE FROM telegram_links WHERE chat_id = ?').bind(chatId).run();
      if (account) await writeLog(env, account.id, 'telegram_unlink', `chat ${chatId}`);
      await sendTelegramTo(env, chatId, 'Đã hủy liên kết chat này. Bot không còn đọc được dữ liệu tài khoản từ chat này.');
      return new Response('OK');
    }

    const account = await getLinkedAccount(env, chatId);
    if (cmd === '/whoami') {
      await sendTelegramTo(env, chatId, account
        ? `Tài khoản đang liên kết: <b>${esc(account.display_name || account.username)}</b> (@${esc(account.username)})`
        : 'Chat này chưa liên kết tài khoản. Gõ /menu để xem cách liên kết.');
      return new Response('OK');
    }
    if (!account) {
      if(readOnlyAccount(account)&&(msg.photo||msg.document||['/taobackup','/taophathien','/ghichu'].includes(cmd))){
      await sendTelegramTo(env,chatId,'Tài khoản chỉ được xem dữ liệu.');
      return new Response('OK');
    }
    if (msg.photo || msg.document) {
        await sendTelegramTo(env, chatId, 'Chat này chưa liên kết tài khoản nên bot chưa lưu file. Gõ /menu để xem cách liên kết.');
        return new Response('OK');
      }
      const screen = (cmd === '/help') ? helpScreen(env, chatType, null) : menuScreen(env, chatType, null);
      await sendTelegramTo(env, chatId, screen.text, screen.keyboard);
      return new Response('OK');
    }

    if (chatType !== 'private' || (account.telegram_user_id && msg.from && String(msg.from.id) !== String(account.telegram_user_id))) {
      await sendTelegramTo(env, chatId, '⛔ Tài khoản Telegram không khớp người liên kết hoặc không phải chat riêng.');
      return new Response('OK');
    }
    if(readOnlyAccount(account)&&(msg.photo||msg.document||['/taobackup','/taophathien','/ghichu'].includes(cmd))){
      await sendTelegramTo(env,chatId,'Tài khoản chỉ được xem dữ liệu.');
      return new Response('OK');
    }
    if (msg.photo || msg.document) {
      await handleTelegramFile(env, account, msg, chatId);
      return new Response('OK');
    }
    let screen;
    if (cmd === '/start' || cmd === '/menu') screen = menuScreen(env, chatType, account);
    else if (cmd === '/app') {
      screen = { text: '📱 Bấm nút dưới để mở AuditPro ngay trong Telegram.',
        keyboard: mainKeyboard(env, chatType, account) };
    }
    else if (cmd === '/setup') {
      screen = account.role === 'admin'
        ? await setupTelegram(env, account, chatId, chatType, origin)
        : { text: 'Chỉ tài khoản admin mới chạy /setup.', keyboard: mainKeyboard(env, chatType, account) };
    }
    else if (cmd === '/help') screen = helpScreen(env, chatType, account);
    else if (cmd === '/tongquan' || cmd === '/health') screen = await overviewScreen(env, account);
    else if (cmd === '/ketoan' || cmd === '/accounting') screen = await accountingSummaryScreen(env, account);
    else if (cmd === '/thue' || cmd === '/vat') screen = await accountingTaxScreen(env, account);
    else if (cmd === '/soatloi' || cmd === '/soat') screen = await accountingCheckScreen(env, account);
    else if (cmd === '/stats') screen = await statsScreen(env, account);
    else if (cmd === '/kiemtoan' || cmd === '/audits') screen = await listScreen(env, account, 'audits');
    else if (cmd === '/phathien' || cmd === '/findings') screen = await listScreen(env, account, 'findings');
    else if (cmd === '/tailieu' || cmd === '/documents') screen = await listScreen(env, account, 'documents');
    else if (cmd === '/backup' || cmd === '/backups') screen = await backupsScreen(env, account);
    else if (cmd === '/taobackup') {
      const b = await createSnapshotBackup(env, account, 'Tạo từ Telegram');
      screen = await backupsScreen(env, account, `✅ Đã tạo backup <code>${esc(b.id)}</code> gồm ${b.recordCount} bản ghi.`);
    }
    else if (cmd === '/log' || cmd === '/dongbo') screen = await logsScreen(env, account);
    else if (cmd === '/tim' || cmd === '/search') screen = await searchScreen(env, account, arg);
    else if (cmd === '/taophathien') screen = await createFindingScreen(env, account, arg, chatType);
    else if (cmd === '/ghichu') screen = await createNoteScreen(env, account, arg);
    else if (cmd === '/ai' || cmd === '/hoiai') screen = await aiScreen(env, account, arg);
    else if (cmd) {
      screen = { text: 'Lệnh chưa hỗ trợ. Gõ /menu để thao tác bằng nút bấm.',
        keyboard: mainKeyboard(env, chatType, account) };
    }
    else if (text) screen = await searchScreen(env, account, text);
    else screen = menuScreen(env, chatType, account);
    await sendTelegramTo(env, chatId, screen.text, screen.keyboard);
  } catch (err) {
    if(err instanceof SnapshotError) {
      await sendTelegramTo(env,chatId,'⚠️ '+esc(err.message));
      return new Response('OK');
    }
    console.error('Telegram webhook error',err?.name);
    await sendTelegramTo(env, chatId, '❌ Lỗi hệ thống tạm thời. Vui lòng thử lại sau (mã: TG_INTERNAL_ERR).');
  }
  return new Response('OK');
}
