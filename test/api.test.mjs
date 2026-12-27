// Kiểm thử hồi quy API trên SQLite trong bộ nhớ (giả lập D1). Yêu cầu Node >= 22 (node:sqlite).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker.js';

function createD1() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async run() {
      const r = db.prepare(sql).run(...args);
      return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid || 0) } };
    },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async first(col) {
      const row = db.prepare(sql).get(...args) ?? null;
      return col && row ? row[col] : row;
    },
  });
  return {
    _db: db,
    prepare: (s) => stmt(s),
    async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; },
    async exec(s) { db.exec(s); },
  };
}

function createMockFiles() {
  const map = new Map();
  return {
    _map: map,
    async put(k, v, opts) { map.set(k, { body: v, httpMetadata: opts && opts.httpMetadata }); },
    async delete(k) { map.delete(k); },
    async get(k) {
      const item = map.get(k);
      if (!item) return null;
      return { body: item.body, httpMetadata: item.httpMetadata, text: async () => String(item.body) };
    },
    async list({ prefix = '' } = {}) {
      const objects = [];
      for (const key of map.keys()) {
        if (key.startsWith(prefix)) objects.push({key,size:Buffer.byteLength(map.get(key).body)});
      }
      return { objects, truncated: false };
    },
  };
}

function createHarness(extraEnv = {}) {
  const DB = createD1();
  const FILES = createMockFiles();
  const env = {
    DB,
    FILES,
    AUTH_TOKEN: 'test-setup-token',
    ALLOWED_ORIGIN: 'https://example.test',
    TELEGRAM_WEBHOOK_SECRET: 'tg-secret-123',
    ...extraEnv,
  };
  const ctx = { waitUntil() {} };
  async function call(method, path, { token, body, headers = {} } = {}) {
    const res = await worker.fetch(new Request('https://api.test' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), env, ctx);
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) {}
    return { status: res.status, headers: res.headers, data, text };
  }
  async function bootstrapAndLogin(username = 'admin', password = 'matkhau-thu-123') {
    const boot = await call('POST', '/api/auth/bootstrap', {
      token: 'test-setup-token',
      body: { username, password },
    });
    assert.ok(boot.status < 300, JSON.stringify(boot));
    const login = await call('POST', '/api/auth/login', { body: { username, password } });
    assert.equal(login.status, 200, JSON.stringify(login));
    return { token: login.data.token, user: login.data.user };
  }
  return { env, DB, FILES, call, bootstrapAndLogin };
}

test('health trả phiên bản 2.4.22', async () => {
  const h = createHarness();
  const r = await h.call('GET', '/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.version, '2.4.22');
});

test('chặn khi chưa đăng nhập', async () => {
  const h = createHarness();
  assert.equal((await h.call('GET', '/api/sync/pull')).status, 401);
});

test('CORS localhost chỉ bật khi ALLOW_LOCALHOST=1', async () => {
  const hProd = createHarness();
  const r1 = await hProd.call('GET', '/health', { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(r1.headers.get('Access-Control-Allow-Origin'), 'https://example.test');
  const hDev = createHarness({ ALLOW_LOCALHOST: '1' });
  const r2 = await hDev.call('GET', '/health', { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(r2.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173');
});

test('tạo admin đầu tiên, đăng nhập, sai mật khẩu bị từ chối và đăng xuất', async () => {
  const h = createHarness();
  const { token } = await h.bootstrapAndLogin();
  assert.equal((await h.call('GET', '/api/auth/me', { token })).status, 200);
  assert.ok((await h.call('POST', '/api/auth/login', { body: { username: 'admin', password: 'sai' } })).status >= 400);
  await h.call('POST', '/api/auth/logout', { token });
  assert.equal((await h.call('GET', '/api/auth/me', { token })).status, 401);
});

test('cách ly dữ liệu và file giữa 2 tài khoản', async () => {
  const h = createHarness();
  const admin = await h.bootstrapAndLogin('admin', 'matkhau-thu-123');
  const createU2 = await h.call('POST', '/api/admin/users', {
    token: admin.token,
    body: { username: 'user2', password: 'user2-pass-123', role: 'user', display_name: 'User 2' },
  });
  assert.equal(createU2.status, 201, JSON.stringify(createU2));
  const loginU2 = await h.call('POST', '/api/auth/login', {
    body: { username: 'user2', password: 'user2-pass-123' },
  });
  assert.equal(loginU2.status, 200);
  const u2Token = loginU2.data.token;
  // Đổi mật khẩu tạm bắt buộc trước khi gọi API dữ liệu (tránh 403 MUST_CHANGE_PASSWORD)
  const chgU2 = await h.call('POST', '/api/auth/change-password', {
    token: u2Token,
    body: { current_password: 'user2-pass-123', new_password: 'user2-new-pass-456' },
  });
  assert.equal(chgU2.status, 200, JSON.stringify(chgU2));

  const newToken = chgU2.data.token;
  assert.ok(newToken);
  assert.equal((await h.call('GET', '/api/sync/pull', { token: u2Token })).status, 401);
  await h.call('POST', '/api/sync/push', {
    token: admin.token,
    body: { items: [{ store: 'findings', id: 'F-ADMIN', data: { title: 'rieng admin' } }] },
  });
  const own = await h.call('GET', '/api/sync/pull', { token: admin.token });
  assert.equal(own.status, 200);
  assert.match(JSON.stringify(own.data), /F-ADMIN/);
  const pullU2 = await h.call('GET', '/api/sync/pull', { token: newToken });
  assert.equal(pullU2.status, 200);
  assert.doesNotMatch(JSON.stringify(pullU2.data), /F-ADMIN/);

  const adminId = admin.user.id;
  await h.FILES.put(`evidence/${adminId}/secret.txt`, 'mat');
  const listU2 = await h.call('GET', '/api/files', { token: newToken });
  assert.equal(listU2.status, 200);
  assert.doesNotMatch(JSON.stringify(listU2.data), /secret\.txt/);
  const getU2 = await h.call('GET', `/api/files/${encodeURIComponent(`evidence/${adminId}/secret.txt`)}`, { token: newToken });
  assert.equal(getU2.status, 404);
});

test('upload chặn sai MIME/ext và sai magic bytes', async () => {
  const h = createHarness();
  const { token } = await h.bootstrapAndLogin();
  const fakePdf = Buffer.from('not-a-pdf').toString('base64');
  const badMagic = await h.call('POST', '/api/files/upload', {
    token,
    body: { name: 'test.pdf', contentType: 'application/pdf', base64: fakePdf },
  });
  assert.equal(badMagic.status, 400);

  const badMime = await h.call('POST', '/api/files/upload', {
    token,
    body: { name: 'photo.png', contentType: 'application/pdf', base64: fakePdf },
  });
  assert.equal(badMime.status, 400);
});

test('GET /api/files và DELETE /api/cloud-data dùng mock FILES.list()', async () => {
  const h = createHarness();
  const { token, user } = await h.bootstrapAndLogin();
  await h.FILES.put(`evidence/${user.id}/doc1.txt`, 'abc');
  const listed = await h.call('GET', '/api/files', { token });
  assert.equal(listed.status, 200);
  assert.match(JSON.stringify(listed.data), /doc1\.txt/);

  const del = await h.call('DELETE', '/api/cloud-data', { token });
  assert.equal(del.status, 200);
  assert.equal(del.data.deleted_files, 1);
  assert.equal(h.FILES._map.size, 0);
});

test('Telegram webhook từ chối sai secret', async () => {
  const h = createHarness();
  const r = await h.call('POST', '/telegram/webhook', {
    headers: { 'X-Telegram-Bot-Api-Secret-Token': 'wrong-secret' },
    body: { update_id: 1 },
  });
  assert.equal(r.status, 403);
});

test('AI chat không trừ quota khi chưa cấu hình secret hoặc thiếu vision', async () => {
  const h = createHarness();
  const { token } = await h.bootstrapAndLogin();
  const r1 = await h.call('POST', '/api/ai/chat', { token, body: { userText: 'Xin chào' } });
  assert.equal(r1.status, 503);
  assert.equal(r1.data.code, 'NO_AI_SECRETS');
  const row1 = h.DB._db.prepare("SELECT COUNT(*) AS c FROM sync_log WHERE action IN ('ai_chat','telegram_ai')").get();
  assert.equal(Number(row1.c), 0);

  const hTextOnly = createHarness({ GROQ_API_KEY: 'dummy-key', GROQ_VISION_MODEL: '' });
  const a2 = await hTextOnly.bootstrapAndLogin();
  const r2 = await hTextOnly.call('POST', '/api/ai/chat', {
    token: a2.token,
    body: { userText: 'Đọc hóa đơn', imagesBase64: ['data:image/png;base64,iVBORw0KGgo='] },
  });
  assert.equal(r2.status, 503);
  assert.equal(r2.data.code, 'OCR_NO_VISION_PROVIDER');
  const row2 = hTextOnly.DB._db.prepare("SELECT COUNT(*) AS c FROM sync_log WHERE action IN ('ai_chat','telegram_ai')").get();
  assert.equal(Number(row2.c), 0);
});

test('AI rate-limit 15/phút và 120/24 giờ (tính chung ai_chat và telegram_ai)', async () => {
  const h = createHarness({ GEMINI_API_KEY: 'dummy-key' });
  const { token, user } = await h.bootstrapAndLogin();
  const now = new Date().toISOString();
  const ins = h.DB._db.prepare('INSERT INTO sync_log (account_id, action, detail, created_at) VALUES (?, ?, ?, ?)');
  for (let i = 0; i < 15; i++) ins.run(user.id, i % 2 === 0 ? 'ai_chat' : 'telegram_ai', 'test', now);
  const rMin = await h.call('POST', '/api/ai/chat', { token, body: { userText: 'test limit min' } });
  assert.equal(rMin.status, 429);
  assert.equal(rMin.data.code, 'RATE_LIMITED');

  // Chuyển các bản ghi cũ hơn 1 phút nhưng còn trong 24 giờ và nâng lên 120
  const old = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  h.DB._db.prepare('DELETE FROM sync_log').run();
  for (let i = 0; i < 120; i++) ins.run(user.id, 'ai_chat', 'test', old);
  const rDay = await h.call('POST', '/api/ai/chat', { token, body: { userText: 'test limit day' } });
  assert.equal(rDay.status, 429);
  assert.equal(rDay.data.code, 'RATE_LIMITED');
  assert.ok(rDay.data.retry_after>85790 && rDay.data.retry_after<=85801);assert.equal(Number(rDay.headers.get('retry-after')),rDay.data.retry_after);
});

test('OCR từ chối ảnh sai định dạng trước khi gọi text-only', async () => {
  const h = createHarness({ GEMINI_API_KEY: 'dummy-key' });
  const { token } = await h.bootstrapAndLogin();
  const r = await h.call('POST', '/api/ai/chat', {
    token,
    body: { userText: 'Đọc ảnh', imagesBase64: ['https://evil.example/a.png'] },
  });
  assert.equal(r.status, 502);
  assert.equal(r.data.code, 'OCR_VISION_UNAVAILABLE');
  const row = h.DB._db.prepare("SELECT COUNT(*) AS c FROM sync_log WHERE action = 'ai_chat'").get();
  assert.equal(Number(row.c), 0); // Slot được hoàn lại sau khi mọi provider đều lỗi
});
test('Company roles, concurrency, replay and proof',async()=>{
const h=createHarness(),a=await h.bootstrapAndLogin()
async function user(username){
 const password='secret-test-111'
 await h.call('POST','/api/admin/users',{token:a.token,body:{username,password,role:'user',display_name:username}})
 const l=await h.call('POST','/api/auth/login',{body:{username,password}})
 const c=await h.call('POST','/api/auth/change-password',{token:l.data.token,body:{current_password:password,new_password:'new-password-456'}})
 return {token:c.data.token,user:l.data.user}
}
const b=await user('reviewer'),c=await user('payer')
const team={maker:a.user.id,reviewer:b.user.id,payer:c.user.id}
h.env.APPROVAL_TEAMS=JSON.stringify({A:team,B:{...team,payer:b.user.id}})
const get=async(x,company)=>h.call('GET','/api/approvals?company='+company,{token:x.token})
const post=async(x,action,extra={})=>(await h.call('POST','/api/approvals',{token:x.token,body:{company:'A',ref:'PC1',party:'Nhà cung cấp',amount:400000,action,...extra}})).status
assert.equal((await get(a,'B')).status,403)
assert.equal(await post(a,'submit',{company:'C'}),403)
assert.equal(await post(a,'submit',{amount:0}),400)
assert.equal(await post(a,'submit'),200)
assert.equal(await post(a,'submit',{ref:'pc 1'}),409)
assert.equal(await post(a,'approve'),403)
assert.equal(await post(c,'paid',{proof:'A'}),409)
assert.equal(await post(b,'approve',{amount:100}),409)
assert.deepEqual((await Promise.all([post(b,'approve'),post(b,'approve')])).sort(),[200,409])
assert.equal(await post(b,'paid'),403)
assert.equal(await post(c,'paid'),400)
assert.equal(await post(c,'paid',{proof:'BK1'}),200)
assert.equal(await post(c,'paid',{proof:'BK2'}),409)
assert.equal(await post(a,'submit',{ref:'PC2'}),200)
assert.equal(await post(b,'approve',{ref:'PC2'}),200)
assert.equal(await post(c,'paid',{ref:'PC2',proof:'BK1'}),409)
const rows=(await get(c,'A')).data.rows
assert.equal(rows[0].status,'approved')
assert.equal(rows[1].payer,c.user.id)
assert.equal(rows[1].reviewer,b.user.id)
assert.equal(rows[1].maker,a.user.id)
})


test('Cloud storage: SHA-256 verify, dedup ref_count, locked period 409, usage & cloud-data cleanup', async () => {
  const h = createHarness();
  const { token, user } = await h.bootstrapAndLogin();
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x54, 0x45, 0x53, 0x54]);
  const b64 = Buffer.from(pdf).toString('base64');
  const digest = await crypto.subtle.digest('SHA-256', pdf);
  const sha = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');

  // Reject bad SHA-256
  const bad = await h.call('POST', '/api/files/upload', { token, body: { name: 'a.pdf', contentType: 'application/pdf', base64: b64, sha256: '00'.repeat(32) } });
  assert.equal(bad.status, 400);

  // First upload stores object
  const u1 = await h.call('POST', '/api/files/upload', { token, body: { name: 'a.pdf', contentType: 'application/pdf', base64: b64, sha256: sha } });
  assert.equal(u1.status, 201);
  assert.equal(u1.data.sha256, sha);
  assert.equal(u1.data.deduplicated, false);
  assert.equal(u1.data.ref_count, 1);

  // Duplicate upload reuses object
  const u2 = await h.call('POST', '/api/files/upload', { token, body: { name: 'a_copy.pdf', contentType: 'application/pdf', base64: b64, sha256: sha } });
  assert.equal(u2.status, 200);
  assert.equal(u2.data.deduplicated, true);
  assert.equal(u2.data.key, u1.data.key);
  assert.equal(u2.data.ref_count, 2);

  // Locked period blocks delete
  const lk = await h.call('DELETE', `/api/files/${encodeURIComponent(u1.data.key)}?periodLocked=1`, { token });
  assert.equal(lk.status, 409);

  // Unlink 1st reference keeps object
  const d1 = await h.call('DELETE', `/api/files/${encodeURIComponent(u1.data.key)}`, { token });
  assert.equal(d1.status, 200);
  assert.equal(d1.data.object_removed, false);
  assert.equal(d1.data.remaining_refs, 1);

  // DELETE /api/cloud-data cleans up both R2 and cloud_files
  const cd = await h.call('DELETE', '/api/cloud-data', { token });
  assert.equal(cd.status, 200);
  const cnt = h.DB._db.prepare('SELECT COUNT(*) AS c FROM cloud_files WHERE account_id = ?').get(user.id);
  assert.equal(Number(cnt.c), 0);

  // Usage reports 0 bytes
  const ug = await h.call('GET', '/api/storage/usage', { token });
  assert.equal(ug.status, 200);
  assert.equal(ug.data.usage.r2.total_bytes, 0);
});

test('Sync: reject force, duplicate keys and future or stale revisions',async()=>{
  const h=createHarness(),{token}=await h.bootstrapAndLogin();
  const send=items=>h.call('POST','/api/sync/push',{token,body:{items}});
  const row={store:'audits',id:'a',data:{id:'a',title:'A'}};
  const first=await send([row]);assert.equal(first.data.upserted,1);
  const changed={...row,data:{id:'a',title:'B'}};
  const future=new Date(Date.now()+60000).toISOString();
  const res=await send([{...changed,base_updated_at:future}]);
  assert.equal(res.data.upserted,0);
  assert.equal((await send([{...changed,force:true}])).status,400);
  assert.equal((await send([changed,changed])).status,400);
  const read=async()=> (await h.call('GET','/api/sync/pull',{token})).data.items[0].data.title;
  assert.equal(await read(),'A');
  changed.base_updated_at=first.data.server_time;
  const writes=await Promise.all([send([changed]),send([changed])]);
  assert.deepEqual(writes.map(x=>x.data.upserted).sort(),[0,1]);
  assert.equal(await read(),'B');
});

test('Shared quota applies to backups and evidence across tenants, including paginated legacy objects',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 let size=9500000000;
 h.env.FILES.list=async({prefix,cursor}={})=>prefix?{objects:[],truncated:false}:cursor?
    {objects:[{key:'other',size}],truncated:false}:{objects:[],truncated:true,cursor:'next'};
 const backup=()=>h.call('POST','/api/backup',{token,body:{audits:[],findings:[]}});
 const file=()=>h.call('POST','/api/files/upload',{token,body:{name:'a.txt',contentType:'text/plain',base64:btoa('sample')}});
 assert.equal((await backup()).status,507);
 assert.equal((await file()).status,507);
 assert.equal((await h.call('GET','/api/storage/usage',{token})).data.usage.r2.shared_pct,95);
 assert.equal(h.FILES._map.size,0);
 assert.equal(h.DB._db.prepare('SELECT count(*) AS n FROM r2_inflight').get().n,0);
 size=9499999994;
 assert.equal((await file()).status,201);
 size=0;
 const b=await backup();assert.equal(b.status,201);
 const check=await h.call('GET','/api/backup/'+b.data.id,{token});
 assert.equal(check.data.checksum_sha256,b.data.checksum_sha256);
});

test('D1 period lock guards linked files, dedup and bulk delete even without client hints', async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const upload=text=>h.call('POST','/api/files/upload',{token,body:{name:'ct.txt',contentType:'text/plain',base64:btoa(text)}});
 const a=await upload('invoice'),b=await upload('open'),c=await upload('unclassified');
 assert.equal(a.status,201);await upload('invoice');
 const key=a.data.key;
 const file=(k,s='')=>h.call('DELETE','/api/files/'+encodeURIComponent(k)+s,{token});
 const id='accounting_state_ws_A',state={lockedPeriods:[{period:'2026-12'}],vouchers:[{id:'v',docDate:'2026-12-02',sourceRef:'smartscan:scan'},{id:'open',docDate:'2026-11-02',r2_key:b.data.key}]};
 const push=items=>h.call('POST','/api/sync/push',{token,body:{items}});
 const record={store:'app_state',id,data:{state,workspaceId:'A'}};
 assert.equal((await push([{...record,data:{state:{lockedPeriods:["2026-13"]}}}])).status,400);
 const queue={records:[{profileId:'A',id:'scan',originalR2:{key},fields:{docDate:{value:'2026-11-30'}}}]};
 assert.equal((await push([record,{store:'app_state',id:'smart_scan_queue_v1',data:{queue}}])).status,200);
 for(const q of ['','?periodLocked=0','?force=1','?force=1&periodLocked=0']){
   const result=await file(key,q);assert.equal(result.status,409);assert.equal(result.data.code,'PERIOD_LOCKED');
 }
 assert.equal(h.DB._db.prepare('SELECT ref_count FROM cloud_files WHERE key=?').get(key).ref_count,2);
 assert.equal((await file(b.data.key)).status,200);
 assert.equal((await file(c.data.key)).status,409);
 assert.equal((await h.call('DELETE','/api/cloud-data?includeAccounting=1',{token})).status,409);
 assert.equal((await h.call('GET','/api/files/'+encodeURIComponent(key),{token})).status,200);
 record.base_updated_at=h.DB._db.prepare('SELECT updated_at FROM records WHERE account_id=? AND id=?').get(user.id,id).updated_at;
 assert.equal((await push([{...record,deleted:true}])).status,409);
 state.lockedPeriods=[];
 assert.equal((await push([record])).status,409);
 state.logs=[{id:'new',action:'Mở khóa kỳ kế toán',detail:'Đã mở khóa kỳ 2026-12 bởi admin • Lý do: Đối chiếu'}];
 assert.equal((await push([record])).status,200);
 assert.equal((await file(key)).data.remaining_refs,1);
});
test('legacy aggregate and matching hash protect the scan even without an R2 key',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const f=await h.call('POST','/api/files/upload',{token,body:{name:'r.txt',contentType:'text/plain',base64:btoa('hello')}});
 const items=[{store:'app_state',id:'accounting_state_v1',data:{states:{C:{lockedPeriods:[{period:'2026-10'}]}}}},
 {store:'app_state',id:'smart_scan_queue_v1',data:{queue:{records:[{profileId:'C',fileHash:f.data.sha256,fields:{docDate:{value:'2026-10-04'}}}]}}}];
 assert.equal((await h.call('POST','/api/sync/push',{token,body:{items}})).status,200);
 assert.equal((await h.call('DELETE','/api/files/'+encodeURIComponent(f.data.key),{token})).status,409);
});
test('Gemini retries share a deadline, abort upstream, release quota, and respect HTTP 429',async t=>{
 const h=createHarness({GEMINI_API_KEY:'dummy'}),{token}=await h.bootstrapAndLogin();
 const call=()=>h.call('POST','/api/ai/chat',{token,body:{userText:'Test',timeoutMs:1000}});
 const old=globalThis.fetch;t.after(()=>globalThis.fetch=old);
 let calls=0,aborted=false;
 globalThis.fetch=async(_,opts)=>{calls++;return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>{aborted=true;reject(new DOMException('timeout','AbortError'));}));};
 const start=Date.now(),res=await call();
 assert.equal(res.status,504);assert.equal(aborted,true);assert.ok(Date.now()-start<3000);assert.equal(calls,1);
 globalThis.fetch=async()=>{calls++;return new Response('{}',{status:429,headers:{'Retry-After':'42'}})};
 const limited=await call();assert.equal(limited.status,429);assert.equal(limited.headers.get('retry-after'),'42');assert.equal(calls,2);
 assert.equal(h.DB._db.prepare("SELECT count(*) c FROM sync_log WHERE action='ai_chat'").get().c,0);
 globalThis.fetch=async()=>Response.json({candidates:[{content:{parts:[{text:'OK'}]}}]});
 assert.equal((await call()).data.text,'OK');
 assert.equal(h.DB._db.prepare("SELECT count(*) c FROM sync_log WHERE action='ai_chat'").get().c,1);
});
test('17 concurrent AI requests reserve exactly 15 minute slots',async t=>{
 const h=createHarness({GEMINI_API_KEY:'dummy'}),{token}=await h.bootstrapAndLogin();
 const old=globalThis.fetch;t.after(()=>globalThis.fetch=old);
 let calls=0;
 globalThis.fetch=async()=>{calls++;return Response.json({candidates:[{content:{parts:[{text:'OK'}]}}]});};
 const results=await Promise.all(Array.from({length:17},()=>h.call('POST','/api/ai/chat',{token,body:{userText:'Test'}})));
 assert.equal(calls,15);
 assert.equal(results.filter(r=>r.status===200).length,15);
 assert.equal(results.filter(r=>r.status===429&&r.data.retry_after>0&&r.data.retry_after<=61).length,2);
});
test('Official metadata only, session required, reject unrelated content and cache calls',async t=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const old=globalThis.fetch;t.after(()=>globalThis.fetch=old);
 const seen=[];
 globalThis.fetch=async(url,opts)=>{
  seen.push([url,opts.headers]);
  const code=url.includes('214310')?'174/2025/NĐ-CP':'không khớp';
  return new Response('<title>'+code+'</title><div>Ngày có hiệu lực</div>01-07-2025',{headers:{'Content-Type':'text/html'}});
 };
 assert.equal((await h.call('GET','/api/legal/watch')).status,401);
 const results=await Promise.all(Array.from({length:12},()=>h.call('GET','/api/legal/watch',{token})));
 assert.equal(seen.length,3);
 for(const [url,headers] of seen){assert.match(url,/^https:\/\/(vanban|congbao)\.chinhphu\.vn\//);assert.equal(headers,undefined);}
 for(const r of results){
   assert.equal(r.status,200);
   assert.deepEqual(r.data.rows.map(x=>x.read),[true,false,false]);
   assert.equal(r.data.rows[0].effective,'01/07/2025');
   assert.ok(r.data.rows[0].fingerprint);
 }
});

test('Smart Scan malformed queue preserves evidence, legacy arrays still work',async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const file=await h.call('POST','/api/files/upload',{token,body:{name:'scan.txt',contentType:'text/plain',base64:btoa('proof')}});
 const key=file.data.key,path='/api/files/'+encodeURIComponent(key);
 const items=[{id:'accounting_state_ws_A',store:'app_state',data:{state:{lockedPeriods:['2026-12']}}},
   {id:'smart_scan_queue_v1',store:'app_state',data:{queue:{}}}];
 assert.equal((await h.call('POST','/api/sync/push',{token,body:{items}})).status,200);
 const set=data=>h.DB._db.prepare("UPDATE records SET data=? WHERE account_id=? AND id='smart_scan_queue_v1'").run(data,user.id);
 const scan={profileId:'A',docDate:'2026-12-01',originalR2:{key}};
 const open={...scan,docDate:'2026-11-01'};
 for(const queue of [{},{records:{}},{docs:'bad'},'bad',null,[scan],{docs:[scan]},{records:[scan]},{records:[open],docs:[scan]}]){
   set(JSON.stringify({queue}));
   const result=await h.call('DELETE',path+'?force=1',{token});
   assert.equal(result.status,409,JSON.stringify({queue,status:result.status}));
   assert.equal((await h.call('GET',path,{token})).status,200);
 }
 set('{');
 assert.equal((await h.call('DELETE',path,{token})).status,409);
 assert.equal(h.DB._db.prepare('SELECT ref_count FROM cloud_files WHERE key=?').get(key).ref_count,1);
 set(JSON.stringify({queue:{docs:[open]}}));
 assert.equal((await h.call('DELETE',path,{token})).status,200);
 assert.equal((await h.call('GET',path,{token})).status,404);
});

test('Legal watch retries partial failure after 60 s, caches success 6 h and coalesces bursts',async t=>{
 const isolated=(await import('../worker.js?legal-retry')).default;
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const now=Date.now,original=globalThis.fetch;
 let clock=now(),calls=0;
 t.after(()=>{Date.now=now;globalThis.fetch=original;});
 Date.now=()=>clock;
 const load=async()=>{const res=await isolated.fetch(new Request('https://api.test/api/legal/watch',{headers:{Authorization:'Bearer '+token}}),h.env,{});assert.equal(res.status,200);return res.json();};
 globalThis.fetch=async url=>{
   calls++;
   if(calls<=3&&url.includes('214209'))throw Error('timeout');
   if(calls<=3&&url.includes('congbao'))return new Response('',{status:503});
   const code=url.includes('214310')?'174/2025/NĐ-CP':url.includes('214209')?'204/2025/QH15':'99/2025/TT-BTC';
   return new Response('<title>'+code+'</title>Ngày có hiệu lực 01-07-2025',{headers:{'Content-Type':'text/html'}});
 };
 assert.deepEqual((await load()).rows.map(x=>x.read),[true,false,false]);
 clock+=59999;await load();assert.equal(calls,3);
 clock++;
 const all=await Promise.all(Array.from({length:12},load));
 assert.equal(calls,6);assert.ok(all.every(r=>r.rows.every(x=>x.read)));
 clock+=21599999;await load();assert.equal(calls,6);
 clock++;await load();assert.equal(calls,9);
});

test('Lock evidence is scoped to a full calendar month and cannot be silently replaced', async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const push=locks=>h.call('POST','/api/sync/push',{token,body:{items:[{store:'app_state',id:'accounting_state_ws_A',data:{state:{periodLabel:'2024-02',lockedPeriods:locks}}}]}});
 const e={workspace:'A',start:'2024-02-01',end:'2024-02-29',items:['tb','je','voucher','bank','arap','cash','tax','backup'].map(id=>({id,status:'warn'})),reason:'Kiểm tra'};
 const lock={period:'2024-02',evidence:e};
 for(const change of [{workspace:'B'},{start:'2024-01-01'},{end:'2024-02-28'},{reason:' '},{items:[]},{items:[{id:'bank',status:'pass'}]},{items:[...e.items,{id:'diag',status:'fail'}]}])
  assert.equal((await push([{...lock,evidence:{...e,...change}}])).status,400);
 assert.equal((await push([lock,lock])).status,400);
 assert.equal((await push([lock.period])).status,400);
 assert.equal((await push([lock])).status,200);
 assert.equal((await push([lock])).status,200);
 assert.equal((await push([{...lock,evidence:{...e,reason:'changed'}}])).status,409);
});
