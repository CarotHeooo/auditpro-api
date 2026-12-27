const AI_RATE_LIMIT_PER_MIN = 15;
const AI_RATE_LIMIT_PER_DAY = 120;
async function checkAiRateLimit(env, accountId, actionName) {
  try {
    const accId = String(accountId || '');
    if (!accId) return { ok: false, retryAfter: 60, msg: 'Thiếu định danh tài khoản để kiểm tra hạn mức AI.' };
    const nowMs = Date.now();
    const nowStr = new Date(nowMs).toISOString();
    const minSince = new Date(nowMs - 60 * 1000).toISOString();
    const daySince = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
    const slotDetail = 'reserved:' + randomId('rl');
    const act = String(actionName || 'ai_chat');
    // Atomic reserve-before-call: insert slot only if under BOTH per-minute and per-day limits.
    const ins = await env.DB.prepare(
      `INSERT INTO sync_log (account_id, action, detail, created_at)
       SELECT ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM sync_log WHERE account_id = ? AND action IN ('ai_chat','telegram_ai') AND created_at >= ?) < ?
         AND (SELECT COUNT(*) FROM sync_log WHERE account_id = ? AND action IN ('ai_chat','telegram_ai') AND created_at >= ?) < ?`
    ).bind(
      accId, act, slotDetail, nowStr,
      accId, minSince, AI_RATE_LIMIT_PER_MIN,
      accId, daySince, AI_RATE_LIMIT_PER_DAY
    ).run();
    const changed = Number((ins && ins.meta && ins.meta.changes) || 0);
    if (changed > 0) return { ok: true, slotDetail, action: act };
    // Window is rolling. Use the event that must expire, even when both limits apply.
    const rows=(await env.DB.prepare(
      "SELECT created_at FROM sync_log WHERE account_id=? AND action IN ('ai_chat','telegram_ai') AND created_at>=? ORDER BY created_at DESC LIMIT ?"
    ).bind(accId,daySince,AI_RATE_LIMIT_PER_DAY).all()).results;
    const wait=(count,ms)=>rows.length<count?0:Math.max(0,Math.ceil((Date.parse(rows[count-1].created_at)+ms-nowMs+1)/1000));
    const minute=wait(AI_RATE_LIMIT_PER_MIN,60000),day=wait(AI_RATE_LIMIT_PER_DAY,86400000);
    const retryAfter=Math.max(1,minute,day);
    return {ok:false,retryAfter,msg:'Đã đạt hạn mức AI '+(day?'24 giờ':'theo phút')+'. Thử lại sau '+retryAfter+' giây.'};
  } catch (_) {
    return { ok: false, retryAfter: 30, msg: 'Không kiểm tra được hạn mức AI lúc này. Vui lòng thử lại sau.' };
  }
}
async function releaseAiRateLimitSlot(env, accountId, actionName, slotDetail) {
  if (!accountId || !slotDetail) return;
  try {
    await env.DB.prepare('DELETE FROM sync_log WHERE account_id = ? AND action = ? AND detail = ?')
      .bind(String(accountId), String(actionName || 'ai_chat'), String(slotDetail)).run();
  } catch (_) { console.warn('[AuditPro] releaseQuota'); }
}
async function createSession(env, accountId) {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400000);
  try {
    await env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now.toISOString()).run();
  } catch (_) { console.warn('[AuditPro] sessionCleanup'); }
  await env.DB.prepare(
    'INSERT INTO sessions (id, token_hash, account_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(randomId('ses'), tokenHash, accountId, now.toISOString(), expires.toISOString(), now.toISOString()).run();
  return { token, expires_at: expires.toISOString() };
}
async function getSessionAccount(request, env) {
  const token = bearerToken(request);
  if (!token || token.length < 20) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.expires_at AS session_expires_at, a.*
     FROM sessions s JOIN accounts a ON a.id = s.account_id
     WHERE s.token_hash = ?`).bind(tokenHash).first();
  if (!row || row.disabled || String(row.session_expires_at) <= nowISO()) return null;
  try {
    const lastSeenMs = row.last_seen_at ? Date.parse(String(row.last_seen_at)) : 0;
    if (!Number.isFinite(lastSeenMs) || Date.now() - lastSeenMs > 15 * 60000) {
      await env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
        .bind(nowISO(), row.session_id).run();
    }
  } catch (_) { console.warn('[AuditPro] sessionTouch'); }
  return row;
}
async function readJson(request, maxBytes) {
  const limit = Number(maxBytes) || MAX_JSON_BYTES;
  try {
    if (!request.body) return null;
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        try { await reader.cancel(); } catch (_) { console.warn('[AuditPro] cancelReader'); }
        return { __bodyTooLarge: true, limit };
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { merged.set(c, offset); offset += c.byteLength; }
    const text = new TextDecoder().decode(merged);
    if (!text) return null;
    return JSON.parse(text);
  } catch (_) { return null; }
}
