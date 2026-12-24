// Kiểm thử hồi quy API trên SQLite trong bộ nhớ (giả lập D1). Không gọi mạng ngoài.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker.js';

function d1() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async first(col) { const row = db.prepare(sql).get(...args) ?? null; return col && row ? row[col] : row; },
  });
  return { prepare: (s) => stmt(s), async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; }, async exec(s) { db.exec(s); } };
}
const files = new Map();
const FILES = { async put(k, v) { files.set(k, v); }, async delete(k) { files.delete(k); }, async get(k) { return files.has(k) ? { body: files.get(k), text: async () => files.get(k) } : null; } };
const env = { FILES, DB: d1(), AUTH_TOKEN: 'test-setup-token', ALLOWED_ORIGIN: 'https://example.test' };
const ctx = { waitUntil() {} };
async function call(method, path, { token, body } = {}) {
  const res = await worker.fetch(new Request('https://api.test' + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  }), env, ctx);
  return { status: res.status, data: await res.json().catch(() => null) };
}
let token;
test('health', async () => assert.equal((await call('GET', '/health')).status, 200));
test('chặn khi chưa đăng nhập', async () => assert.equal((await call('GET', '/api/sync/pull')).status, 401));
test('tạo admin đầu tiên và đăng nhập', async () => {
  const boot = await call('POST', '/api/auth/bootstrap', { token: 'test-setup-token', body: { username: 'admin', password: 'matkhau-thu-123' } });
  assert.ok(boot.status < 300, JSON.stringify(boot));
  const login = await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'matkhau-thu-123' } });
  assert.equal(login.status, 200, JSON.stringify(login));
  token = login.data.token; assert.ok(token);
  assert.equal((await call('GET', '/api/auth/me', { token })).status, 200);
});
test('sai mật khẩu bị từ chối', async () => assert.ok((await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'sai-mat-khau' } })).status >= 400));
test('đẩy rồi kéo dữ liệu đồng bộ', async () => {
  const push = await call('POST', '/api/sync/push', { token, body: { items: [{ store: 'findings', id: 'F1', data: { title: 'thu' } }] } });
  assert.equal(push.status, 200, JSON.stringify(push));
  const pull = await call('GET', '/api/sync/pull', { token });
  assert.equal(pull.status, 200);
  assert.match(JSON.stringify(pull.data), /F1/);
});
test('sao lưu và liệt kê', async () => {
  assert.equal((await call('POST', '/api/backup', { token, body: { data: { audits: [], findings: [{ id: 'F1' }] }, note: 't' } })).status, 201);
  assert.equal((await call('GET', '/api/backups', { token })).status, 200);
});
test('trạng thái AI', async () => assert.equal((await call('GET', '/api/ai/status', { token })).status, 200));
test('đăng xuất làm hết hiệu lực phiên', async () => {
  await call('POST', '/api/auth/logout', { token });
  assert.equal((await call('GET', '/api/auth/me', { token })).status, 401);
});
