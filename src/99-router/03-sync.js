      // --- Sync theo tai khoan ---
      if (request.method === 'POST' && path === '/api/sync/push') {
        const body = await readJson(request, MAX_JSON_BYTES);
        if (body && body.__bodyTooLarge) return jsonResp({ error: 'Gói đồng bộ vượt giới hạn 5 MB.' }, 413, request, env);
        const items = body && Array.isArray(body.items) ? body.items : [];
        if (!items.length) return jsonResp({ ok: true, upserted: 0, conflicts: [], server_time: nowISO() }, 200, request, env);
        if (items.length > 500) return jsonResp({ error: 'Mỗi lượt đồng bộ tối đa 500 bản ghi.' }, 400, request, env);
        const now = nowISO(); const stmts = []; const conflicts = [];
        for (const it of items) {
          if (!it || !ALLOWED_STORES.has(it.store) || !it.id) {
            return jsonResp({ error: `Store hoặc id không hợp lệ: ${it && it.store}/${it && it.id}` }, 400, request, env);
          }
          const rec = it.data && typeof it.data === 'object' ? it.data : { id: String(it.id) };
          // Server là nguồn sự thật về thời gian cập nhật (không tin tuyệt đối updated_at từ client)
          const serverUpdatedAt = now;
          const rawBase = it.base_updated_at ? String(it.base_updated_at) : '';
          const parsedBase = rawBase ? Date.parse(rawBase) : NaN;
          const baseUpdatedAt = (rawBase && Number.isFinite(parsedBase) && parsedBase <= Date.now() + 5 * 60000) ? new Date(parsedBase).toISOString() : '';
          const deleted = it.deleted ? 1 : 0;
          const auditId = String(rec.audit_id || rec.auditId || '');
          const upRes = await env.DB.prepare(
            it.force
              ? `INSERT INTO records (account_id, store, id, audit_id, data, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(account_id, store, id) DO UPDATE SET
                   audit_id = excluded.audit_id, data = excluded.data,
                   updated_at = excluded.updated_at, deleted = excluded.deleted`
              : `INSERT INTO records (account_id, store, id, audit_id, data, updated_at, deleted)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(account_id, store, id) DO UPDATE SET
                   audit_id = excluded.audit_id, data = excluded.data,
                   updated_at = excluded.updated_at, deleted = excluded.deleted
                 WHERE ? <> '' AND records.updated_at <= ?`
          ).bind(
            ...(it.force
              ? [account.id, it.store, String(it.id), auditId, JSON.stringify(rec), serverUpdatedAt, deleted]
              : [account.id, it.store, String(it.id), auditId, JSON.stringify(rec), serverUpdatedAt, deleted, baseUpdatedAt, baseUpdatedAt])
          ).run();
          const changed = Number((upRes && upRes.meta && upRes.meta.changes) || 0);
          if (changed > 0) {
            stmts.push(1);
          } else {
            const cur = await env.DB.prepare(
              'SELECT updated_at FROM records WHERE account_id = ? AND store = ? AND id = ?'
            ).bind(account.id, it.store, String(it.id)).first();
            conflicts.push({
              store: it.store,
              id: String(it.id),
              server_updated_at: cur ? cur.updated_at : '',
              reason: baseUpdatedAt ? 'stale_base_updated_at' : 'missing_base_updated_at'
            });
          }
        }
        await writeLog(env, account.id, 'sync_push', `${stmts.length} bản ghi${conflicts.length ? `, ${conflicts.length} xung đột` : ''}`);
        return jsonResp({ ok: true, upserted: stmts.length, conflicts, server_time: now }, 200, request, env);
      }
      if (request.method === 'GET' && path === '/api/sync/pull') {
        const serverTime = nowISO();
        const sinceRaw = url.searchParams.get('since') || '1970-01-01T00:00:00.000Z';
        const sinceParts = String(sinceRaw).split('|');
        const since = sinceParts[0] || '1970-01-01T00:00:00.000Z';
        const sinceStore = sinceParts[1] || '';
        const sinceId = sinceParts.slice(2).join('|') || '';
        const cursorCond = sinceStore
          ? '(updated_at > ? OR (updated_at = ? AND (store > ? OR (store = ? AND id > ?))))'
          : 'updated_at > ?';
        const cursorBinds = sinceStore ? [since, since, sinceStore, sinceStore, sinceId] : [since];
        const storeFilter = url.searchParams.get('store') || '';
        const rawLimit = Number(url.searchParams.get('limit'));
        const limit = (Number.isFinite(rawLimit) && rawLimit >= 1) ? Math.min(500, Math.floor(rawLimit)) : 500;
        let res;
        if (storeFilter) {
          if (!ALLOWED_STORES.has(storeFilter)) return jsonResp({ error: 'Tên store không hợp lệ.' }, 400, request, env);
          res = await env.DB.prepare(
            `SELECT store, id, data, updated_at, deleted FROM records WHERE account_id = ? AND store = ? AND ${cursorCond} ORDER BY updated_at ASC, store ASC, id ASC LIMIT ?`
          ).bind(account.id, storeFilter, ...cursorBinds, limit + 1).all();
        } else {
          res = await env.DB.prepare(
            `SELECT store, id, data, updated_at, deleted FROM records WHERE account_id = ? AND ${cursorCond} ORDER BY updated_at ASC, store ASC, id ASC LIMIT ?`
          ).bind(account.id, ...cursorBinds, limit + 1).all();
        }
        const rows = res.results || [];
        const hasMore = rows.length > limit;
        const page = hasMore ? rows.slice(0, limit) : rows;
        const items = page.map((r) => ({
          store: r.store, id: r.id, data: parseRecordData(r),
          updated_at: r.updated_at, deleted: Boolean(r.deleted),
        }));
        const lastIt = items.length ? items[items.length - 1] : null;
        const nextSince = lastIt ? (hasMore ? `${lastIt.updated_at}|${lastIt.store}|${lastIt.id}` : lastIt.updated_at) : since;
        return jsonResp({ ok: true, count: items.length, has_more: hasMore, next_since: nextSince, server_time: serverTime, items }, 200, request, env);
      }

