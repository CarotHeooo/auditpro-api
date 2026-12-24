      // --- Backup theo tai khoan ---
      if (request.method === 'POST' && path === '/api/backup') {
        const body = await readJson(request, MAX_JSON_BYTES);
        if (body && body.__bodyTooLarge) return jsonResp({ error: 'Bản sao lưu vượt giới hạn 5 MB.' }, 413, request, env);
        if (!body) return jsonResp({ error: 'JSON không hợp lệ.' }, 400, request, env);
        const dataObj = (body.data && typeof body.data === 'object' && !Array.isArray(body.data)) ? body.data : body;
        if (!dataObj || !Array.isArray(dataObj.audits) || !Array.isArray(dataObj.findings)) {
          return jsonResp({ error: 'Backup thiếu mảng audits hoặc findings.' }, 400, request, env);
        }
        const clean = {};
        let recordCount = 0;
        ALLOWED_STORES.forEach((s) => {
          clean[s] = Array.isArray(dataObj[s]) ? dataObj[s] : [];
          recordCount += clean[s].length;
        });
        const serialized = JSON.stringify(clean);
        const checksum = await sha256Hex(serialized);
        const now = nowISO();
        const id = `bk_${now.replace(/[^0-9]/g, '').slice(0, 14)}_${checksum.slice(0, 8)}_${account.id.slice(-6)}`;
        const r2Key = `backups/${account.id}/${id}.json`;
        await env.FILES.put(r2Key, serialized, { httpMetadata: { contentType: 'application/json; charset=utf-8' } });
        await env.DB.prepare(
          'INSERT INTO backups (id, account_id, schema_version, checksum_sha256, record_count, r2_key, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, account.id, Number(body.schema_version) || 4, checksum, recordCount, r2Key,
          String(body.note || '').slice(0, 200), now).run();
        await writeLog(env, account.id, 'backup_create', `${id}: ${recordCount} bản ghi`);
        await notifyAccount(ctx, env, account.id,
          `✅ <b>AuditPro Backup</b>\nTài khoản: @${esc(account.username)}\nID: <code>${esc(id)}</code>\nBản ghi: <b>${recordCount}</b>\nGiờ Việt Nam: ${esc(formatDateTimeVN(now))}`);
        return jsonResp({ ok: true, id, checksum_sha256: checksum, record_count: recordCount, created_at: now },
          201, request, env);
      }
      if (request.method === 'GET' && path === '/api/backups') {
        const res = await env.DB.prepare(
          `SELECT id, schema_version, checksum_sha256, record_count, note, created_at
           FROM backups WHERE account_id = ? ORDER BY created_at DESC LIMIT 50`
        ).bind(account.id).all();
        return jsonResp({ ok: true, backups: res.results || [] }, 200, request, env);
      }
      if (request.method === 'DELETE' && path.startsWith('/api/backup/')) {
        let id; try { id = decodeURIComponent(path.slice('/api/backup/'.length)); } catch (_) { return jsonResp({ error: 'ID bản sao lưu không hợp lệ.' }, 400, request, env); }
        const meta = await env.DB.prepare('SELECT * FROM backups WHERE id = ? AND account_id = ?').bind(id, account.id).first();
        if (!meta) return jsonResp({ error: 'Không tìm thấy bản sao lưu trong tài khoản này.' }, 404, request, env);
        await env.DB.prepare('DELETE FROM backups WHERE id = ? AND account_id = ?').bind(id, account.id).run();
        if (meta.r2_key) { try { await env.FILES.delete(meta.r2_key); } catch (_) {} }
        await writeLog(env, account.id, 'backup_delete', id);
        return jsonResp({ ok: true, deleted_backup: id }, 200, request, env);
      }
      if (request.method === 'DELETE' && path === '/api/backups') {
        const res = await env.DB.prepare('SELECT id, r2_key FROM backups WHERE account_id = ?').bind(account.id).all();
        const rows = res.results || [];
        for (const row of rows) { if (row.r2_key) await env.FILES.delete(row.r2_key); }
        await env.DB.prepare('DELETE FROM backups WHERE account_id = ?').bind(account.id).run();
        await writeLog(env, account.id, 'backup_delete_all', String(rows.length));
        return jsonResp({ ok: true, deleted_backups: rows.length }, 200, request, env);
      }
      if (request.method === 'DELETE' && path === '/api/cloud-data') {
        const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?').bind(account.id).first();
        await env.DB.prepare('DELETE FROM records WHERE account_id = ?').bind(account.id).run();
        let deletedFiles = 0;
        let cursor;
        do {
          const listed = await env.FILES.list({ prefix: `evidence/${account.id}/`, cursor });
          for (const obj of (listed.objects || [])) { await env.FILES.delete(obj.key); deletedFiles++; }
          cursor = listed.truncated ? listed.cursor : undefined;
        } while (cursor);
        await writeLog(env, account.id, 'cloud_data_delete', `${Number(cnt && cnt.n) || 0} records, ${deletedFiles} files`);
        return jsonResp({ ok: true, deleted_records: Number(cnt && cnt.n) || 0, deleted_files: deletedFiles }, 200, request, env);
      }
      if (request.method === 'GET' && path.startsWith('/api/backup/')) {
        let id; try { id = decodeURIComponent(path.slice('/api/backup/'.length)); } catch (_) { return jsonResp({ error: 'ID bản sao lưu không hợp lệ.' }, 400, request, env); }
        const meta = await env.DB.prepare('SELECT * FROM backups WHERE id = ? AND account_id = ?')
          .bind(id, account.id).first();
        if (!meta) return jsonResp({ error: 'Không tìm thấy bản sao lưu trong tài khoản này.' }, 404, request, env);
        const obj = await env.FILES.get(meta.r2_key);
        if (!obj) return jsonResp({ error: 'File sao lưu trên R2 không tồn tại.' }, 404, request, env);
        const text = await obj.text();
        const actualSha = await sha256Hex(text);
        if (actualSha !== meta.checksum_sha256) {
          await notifyAccount(ctx, env, account.id,
            `🚨 <b>Cảnh báo toàn vẹn backup</b>\nID: <code>${esc(id)}</code>\nSHA-256 không khớp!`);
          return jsonResp({ error: 'Cảnh báo toàn vẹn: SHA-256 không khớp!' }, 500, request, env);
        }
        let parsedData;
        try { parsedData = JSON.parse(text); } catch (_) {
          return jsonResp({ error: 'Dữ liệu bản sao lưu không phải JSON hợp lệ.' }, 500, request, env);
        }
        return jsonResp({ ok: true, id: meta.id, schema_version: meta.schema_version,
          checksum_sha256: actualSha, record_count: meta.record_count,
          created_at: meta.created_at, data: parsedData }, 200, request, env);
      }

