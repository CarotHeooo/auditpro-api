
export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'GET' && path === '/health') {
      return jsonResp({ ok: true, service: 'auditpro-backend', version: '2.4.9', stores: ALLOWED_STORES.size,
        auth: 'admin-created-accounts', registration: false,
        telegram: Boolean((env.TELEGRAM_BOT_TOKEN || '').trim()) }, 200, request, env);
    }
    if (request.method === 'POST' && path === '/telegram/webhook') {
      return handleTelegram(request, env);
    }

    const cl = Number(request.headers.get('Content-Length') || 0);
    if (cl > MAX_BODY_BYTES) {
      return jsonResp({ error: 'Payload vượt quá giới hạn 16 MB.' }, 413, request, env);
    }

    try {
      await ensureSchema(env);

      if (request.method === 'POST' && path === '/api/auth/bootstrap') return await handleBootstrap(request, env);
      if (request.method === 'POST' && path === '/api/auth/login') return await handleLogin(request, env);
      if (path === '/api/auth/register') {
        return jsonResp({ error: 'AuditPro không có đăng ký. Admin tạo tài khoản cho người dùng.' }, 403, request, env);
      }

      // Thao tac webhook ky thuat: admin session hoac AUTH_TOKEN.
      const telegramOps = path === '/api/telegram/set-webhook' || path === '/api/telegram/info';
      let account = await getSessionAccount(request, env);
      if (!account && telegramOps && isAuthToken(request, env)) {
        account = { id: 'legacy', username: 'admin-token', role: 'admin', must_change_password: 0 };
      }
      if (!account) {
        return jsonResp({ error: 'Chưa đăng nhập hoặc phiên đã hết hạn.' }, 401, request, env);
      }

      if (request.method === 'GET' && path === '/api/auth/me') {
        const links = await env.DB.prepare('SELECT COUNT(*) AS c FROM telegram_links WHERE account_id = ?')
          .bind(account.id).first();
        return jsonResp({ ok: true, user: publicUser(account), telegram_linked: Boolean(links && links.c) },
          200, request, env);
      }
      if (request.method === 'POST' && path === '/api/auth/logout') {
        const tokenHash = await sha256Hex(bearerToken(request));
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
        return jsonResp({ ok: true }, 200, request, env);
      }
      if (request.method === 'POST' && path === '/api/auth/logout-all') {
        await env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(account.id).run();
        await writeLog(env, account.id, 'logout_all', account.username);
        return jsonResp({ ok: true, revoked_all: true }, 200, request, env);
      }
      if (request.method === 'GET' && path === '/api/auth/sessions') {
        const list = await env.DB.prepare(
          'SELECT id, created_at, expires_at, last_seen_at FROM sessions WHERE account_id = ? ORDER BY last_seen_at DESC'
        ).bind(account.id).all();
        return jsonResp({ ok: true, current_session_id: account.session_id, sessions: list.results || [] }, 200, request, env);
      }
      if (request.method === 'DELETE' && path.startsWith('/api/auth/sessions/')) {
        let sid; try { sid = decodeURIComponent(path.slice('/api/auth/sessions/'.length)); } catch (_) { return jsonResp({ error: 'ID phiên không hợp lệ.' }, 400, request, env); }
        await env.DB.prepare('DELETE FROM sessions WHERE id = ? AND account_id = ?').bind(sid, account.id).run();
        return jsonResp({ ok: true, revoked: sid }, 200, request, env);
      }
      if (request.method === 'POST' && path === '/api/auth/change-password') {
        const cpwKey = await sha256Hex(`change_pw|${account.id}`);
        const cpwSince = new Date(Date.now() - 15 * 60000).toISOString();
        const cpwFails = await env.DB.prepare(
          'SELECT COUNT(*) AS c FROM login_attempts WHERE attempt_key = ? AND success = 0 AND attempted_at > ?'
        ).bind(cpwKey, cpwSince).first();
        if (cpwFails && Number(cpwFails.c) >= 10) {
          return jsonResp({ error: 'Nhập sai mật khẩu hiện tại quá nhiều lần. Thử lại sau 15 phút.' }, 429, request, env);
        }
        const body = await readJson(request) || {};
        const current = String(body.current_password || '');
        const next = String(body.new_password || '');
        if (!validPassword(next)) return jsonResp({ error: 'Mật khẩu mới phải từ 8 ký tự.' }, 400, request, env);
        if (current === next) return jsonResp({ error: 'Mật khẩu mới phải khác mật khẩu hiện tại.' }, 400, request, env);
        const full = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(account.id).first();
        if (!full || !(await verifyPassword(current, full))) {
          await env.DB.prepare('INSERT INTO login_attempts (attempt_key, attempted_at, success) VALUES (?, ?, 0)')
            .bind(cpwKey, nowISO()).run();
          return jsonResp({ error: 'Mật khẩu hiện tại không đúng.' }, 401, request, env);
        }
        const pw = await hashPassword(next); const now = nowISO();
        await env.DB.batch([
          env.DB.prepare(
            `UPDATE accounts SET password_hash = ?, password_salt = ?, password_iterations = ?,
               must_change_password = 0, updated_at = ? WHERE id = ?`
          ).bind(pw.hash, pw.salt, pw.iterations, now, account.id),
          env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(account.id),
        ]);
        const session = await createSession(env, account.id);
        full.must_change_password = 0;
        await writeLog(env, account.id, 'change_password', account.username);
        return jsonResp({ ok: true, token: session.token, expires_at: session.expires_at, user: publicUser(full) },
          200, request, env);
      }
      if (account.must_change_password) {
        return jsonResp({ error: 'Phải đổi mật khẩu tạm trước khi dùng dữ liệu.', code: 'MUST_CHANGE_PASSWORD' },
          403, request, env);
      }

      if (path.startsWith('/api/admin/')) return await handleAdminUsers(request, env, account, path);

