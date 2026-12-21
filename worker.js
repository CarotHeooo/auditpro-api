// AuditPro Backend — Cloudflare Worker + D1 (SQLite) + R2
// Giai đoạn 1: Sao lưu đám mây an toàn, đồng bộ 13 store & lưu file bằng chứng.
// LƯU Ý: Gọi Gemini API tiếp tục đi qua Vercel gemini-relay sẵn có của bạn (tránh lỗi vùng Cloudflare).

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
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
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

async function writeLog(env, action, detail) {
  try {
    await env.DB.prepare('INSERT INTO sync_log (action, detail, created_at) VALUES (?, ?, ?)')
      .bind(String(action), String(detail || '').slice(0, 500), new Date().toISOString())
      .run();
  } catch (_) {}
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // 1. Public health check
    if (request.method === 'GET' && path === '/health') {
      return jsonResp({ ok: true, service: 'auditpro-backend', version: '1.0', stores: ALLOWED_STORES.size }, 200, request, env);
    }

    // 2. Require Bearer token for all /api/* routes
    if (!isAuthorized(request, env)) {
      return jsonResp({ error: 'Unauthorized: thiếu hoặc sai AUTH_TOKEN.' }, 401, request, env);
    }

    const cl = Number(request.headers.get('Content-Length') || 0);
    if (cl > MAX_BODY_BYTES) {
      return jsonResp({ error: 'Payload vượt quá giới hạn 25MB.' }, 413, request, env);
    }

    try {
      // 3. POST /api/backup — Lưu bản sao lưu JSON đầy đủ lên R2 + metadata lên D1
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
        ALLOWED_STORES.forEach((s) => {
          if (Array.isArray(dataObj[s])) recordCount += dataObj[s].length;
        });

        await env.FILES.put(r2Key, serialized, {
          httpMetadata: { contentType: 'application/json; charset=utf-8' }
        });
        await env.DB.prepare(
          'INSERT INTO backups (id, schema_version, checksum_sha256, record_count, r2_key, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, schemaVersion, checksum, recordCount, r2Key, note, now).run();
        await writeLog(env, 'backup_create', `${id}: ${recordCount} bản ghi`);

        return jsonResp({ ok: true, id, checksum_sha256: checksum, record_count: recordCount, created_at: now }, 201, request, env);
      }

      // 4. GET /api/backups — Liệt kê các bản sao lưu
      if (request.method === 'GET' && path === '/api/backups') {
        const res = await env.DB.prepare(
          'SELECT id, schema_version, checksum_sha256, record_count, note, created_at FROM backups ORDER BY created_at DESC LIMIT 50'
        ).all();
        return jsonResp({ ok: true, backups: res.results || [] }, 200, request, env);
      }

      // 5. GET /api/backup/:id — Tải lại bản sao lưu + đối chiếu SHA-256
      if (request.method === 'GET' && path.startsWith('/api/backup/')) {
        const id = decodeURIComponent(path.slice('/api/backup/'.length));
        const meta = await env.DB.prepare('SELECT * FROM backups WHERE id = ?').bind(id).first();
        if (!meta) return jsonResp({ error: 'Không tìm thấy bản sao lưu.' }, 404, request, env);
        const obj = await env.FILES.get(meta.r2_key);
        if (!obj) return jsonResp({ error: 'File sao lưu trên R2 không tồn tại.' }, 404, request, env);
        const text = await obj.text();
        const actualSha = await sha256Hex(text);
        if (actualSha !== meta.checksum_sha256) {
          return jsonResp({ error: 'Cảnh báo toàn vẹn: SHA-256 không khớp!' }, 500, request, env);
        }
        return jsonResp({
          ok: true,
          id: meta.id,
          schema_version: meta.schema_version,
          checksum_sha256: actualSha,
          record_count: meta.record_count,
          created_at: meta.created_at,
          data: JSON.parse(text),
        }, 200, request, env);
      }

      // 6. POST /api/sync/push — Đồng bộ ghi nguyên tử theo batch vào D1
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
          stmts.push(
            env.DB.prepare(
              `INSERT INTO records (store, id, audit_id, data, updated_at, deleted)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(store, id) DO UPDATE SET
                 audit_id = excluded.audit_id,
                 data = excluded.data,
                 updated_at = excluded.updated_at,
                 deleted = excluded.deleted
               WHERE excluded.updated_at >= records.updated_at`
            ).bind(it.store, String(it.id), auditId, JSON.stringify(rec), updatedAt, deleted)
          );
        }
        await env.DB.batch(stmts);
        await writeLog(env, 'sync_push', `${stmts.length} bản ghi`);
        return jsonResp({ ok: true, upserted: stmts.length, server_time: now }, 200, request, env);
      }

      // 7. GET /api/sync/pull?since=<ISO> — Kéo thay đổi mới nhất về máy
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
          store: r.store,
          id: r.id,
          data: JSON.parse(r.data),
          updated_at: r.updated_at,
          deleted: Boolean(r.deleted),
        }));
        return jsonResp({ ok: true, count: items.length, server_time: new Date().toISOString(), items }, 200, request, env);
      }

      // 8. POST /api/files/upload — Lưu file bằng chứng (ảnh/PDF/Excel) lên R2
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
        return jsonResp({ ok: true, key, size: bin.length }, 201, request, env);
      }

      // 9. GET /api/files/:key — Tải file bằng chứng từ R2
      if (request.method === 'GET' && path.startsWith('/api/files/')) {
        const key = decodeURIComponent(path.slice('/api/files/'.length));
        const obj = await env.FILES.get(key);
        if (!obj) return jsonResp({ error: 'Không tìm thấy file.' }, 404, request, env);
        const ct = (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream';
        return new Response(obj.body, {
          status: 200,
          headers: { 'Content-Type': ct, ...corsHeaders(request, env) },
        });
      }

      return jsonResp({ error: 'Endpoint không tồn tại.' }, 404, request, env);
    } catch (err) {
      return jsonResp({ error: 'Lỗi server: ' + (err && err.message ? err.message : String(err)) }, 500, request, env);
    }
  }
};
