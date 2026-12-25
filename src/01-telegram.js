      // --- Telegram theo tai khoan ---
      if (request.method === 'POST' && path === '/api/telegram/link-code') {
        const now = new Date();
        await env.DB.prepare('DELETE FROM link_codes WHERE account_id = ? OR expires_at <= ? OR used_at IS NOT NULL')
          .bind(account.id, now.toISOString()).run();
        let code = ''; let codeHash = '';
        for (let i = 0; i < 20; i++) {
          const _codeBuf = new Uint32Array(1); crypto.getRandomValues(_codeBuf); code = String(100000 + (_codeBuf[0] % 900000));
          codeHash = await sha256Hex('link:' + code);
          const exists = await env.DB.prepare('SELECT code_hash FROM link_codes WHERE code_hash = ?')
            .bind(codeHash).first();
          if (!exists) break;
          code = '';
        }
        if (!code) return jsonResp({ error: 'Không tạo được mã liên kết, thử lại.' }, 500, request, env);
        const expires = new Date(now.getTime() + 10 * 60000).toISOString();
        await env.DB.prepare(
          'INSERT INTO link_codes (code_hash, account_id, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)'
        ).bind(codeHash, account.id, expires, now.toISOString()).run();
        return jsonResp({ ok: true, code, expires_at: expires, command: `/link ${code}` }, 201, request, env);
      }
      if (request.method === 'DELETE' && path === '/api/telegram/link') {
        await env.DB.prepare('DELETE FROM telegram_links WHERE account_id = ?').bind(account.id).run();
        await writeLog(env, account.id, 'telegram_unlink_all', account.username);
        return jsonResp({ ok: true }, 200, request, env);
      }
      if (request.method === 'GET' && path === '/api/telegram/test') {
        const links = await env.DB.prepare('SELECT chat_id FROM telegram_links WHERE account_id = ?')
          .bind(account.id).all();
        if (!(links.results || []).length) {
          return jsonResp({ ok: false, error: 'Tài khoản chưa liên kết Telegram.' }, 409, request, env);
        }
        let sent = false;
        for (const r of links.results) {
          sent = await sendTelegramTo(env, r.chat_id,
            `✅ <b>AuditPro</b> đã kết nối Telegram cho tài khoản @${esc(account.username)}.`) || sent;
        }
        return jsonResp({ ok: sent }, sent ? 200 : 502, request, env);
      }
      if (request.method === 'POST' && path === '/api/telegram') {
        const body = await readJson(request) || {};
        const text = String(body.text || '').trim().slice(0, 4000);
        if (!text) return jsonResp({ ok: false, error: 'Nội dung báo cáo trống.' }, 400, request, env);
        const links = await env.DB.prepare('SELECT chat_id FROM telegram_links WHERE account_id = ?')
          .bind(account.id).all();
        if (!(links.results || []).length) {
          return jsonResp({ ok: false, error: 'Tài khoản chưa liên kết Telegram.' }, 409, request, env);
        }
        let sent = 0;
        for (const r of links.results) {
          const data = await tgApi(env, 'sendMessage', {
            chat_id: r.chat_id, text, link_preview_options: { is_disabled: true },
          });
          if (data && data.ok) sent++;
        }
        return jsonResp({ ok: sent > 0, sent }, sent ? 200 : 502, request, env);
      }
      if (request.method === 'POST' && path === '/api/telegram/set-webhook') {
        if (account.role !== 'admin') return jsonResp({ error: 'Chỉ admin mới cài webhook.' }, 403, request, env);
        const token = (env.TELEGRAM_BOT_TOKEN || '').trim();
        if (!token) return jsonResp({ error: 'Thiếu TELEGRAM_BOT_TOKEN.' }, 400, request, env);
        const secret = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();
        if (!secret) return jsonResp({ error: 'Thiếu TELEGRAM_WEBHOOK_SECRET trên Cloudflare — không cài webhook để tránh tự khóa (503).' }, 400, request, env);
        const webhookUrl = `${url.origin}/telegram/webhook`;
        const payload = { url: webhookUrl, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false, secret_token: secret };
        const data = await tgApi(env, 'setWebhook', payload);
        return jsonResp({ ok: Boolean(data.ok), webhook: webhookUrl, telegram: data }, data.ok ? 200 : 502, request, env);
      }
      if (request.method === 'GET' && path === '/api/telegram/info') {
        if (account.role !== 'admin') return jsonResp({ error: 'Chỉ admin mới xem thông tin bot.' }, 403, request, env);
        const [me, hook] = await Promise.all([tgApi(env, 'getMe', {}), tgApi(env, 'getWebhookInfo', {})]);
        return jsonResp({ ok: true, bot: me.result || null, webhook: hook.result || null }, 200, request, env);
      }

