      // --- Files R2 theo tai khoan ---
      if (request.method === 'GET' && path === '/api/files') {
        const listed = await env.FILES.list({ prefix: `evidence/${account.id}/`, limit: 200 });
        const files = (listed && Array.isArray(listed.objects) ? listed.objects : []).map((o) => ({
          key: o.key,
          size: o.size,
          uploaded: o.uploaded ? (typeof o.uploaded === 'string' ? o.uploaded : new Date(o.uploaded).toISOString()) : null
        }));
        return jsonResp({ ok: true, files }, 200, request, env);
      }
      if (request.method === 'POST' && path === '/api/files/upload') {
        const body = await readJson(request, MAX_BODY_BYTES);
        if (body && body.__bodyTooLarge) return jsonResp({ error: 'File upload vượt giới hạn kích thước.' }, 413, request, env);
        const payload = body || {};
        const name = safeFileName(payload.name);
        const contentType = String(payload.contentType || 'application/octet-stream');
        const b64 = String(payload.base64 || '');
        if (!b64) return jsonResp({ error: 'Thiếu dữ liệu file base64.' }, 400, request, env);
        let bin;
        try { bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); }
        catch (_) { return jsonResp({ error: 'Dữ liệu base64 không hợp lệ.' }, 400, request, env); }
        const check = verifyUploadBytes(name, contentType, bin);
        if (!check.ok) return jsonResp({ error: check.error }, 400, request, env);
        const _rand = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID().slice(0, 8) : Math.random().toString(16).slice(2, 10);
        const key = `evidence/${account.id}/${Date.now()}_${_rand}_${name}`;
        await env.FILES.put(key, bin, { httpMetadata: { contentType: check.contentType } });
        await writeLog(env, account.id, 'file_upload', `${key} (${bin.length} bytes)`);
        await notifyAccount(ctx, env, account.id,
          `📎 <b>File bằng chứng</b>\nTài khoản: @${esc(account.username)}\n<code>${esc(key)}</code>\n${bin.length} bytes`);
        return jsonResp({ ok: true, key, size: bin.length }, 201, request, env);
      }
      if (request.method === 'DELETE' && path.startsWith('/api/files/')) {
        const key = safeDecodePathParam(path.slice('/api/files/'.length));
        if (key === null) return jsonResp({ error: 'Khóa file không hợp lệ.' }, 400, request, env);
        if (!key.startsWith(`evidence/${account.id}/`)) {
          return jsonResp({ error: 'Không tìm thấy file trong tài khoản này.' }, 404, request, env);
        }
        await env.FILES.delete(key);
        await writeLog(env, account.id, 'file_delete', key);
        return jsonResp({ ok: true, deleted: key }, 200, request, env);
      }
      if (request.method === 'GET' && path.startsWith('/api/files/')) {
        let key; try { key = decodeURIComponent(path.slice('/api/files/'.length)); } catch (_) { return jsonResp({ error: 'Khóa file không hợp lệ.' }, 400, request, env); }
        if (!key.startsWith(`evidence/${account.id}/`)) {
          return jsonResp({ error: 'Không tìm thấy file trong tài khoản này.' }, 404, request, env);
        }
        const obj = await env.FILES.get(key);
        if (!obj) return jsonResp({ error: 'Không tìm thấy file.' }, 404, request, env);
        const ct = (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream';
        const dlName = safeFileName(key.split('/').pop() || 'file');
        return new Response(obj.body, {
          status: 200,
          headers: {
            'Content-Type': ct,
            'Content-Disposition': `attachment; filename="${dlName}"`,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, no-store',
            ...corsHeaders(request, env),
          }
        });
      }

