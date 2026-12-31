// Kiểm thử hồi quy API trên SQLite trong bộ nhớ (giả lập D1). Node 18+ · npm install khi không có node:sqlite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
globalThis.crypto ??= webcrypto;
const {DatabaseSync}=await import('node:sqlite').catch(async err=>{
  if(err.code!=='ERR_UNKNOWN_BUILTIN_MODULE')throw err;
  const SQL=await (await import('sql.js')).default();
  return { DatabaseSync:class {
    db=new SQL.Database();
    exec(sql){this.db.run(sql);}
    prepare(sql){
      const db=this.db;
      const all=(...args)=>{
        const st=db.prepare(sql);
        try {st.bind(args);const rows=[];while(st.step())rows.push(st.getAsObject());return rows;}
        finally {st.free();}
      };
      return {all,get:(...args)=>all(...args)[0],run:(...args)=>{
        db.run(sql,args);
        return {changes:db.getRowsModified(),lastInsertRowid:db.exec('SELECT last_insert_rowid()')[0].values[0][0]};
      }};
    }
  }};
});
import worker from '../worker.js';

function createD1() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run() {
      if(/RETURNING stamp/i.test(sql))return {success:true,results:db.prepare(sql).all(...args),meta:{changes:1}};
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
    async batch(list) {
      const out=[];
      db.exec('BEGIN');
      try{ for(const s of list) out.push(s.run());db.exec('COMMIT');return Promise.all(out); }
      catch(err){db.exec('ROLLBACK');throw err;}
    },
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
      return { body:item.body,size:Buffer.byteLength(item.body),arrayBuffer:async()=>Uint8Array.from(Buffer.from(item.body)).buffer,httpMetadata: item.httpMetadata, text: async () => String(item.body) };
    },
    async list({ prefix = '', cursor='0', limit=1000 } = {}) {
      const objects = [];
      for (const key of map.keys()) {
        if (key.startsWith(prefix)) objects.push({key,size:Buffer.byteLength(map.get(key).body)});
      }
      const end=Number(cursor)+limit;
      return { objects:objects.slice(Number(cursor),end), truncated:objects.length>end, cursor:String(end) };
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

test('health trả phiên bản 2.4.43', async () => {
  const h = createHarness();
  const r = await h.call('GET', '/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.version, '2.4.43');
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
  assert.equal(rMin.headers.get('Cache-Control'),'no-store');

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
const pc={ref:'PC3'}
assert.equal(await post(a,'submit',pc),200)
const prior=(await get(a,'A')).data.rows.find(r=>r.ref===pc.ref)
assert.equal(await post(b,'reject',{...pc,reason:'thiếu',made:prior.made}),200)
assert.equal(await post(a,'submit',{...pc,made:prior.made}),200)
assert.equal(await post(b,'approve',{...pc,made:prior.made}),409)
assert.equal(await post(b,'approve',pc),409)
const current=(await get(b,'A')).data.rows.find(r=>r.ref===pc.ref)
assert.equal(await post(b,'approve',{...pc,made:current.made}),200)
assert.equal((await h.DB.prepare('SELECT reason FROM payment_review_history').first()).reason,'thiếu')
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
 assert.equal((await h.call('GET','/api/storage/usage',{token})).data.usage.d1.backups_count,1);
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
 assert.equal(limited.headers.get('X-Content-Type-Options'),'nosniff');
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

test('Vietnamese evidence dates, invalid dates and read-only writes',async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const post=(path,body)=>h.call('POST',path,{token,body});
 const upload=t=>post('/api/files/upload',{name:'ct.txt',contentType:'text/plain',base64:btoa(t)});
 const vouchers=[];
 for(const docDate of ['30/11/2026','2/12/2026','31/11/2026']){
   const r=await upload(docDate);
   vouchers.push({id:docDate,docDate,r2_key:r.data.key});
 }
 const del=i=>h.call('DELETE','/api/files/'+encodeURIComponent(vouchers[i].r2_key),{token});
 const items=[{store:'app_state',id:'accounting_state_ws_A',data:{state:{lockedPeriods:['2026-12'],vouchers}}}];
 assert.equal((await post('/api/sync/push',{items})).status,200);
 for(const role of ['readonly','viewer','read_only']){
   h.DB._db.prepare('UPDATE accounts SET role=? WHERE id=?').run(role,user.id);
   assert.equal((await post('/api/sync/push',{items})).status,403);
   assert.equal((await upload('new')).status,403);
   assert.equal((await del(0)).status,403);
   assert.equal((await h.call('GET','/api/files',{token})).status,200);
 }
 h.DB._db.prepare("UPDATE accounts SET role='admin' WHERE id=?").run(user.id);
 assert.equal((await del(0)).status,200);
 assert.equal((await del(1)).status,409);
 assert.equal((await del(2)).status,409);
});

test('Anthropic and OpenAI-compatible chat return a consistent response',async t=>{
 const old=globalThis.fetch;t.after(()=>globalThis.fetch=old);
 for(const provider of ['anthropic','groq']){
  const h=createHarness({[provider.toUpperCase()+'_API_KEY']:'dummy'}),{token}=await h.bootstrapAndLogin();
  globalThis.fetch=async()=>Response.json(provider==='anthropic'?{content:[{text:'OK'}]}:{choices:[{message:{content:'OK'}}]});
  const r=await h.call('POST','/api/ai/chat',{token,body:{provider,userText:'Test'}});
  assert.equal(r.status,200);
  assert.equal(r.data.provider,provider);
  assert.equal(r.data.text,'OK');
  assert.equal(r.data.fallback_used,false);
  assert.equal(typeof r.data.model,'string');
 }
});

import {readFileSync} from 'node:fs';
// Load private helpers in an isolated test module without changing Worker exports.
const internals=readFileSync(new URL('../worker.js',import.meta.url),'utf8')+
  '\nexport {searchScreen,createSnapshotBackup,MAX_JSON_BYTES,routeTelegramCallback,lawMetadata,callCloudAiProvider,accountingTaxScreen,accountingSummaryScreen,accountingCheckScreen,loadAccountingSnapshot,telegramHtml,logsScreen,handleTelegramFile,isDuplicateTgUpdate,verifyUploadBytes,sha256Hex};';
const loadWorker=tag=>import('data:text/javascript;base64,'+Buffer.from(internals).toString('base64')+'#'+tag);
const helpers=await loadWorker('test');

test('Telegram cash counted once, pending separated, dedicated ledger preferred',async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const voucher=(code,paymentMethod,amount=11000000)=>({id:code,code,docDate:'2026-12-02',type:'Hóa đơn đầu vào',amount,vatRate:10,paymentMethod,party:'ABC'});
 const book={vouchers:[voucher('A','Tiền mặt')]};
 const push=async(id,data)=>assert.equal((await h.call('POST','/api/sync/push',{token,body:{items:[{store:'app_state',id,data}]}})).data.upserted,1);
 await push('accounting_state_v1',{activeWorkspaceId:'default',states:{default:book}});
 const snap=()=>helpers.loadAccountingSnapshot(h.env,user);
 let s=await snap();
 assert.deepEqual([s.cashRiskCount,s.vatAtRisk,s.vatIn],[1,1000000,0]);
 await push('accounting_state_ws_default',{workspaceId:'default',state:{vouchers:[voucher('B','1111',3300000),voucher('C','1111',3300000),voucher('D','1121'),voucher('E','TM/CK')]}});
 s=await snap();
 assert.deepEqual([s.cashRiskCount,s.vatAtRisk,s.vatIn,s.pendingPayCount,s.pendingPayVat],[2,600000,1000000,1,1000000]);
 const d1=(await h.call('GET','/api/storage/usage',{token})).data.usage.d1;
 assert.equal(d1.records_count,2);
 assert.ok(d1.approx_bytes>=Buffer.byteLength(JSON.stringify(book)));
});

test('Telegram attachments, durable receipt, log filter and balanced HTML',async t=>{
 const h=createHarness({TELEGRAM_BOT_TOKEN:'test'}),{user}=await h.bootstrapAndLogin();
 assert.equal(await helpers.isDuplicateTgUpdate(h.DB,123),false);
 assert.equal(await (await loadWorker('restart')).isDuplicateTgUpdate(h.DB,123),true);
 await h.DB.prepare("INSERT INTO sync_log(account_id,action,detail,created_at) VALUES(?,'ai','reserved:rl_test',?)").bind(user.id,new Date().toISOString()).run();
 assert.doesNotMatch((await helpers.logsScreen(h.env,user)).text,/reserved:/);
 const msg=helpers.telegramHtml('<b><i>'+'&amp;'.repeat(1000)+'</i></b>');
 assert.match(msg,/^(?:<b><i>)(?:&amp;)+…<\/i><\/b>$/);
 assert.ok(msg.length<=4096);
 const enc=new TextEncoder();
 assert.ok(helpers.verifyUploadBytes('data.csv','application/vnd.ms-excel',enc.encode('a,b\n1,2')).ok);
 const orig=globalThis.fetch;
 t.after(()=>globalThis.fetch=orig);
 let buf=new Uint8Array([255,216,255,224,0,0,0,0,0,0,255,217]);
 globalThis.fetch=async url=>String(url).includes('/file/bot')?new Response(buf):Response.json({ok:true,result:{file_path:'sample'}});
 await helpers.handleTelegramFile(h.env,user,{photo:[{file_id:'abc'}],caption:'Hoa don so 1.5'},'123');
 buf=enc.encode('%PDF-1.4\n%%EOF');
 await helpers.handleTelegramFile(h.env,user,{document:{file_id:'xyz',file_name:'abc.pdf'}},'123');
 assert.deepEqual([...h.FILES._map.keys()].map(k=>k.split('.').pop()),['jpg','pdf']);
});

test('Sync atomic rollback and composite cursor across multiple pages',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const push=ids=>h.call('POST','/api/sync/push',{token,body:{items:ids.map(id=>({store:'audits',id,data:{id}}))}});
 await h.DB.exec("CREATE TRIGGER stop_one BEFORE INSERT ON records WHEN NEW.id='stop' BEGIN SELECT RAISE(ABORT,'rollback'); END");
 assert.equal((await push(['first','stop'])).status,500);
 assert.equal(await h.DB.prepare('SELECT count(*) n FROM records').first('n'),0);
 const a=await push(['a','b|x','c']),b=await push(['d']);
 assert.ok(a.data.server_time<b.data.server_time);
 let cursor='',ids=[];
 for(let i=0;i<5;i++){
  const page=(await h.call('GET','/api/sync/pull?limit=1&since='+encodeURIComponent(cursor),{token})).data;
  ids.push(...page.items.map(r=>r.id));cursor=page.next_since;
 }
 assert.deepEqual(ids,['a','b|x','c','d']);
});

test('File pagination and concurrent references',async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const upload=()=>h.call('POST','/api/files/upload',{token,body:{name:'ct.txt',contentType:'text/plain',base64:btoa('hello')}});
 const key=(await upload()).data.key;
 await Promise.all(Array.from({length:6},upload));
 const refs=()=>h.DB.prepare('SELECT ref_count FROM cloud_files WHERE key=?').bind(key).first('ref_count');
 assert.equal(await refs(),7);
 const del=()=>h.call('DELETE','/api/files/'+encodeURIComponent(key),{token});
 await Promise.all(Array.from({length:6},del));
 assert.equal(await refs(),1);
 assert.ok(h.FILES._map.has(key));
 assert.equal((await del()).status,200);
 assert.ok(!h.FILES._map.has(key));
 for(let i=0;i<201;i++)await h.FILES.put('evidence/'+user.id+'/'+i,'abc');
 const page=(await h.call('GET','/api/files',{token})).data;
 assert.equal(page.files.length,200);
 const next=(await h.call('GET','/api/files?cursor='+page.next_cursor,{token})).data;
 assert.equal(next.files.length,1);
 assert.equal(next.has_more,false);
});

test('Revoke link codes on password reset and disable, isolate login limits by IP',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const body={username:'employee',password:'password-123',role:'user',display_name:'Employee'};
 const id=(await h.call('POST','/api/admin/users',{token,body})).data.user.id;
 for(const reset of [true,false]){
  await h.DB.prepare("INSERT INTO link_codes VALUES('hash',?,'2099-01-01',NULL,'2026-01-01')").bind(id).run();
  const res=await h.call(reset?'POST':'PATCH','/api/admin/users/'+id+(reset?'/reset-password':''),{token,body:reset?{password:'temp-pass-123'}:{disabled:true}});
  assert.equal(res.status,200);
  assert.equal(await h.DB.prepare('SELECT count(*) n FROM link_codes').first('n'),0);
 }
 const key=await helpers.sha256Hex('admin|192.0.2.1');
 for(let i=0;i<10;i++)await h.DB.prepare('INSERT INTO login_attempts(attempt_key,attempted_at,success) VALUES(?,?,0)').bind(key,new Date().toISOString()).run();
 const login=ip=>h.call('POST','/api/auth/login',{headers:{'CF-Connecting-IP':ip},body:{username:'admin',password:'matkhau-thu-123'}});
 assert.equal((await login('192.0.2.1')).status,429);
 assert.equal((await login('192.0.2.2')).status,200);
});

test('Provider internal error is not returned to client',async t=>{
 const h=createHarness({GROQ_API_KEY:'dummy'}),{token}=await h.bootstrapAndLogin();
 const orig=globalThis.fetch;t.after(()=>globalThis.fetch=orig);
 globalThis.fetch=async()=>Response.json({error:{message:'NEVER_LEAK'}},{status:400});
 const res=await h.call('POST','/api/ai/chat',{token,body:{provider:'groq',userText:'Test'}});
 assert.ok(res.status>=400);
 assert.doesNotMatch(res.text,/NEVER_LEAK/);
});

test('Two first uploads racing before the first metadata insert share one object',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const put=h.FILES.put;
 let release,arrivals=0;
 const barrier=new Promise(resolve=>{release=resolve});
 h.FILES.put=async(...args)=>{
   await put(...args);
   if(++arrivals===2)release();
   await barrier;
 };
 const upload=()=>h.call('POST','/api/files/upload',{token,body:{name:'new.txt',contentType:'text/plain',base64:btoa('same')}});
 const [a,b]=await Promise.all([upload(),upload()]);
 assert.ok([a,b].every(r=>r.status>=200&&r.status<300));
 assert.equal(a.data.key,b.data.key);
 assert.equal(h.FILES._map.size,1);
 assert.equal(await h.DB.prepare('SELECT ref_count FROM cloud_files').first('ref_count'),2);
});

test('PATCH disabled: explicit booleans only, string false keeps sessions and links',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const body={username:'employee',password:'password-123',role:'user',display_name:'Employee'};
 const id=(await h.call('POST','/api/admin/users',{token,body})).data.user.id;
 await h.call('POST','/api/auth/login',{body});
 await h.DB.prepare("INSERT INTO telegram_links(chat_id,account_id,linked_at) VALUES('123',?,?)").bind(id,new Date().toISOString()).run();
 const patch=disabled=>h.call('PATCH','/api/admin/users/'+id,{token,body:{disabled}});
 const count=table=>h.DB.prepare('SELECT count(*) n FROM '+table+' WHERE account_id=?').bind(id).first('n');
 for(const val of [null,'','no','0',2,{},[]])assert.equal((await patch(val)).status,400);
 for(const val of [false,'false',0,undefined])assert.equal((await patch(val)).data.user.disabled,false);
 assert.equal(await count('sessions'),1);
 assert.equal(await count('telegram_links'),1);
 for(const val of ['true',true,1]){
  assert.equal((await patch(val)).data.user.disabled,true);
  assert.equal(await count('sessions'),0);
  assert.equal(await count('telegram_links'),0);
  assert.equal((await patch('false')).data.user.disabled,false);
 }
});

test('MAX_TOKENS stops model and provider fallback, no partial output',async t=>{
 const h=createHarness({GEMINI_API_KEY:'test',GROQ_API_KEY:'test'}),{token}=await h.bootstrapAndLogin();
 const orig=globalThis.fetch;t.after(()=>globalThis.fetch=orig);
 let calls=0;
 globalThis.fetch=async()=>{calls++;return Response.json({candidates:[{finishReason:'MAX_TOKENS',content:{parts:[{text:'partial'}]}}]});};
 const res=await h.call('POST','/api/ai/chat',{token,body:{provider:'gemini',userText:'Test'}});
 assert.equal(calls,1);assert.equal(res.status,422);assert.equal(res.data.code,'MAX_TOKENS');
 assert.match(res.data.error,/giới hạn token/);assert.doesNotMatch(res.text,/partial/);
 assert.equal(await h.DB.prepare("SELECT count(*) n FROM sync_log WHERE action='ai_chat'").first('n'),0);
});

test('Deleted scan queue cannot block open-period voucher with a retained, unrelated lock',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const {key}=(await h.call('POST','/api/files/upload',{token,body:{name:'a.txt',contentType:'text/plain',base64:btoa('sample')}})).data;
 const items=[{store:'app_state',id:'accounting_state_ws_A',data:{state:{lockedPeriods:['2026-12'],vouchers:[{id:'V',docDate:'2026-11-08',r2_key:key}]}}},
 {store:'app_state',id:'smart_scan_queue_v1',deleted:true,data:{queue:[{profileId:'A',docDate:'2026-12-01',originalR2:{key}}]}}];
 assert.equal((await h.call('POST','/api/sync/push',{token,body:{items}})).data.upserted,2);
 assert.equal((await h.call('DELETE','/api/files/'+encodeURIComponent(key),{token})).status,200);
});

test('Telegram separates CSV notice, device summary, synced ledger, failed delivery',async t=>{
 const h=createHarness({TELEGRAM_BOT_TOKEN:'test'}),{token,user}=await h.bootstrapAndLogin();
 const orig=globalThis.fetch;t.after(()=>globalThis.fetch=orig);
 const sent=[];
 globalThis.fetch=async(_,opt)=>{sent.push(opt.body instanceof FormData?opt.body:JSON.parse(opt.body));return Response.json({ok:true})};
 const report=text=>h.call('POST','/api/telegram',{token,body:{text}});
 assert.equal((await report('')).status,400);
 assert.equal((await report('Sổ')).status,409);
 await h.DB.prepare("INSERT INTO telegram_links(chat_id,account_id,telegram_user_id,linked_at) VALUES('123',?,'123',?)").bind(user.id,new Date().toISOString()).run();
 assert.equal((await report('Sổ')).data.sent,1);
 assert.equal(sent.pop().text,'Sổ');
 const overview=update_id=>h.call('POST','/telegram/webhook',{headers:{'X-Telegram-Bot-Api-Secret-Token':'tg-secret-123'},body:{update_id,message:{chat:{id:123,type:'private'},from:{id:123},text:'/tongquan'}}});
 await overview(11);
 assert.match(sent.pop().text,/Chưa có sổ kế toán/);
 const data={activeWorkspaceId:'default',states:{default:{periodLabel:'2026-12',periodStart:'2026-12-01',periodEnd:'2026-12-31',
 journalEntries:[{date:'2026-12-02',lines:[{account:'111',debit:3000000},{account:'511',credit:3000000}]},
 {date:'2026-12-31',lines:[{account:'511',debit:3000000},{account:'911',credit:3000000}]},
 {date:'2026-11-10',lines:[{account:'511',credit:1}]},{status:'draft',date:'2026-12-10',lines:[{account:'511',credit:2}]}]}}};
 await h.call('POST','/api/sync/push',{token,body:{items:[{store:'app_state',id:'accounting_state_v1',data}]}});
 await overview(12);
 const msg=sent.pop().text;
 assert.match(msg,/Bút toán đã ghi: 2/);assert.match(msg,/Lợi nhuận: 3\.000\.000đ/);
 await h.call('POST','/api/files/upload',{token,body:{name:'original.csv',base64:btoa('a,b\n1,2'),contentType:'text/csv'}});
 const attachment=sent.pop();
 assert.equal(attachment.get('document').name,'original.csv');
 assert.equal(await attachment.get('document').text(),'a,b\n1,2');
 assert.doesNotMatch(attachment.get('caption'),/evidence\//);
 globalThis.fetch=async()=>Response.json({ok:false});
 assert.equal((await report('Sổ')).status,502);
});

test('Telegram multipart retains evidence bytes, name and MIME, handles duplicate, manual resend and failure',async t=>{
 const h=createHarness({TELEGRAM_BOT_TOKEN:'test'}),{token,user}=await h.bootstrapAndLogin();
 const orig=globalThis.fetch;t.after(()=>globalThis.fetch=orig);
 const link=chat=>h.DB.prepare("INSERT INTO telegram_links(chat_id,account_id,telegram_user_id,linked_at) VALUES(?,?,?,?)").bind(chat,user.id,chat,new Date().toISOString()).run();
 await link('123');
 const received=[];
 globalThis.fetch=async(url,opt)=>{
   const req=new Request(url,opt), form=await req.formData(),doc=form.get('document');
   received.push({url,chat:form.get('chat_id'),name:doc.name,type:doc.type,bytes:Buffer.from(await doc.arrayBuffer())});
   return Response.json({ok:true,result:{document:{file_id:'file',file_size:doc.size}}});
 };
 const upload=(name,bytes,extra={})=>h.call('POST','/api/files/upload',{token,body:{name,base64:bytes.toString('base64'),...extra}});
 const resend=(key,extra={})=>h.call('POST','/api/files/telegram',{token,body:{key,...extra}});
 const fixtures=[
  ['original_0123456789.csv','Sổ cái tháng 12.csv','text/csv',Buffer.from('\ufeffNgày,Giá\r\n2026-12-01,5050\r\n')],
  ['scan.pdf','scan.pdf','application/pdf',Buffer.from('%PDF-1.4\n%%EOF')],
  ['a.jpg','a.jpg','image/jpeg',Buffer.from([255,216,255,224,12,0,255,217])],
  ['abc.xml','abc.xml','application/xml',Buffer.from('<Invoice/>')],
  ['file.xlsx','file.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',Buffer.from([80,75,3,4,0,1,2])],
 ];
 let key;
 for(const [name,originalName,type,bytes] of fixtures){
  const r=await upload(name,bytes,{originalName});
  assert.equal(r.status,201);
  assert.equal(r.data.telegram.sent,true);
  assert.deepEqual(received.at(-1),{url:'https://api.telegram.org/bottest/sendDocument',chat:'123',name:originalName,type,bytes});
  key??=r.data.key;
 }
 const [name,originalName,,bytes]=fixtures[0];
 assert.equal((await upload(name,bytes)).data.deduplicated,true);
 assert.equal(received.length,fixtures.length);
 assert.equal((await resend(key,{name:originalName})).data.sent,true);
 assert.deepEqual(received.at(-1),received[0]);
 assert.equal((await resend('evidence/other/x.csv')).status,404);
 assert.equal((await resend(key,{sha256:'wrong'})).status,409);
 const backup=await upload('accounting_default.json',Buffer.from('{"data":{}}'));
 assert.equal(backup.data.category,'backup');
 assert.equal((await resend(backup.data.key)).status,404);
 await h.DB.prepare("UPDATE cloud_files SET category='docs' WHERE key=?").bind(backup.data.key).run();
 assert.equal((await resend(backup.data.key)).status,404);
 await link('999');
 assert.equal((await resend(key)).status,502);
 assert.equal(received.length,fixtures.length+1);
 await h.DB.prepare("DELETE FROM telegram_links WHERE chat_id='999'").run();
 globalThis.fetch=async()=>Response.json({ok:false},{status:429});
 const limited=await upload('file.csv',Buffer.from('foo,bar'));
 assert.equal(limited.status,201);assert.equal(limited.data.telegram.sent,false);
 assert.ok(h.FILES._map.has(limited.data.key));
 assert.equal((await resend(key)).status,502);
 globalThis.fetch=async()=>{throw Error('offline')};
 assert.equal((await resend(key)).data.sent,false);
});

test('Locked months preserve existing journal lines, vouchers and period totals during sync',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const item={store:'app_state',id:'accounting_state_ws_A',data:{workspaceId:'A',state:{
  lockedPeriods:[{period:'2026-12'}],
  vouchers:[{id:'v1',docDate:'29/12/2026',amount:100000}],
  journalEntries:[{id:'j1',date:'2026-12-10',lines:[{account:'111',debit:100000},{account:'511',credit:100000}]}]
 }}};
 const push=record=>h.call('POST','/api/sync/push',{token,body:{items:[record]}});
 const first=await push(item);
 assert.equal(first.data.upserted,1);
 item.base_updated_at=first.data.server_time;
 for(const edit of [
   s=>{s.journalEntries[0].lines[0].debit=200000;s.journalEntries[0].lines[1].credit=200000},
   s=>s.journalEntries.pop(),s=>s.vouchers.pop(),
   s=>s.vouchers.push({id:'v2',docDate:'2026-12-02'}),
   s=>s.journalEntries[0].date='2027-01-01'
 ]){
  const changed=structuredClone(item);edit(changed.data.state);
  const r=await push(changed);
  assert.equal(r.status,409,JSON.stringify(r.data));
  assert.equal(r.data.code,'PERIOD_LOCKED');
 }
 const read=await h.call('GET','/api/sync/pull',{token});
 assert.deepEqual(read.data.items[0].data,item.data);
 item.data.state.vouchers.push({id:'v3',docDate:'2027-01-01',amount:3});
 assert.equal((await push(item)).data.upserted,1);
});

for(const [label,rows,expected] of [
 ['Tiền mặt kỳ trước',[{docDate:'2026-11-01',paymentMethod:'TM'}],{vatCredit:0}],
 ['Làm tròn đúng nửa đồng, thuế suất mô phỏng',[{type:'Hóa đơn đầu ra',amount:5500,vatIncluded:false,vatRate:0.7}],{vatOut:39}],
 ['Thuế suất chưa hỗ trợ',[{vatRate:12}],{vatIn:0}],
 ['Trả lại hàng mua',[{},{type:'Hàng mua trả lại'}],{vatIn:0}],
 ['Giá chưa VAT',[{amount:4800000,vatIncluded:false,paymentMethod:'1111'}],{vatAtRisk:480000}],
 ['Ngày không tồn tại',[{docDate:'2026-12-32'}],{invalidVoucherCount:1,voucherCount:0}],
 ['Trùng số HĐ khác mã nội bộ',[{code:'A'},{code:'B'}],{vatIn:1000000,dupCount:1}]
])test('Telegram VAT '+label,async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const book={periodStart:'2026-12-01',periodEnd:'2026-12-31',vouchers:rows.map((props,i)=>({id:String(i),docNo:'001',paymentMethod:'1121',party:'ABC',type:'Hóa đơn đầu vào',amount:11000000,vatRate:10,docDate:'2026-12-05',...props}))};
 const data={activeWorkspaceId:'default',states:{default:book}};
 assert.equal((await h.call('POST','/api/sync/push',{token,body:{items:[{store:'app_state',id:'accounting_state_v1',data}]}})).data.upserted,1);
 const s=await helpers.loadAccountingSnapshot(h.env,user);
 for(const [k,v] of Object.entries(expected))assert.equal(s[k],v,k);
});

async function snapshot40(journalEntries=[],vouchers=[],periodStart="2026-12-01",periodEnd="2026-12-31"){
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const book={periodStart,periodEnd,journalEntries,vouchers};
 const data={activeWorkspaceId:'default',states:{default:book}};
 assert.equal((await h.call('POST','/api/sync/push',{token,body:{items:[{store:'app_state',id:'accounting_state_v1',data}]}})).data.upserted,1);
 return {tax:(await helpers.accountingTaxScreen(h.env,user)).text,summary:(await helpers.accountingSummaryScreen(h.env,user)).text,check:(await helpers.accountingCheckScreen(h.env,user)).text,s:await helpers.loadAccountingSnapshot(h.env,user)};
}
const txn40=(debit,credit)=>({date:'2026-12-05',lines:[{account:'1121',debit},{account:'511',credit}]});
test('27 Telegram không xác nhận sổ trống cân',async()=>assert.doesNotMatch((await snapshot40()).check,/✅ Cân/));
test('28 Telegram không bỏ lệch một đồng',async()=>assert.equal((await snapshot40([txn40(100,99)])).s.unbalancedCount,1));
test('29 Telegram phải báo nếu hai bút toán lệch bù trừ',async()=>assert.doesNotMatch((await snapshot40([txn40(100,90),txn40(90,100)])).check,/✅ Cân/));
test('30 Telegram nêu hóa đơn chờ chứng minh thanh toán',async()=>assert.match((await snapshot40([],[{docDate:'2026-12-05',amount:11000000,vatRate:10,type:'Hóa đơn đầu vào'}])).summary,/chờ xác nhận/i));
test('31 Telegram cảnh báo chứng từ sai ngày dù không có bản hợp lệ',async()=>assert.match((await snapshot40([],[{docDate:'2026-02-30',amount:100}])).summary,/sai ngày|không hợp lệ/i));
test('32 Telegram loại bút toán không có dòng hợp lệ',async()=>assert.equal((await snapshot40([{date:'2026-12-05',lines:[]}])).s.entryCount,0));
const input41={type:'Hóa đơn đầu vào',amount:11000000,vatRate:10,paymentMethod:'CK',docDate:'2026-12-12'};
test('41.29 Telegram loại VAT vượt tổng tiền',async()=>assert.equal((await snapshot40([],[{...input41,vatAmount:12000000}])).s.vatIn,0));
test('41.30 Màn thuế phải nêu số hóa đơn bị loại do dữ liệu lỗi',async()=>assert.match((await snapshot40([],[{...input41,amount:-10}])).tax,/không hợp lệ/i));
test('41.31 Không tính doanh thu từ giá trị boolean',async()=>assert.equal((await snapshot40([txn40(true,true)])).s.entryCount,0));
test('41.32 Báo cáo nêu rõ chênh lệch dưới một đồng',async()=>assert.match((await snapshot40([txn40(100,99.99)])).check,/99,99/));

test('42 backup chỉ đọc',async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 for(const role of ['viewer','readonly','read_only']){
 h.DB._db.prepare('UPDATE accounts SET role=? WHERE id=?').run(role,user.id);
 assert.equal((await h.call('DELETE','/api/backup/test',{token})).status,403);
 }
});
test('42 Telegram chỉ đọc',async()=>{
 const h=createHarness(),{user}=await h.bootstrapAndLogin();
 for(const op of ['fs:done:abc','backup_now'])assert.match((await helpers.routeTelegramCallback(h.env,{...user,role:'viewer'},op,'private')).text,/chỉ.*xem/i);
});
test('42 XML chỉ chấp nhận tài liệu thụ động',()=>{
 const xml=x=>helpers.verifyUploadBytes('invoice.xml','application/xml',new TextEncoder().encode('<?xml version="1.0"?>'+x)).ok;
 assert.equal(xml('<HDon/>'),true);assert.equal(xml('<svg/>'),false);
});
test('42 Telegram không dùng tiền mặt',async()=>assert.equal((await snapshot40([],[{...input41,paymentMethod:'Không dùng tiền mặt'}])).s.vatIn,1000000));
for(const [path,n] of [['/api/auth/login',helpers.MAX_JSON_BYTES],['/api/approvals',4096]])test('42 quá kích thước '+path,async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 assert.equal((await h.call('POST',path,{token,body:{extra:'x'.repeat(n+1)}})).status,413);
});
test('42 Không lấy hiệu lực từ văn bản khác',async t=>{
 const old=globalThis.fetch;t.after(()=>globalThis.fetch=old);
 globalThis.fetch=async()=>new Response('<title>174/2025/NĐ-CP</title><p>22/2026/NĐ-CP Ngày có hiệu lực 01-01-2026</p>',{headers:{'content-type':'text/html'}});
 assert.equal((await helpers.lawMetadata(['174/2025/NĐ-CP','https://vanban.chinhphu.vn/'])).read,false);
});
test('42 Giữ mục sao lưu để thử lại khi R2 lỗi',async t=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const b=await h.call('POST','/api/backup',{token,body:{audits:[],findings:[]}});
 assert.equal(b.status,201);
 const path='/api/backup/'+b.data.id;
 const files=h.env.FILES,del=files.delete;
 files.delete=async()=>{throw Error('Offline')};
 assert.equal((await h.call('DELETE',path,{token})).status,503);
 assert.equal((await h.call('GET',path,{token})).status,200);
 files.delete=del;
 assert.equal((await h.call('DELETE',path,{token})).status,200);
 assert.equal((await h.call('GET',path,{token})).status,404);
});
test('42 Ảnh có xuống dòng đến cả hai provider',async t=>{
 const old=globalThis.fetch;t.after(()=>globalThis.fetch=old);
 for(const provider of ['gemini','anthropic']){
  let sent;
  globalThis.fetch=async(_,opts)=>{
   sent=opts.body;
   return Response.json(provider==='gemini'?{candidates:[{content:{parts:[{text:'ok'}]}}]}:{content:[{type:'text',text:'ok'}]});
  };
  await helpers.callCloudAiProvider({GEMINI_API_KEY:'mock',ANTHROPIC_API_KEY:'mock'},{provider,model:'test',userText:'ok',imagesBase64:['data:image/png;base64,YW\nJj'],maxTokens:100});
  assert.match(sent,/"data":"YWJj"/);
 }
});
test('42 Chỉ theo chuyển hướng cùng nguồn văn bản',async t=>{
 const old=globalThis.fetch;t.after(()=>globalThis.fetch=old);
 const source=['174/2025/NĐ-CP','https://vanban.chinhphu.vn/'];
 for(const location of ['/next','https://example.org/next']){
  let calls=0;
  globalThis.fetch=async()=>++calls===1?new Response(null,{status:302,headers:{location}}):new Response('<title>174/2025/NĐ-CP</title>Ngày có hiệu lực 01-07-2025',{headers:{'content-type':'text/html'}});
  assert.equal((await helpers.lawMetadata(source)).read,location==='/next');
  assert.equal(calls,location==='/next'?2:1);
 }
});
for (const [label,patch,vat,invalid=0,pending=0] of [
 ['Tiền mặt có cả TK ngân hàng',{paymentMethod:'1111/CK'},0,0,1000000],
 ['Phủ định chuyển khoản',{paymentMethod:'Chuyển khoản chưa thành công'},0,0,1000000],
 ['Chuyển khoản thất bại',{paymentMethod:'Chuyển khoản thất bại'},0,0,1000000],
 ['Dự kiến chuyển khoản',{paymentMethod:'Dự kiến chuyển khoản'},0,0,1000000],
 ['Khoảng trắng',{paymentMethod:'Không  dùng   tiền mặt'},1000000],
 ['TK đi kèm tên',{paymentMethod:'TK 1121 - Chuyển khoản'},1000000],
 ['Cờ VAT xung đột',{vatIncluded:false,amountIncludesVat:true},0,1],
 ['Cờ sai kiểu',{vatIncluded:'false'},0,1],
 ['VAT dạng mảng',{vatAmount:[1000000]},0,1],
 ['VAT dạng boolean',{vatAmount:true},0,1],
 ['VAT lẻ đồng',{vatAmount:1000000.5},0,1],
 ['Số tiền lẻ đồng',{amount:11000000.5},0,1],
 ['Tiền hàng vượt tổng',{amountExVat:12000000},0,1],
 ['Tiền hàng và thuế lệch tổng',{amountExVat:9000000,vatAmount:900000},0,1],
 ['Giá chưa thuế',{amount:10000000,amountExVat:10000000,vatIncluded:false},1000000],
 ['Không ép chuỗi mũ',{amount:'11e6'},0,1],
 ['Chuỗi số cũ',{amount:'11000000',vatRate:'10'},1000000],
 ['VAT vượt ngưỡng lưu trữ',{amount:1e14},0,1],
 ['Đúng ngưỡng',{amount:5000000,paymentMethod:''},0,0,454545],
 ['Sát dưới ngưỡng',{amount:4999999,paymentMethod:''},454545],
 ['Không dùng thuế suất mảng',{vatRate:[10]},0,1],
 ['Không biến VAT trống dạng khoảng trắng thành 0',{vatAmount:' '},0,1]
])
test('46 Telegram VAT '+label,async()=>{
 const {s}=await snapshot40([],[{...input41,...patch}]);
 assert.deepEqual([s.vatIn,s.invalidVoucherCount,s.pendingPayVat],[vat,invalid,pending]);
});
test('46 Telegram bản lỗi không che bản hợp lệ',async()=>{
 const {s}=await snapshot40([],[{...input41,docNo:'A',vatRate:12},{...input41,docNo:'A'}]);
 assert.equal(s.vatIn,1000000);
});
for(const [name,patch] of [
 ['Số dư đầu kỳ',{accounts:[{code:'1111',openD:2000000}]}],
 ['Thuế chuyển kỳ',{openingVatCredit:1000}],
 ['Tồn đầu kỳ',{inventoryItems:[{id:'i',openQty:1,openVal:1000}]}],
 ['Sao kê ngày Việt Nam',{bankStatements:[{date:'15-12-2026',amount:100}]}],
 ['Biên bản thay người khóa',{lockedPeriods:[{period:'2026-12',actor:'Khác'}]}]
])test('47 Khóa Cloud bảo vệ '+name,async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const state={lockedPeriods:[{period:'2026-12',actor:'KTT'}],accounts:[{code:'1111',openD:0}]};
 const push=(s,base_updated_at)=>h.call('POST','/api/sync/push',{token,body:{items:[{id:'accounting_state_ws_A',store:'app_state',data:{workspaceId:'A',state:s},base_updated_at}]}});
 const first=await push(state);assert.equal(first.data.upserted,1);
 const bad=await push({...state,...patch},first.data.server_time);
 assert.equal(bad.status,409);assert.equal(bad.data.code,'PERIOD_LOCKED');
 const next=await push({...state,vouchers:[{id:'new',docDate:'2027-01-01'}]},first.data.server_time);
 assert.equal(next.data.upserted,1);
});

test('56 Telegram giữ phần lẻ như sổ',async()=>{
 const {s,summary}=await snapshot40([txn40(100.49,100.49)]);
 assert.equal(s.profit,100.49);assert.match(summary,/100,49đ/);
});
test('56 Telegram loại 623 khỏi chi phí đã thực hiện',async()=>{
 const t=txn40(300,300);t.lines[0].account='623';t.lines[1].account='331';
 assert.equal((await snapshot40([t])).s.expenses,0);
});
test('56 Telegram từ chối dòng rỗng lẫn trong bút toán',async()=>{
 const t=txn40(12,12);t.lines.push({account:'1111',debit:0,credit:0});
 assert.equal((await snapshot40([t])).s.invalidEntryCount,1);
});
test('56 Telegram đọc đúng giá thành cũ bị gắn cờ kết chuyển',async()=>{
 const t=txn40(150,150);t.isClosing=true;t.lines[0].account='632';t.lines[1].account='154';
 const {s}=await snapshot40([t]);assert.equal(s.profit,-150);
});

test('Journal blocks • checksum, missing, duplicate, locked edits, stale clients and Telegram',async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const upload=async(rows)=>{
   const hash=await helpers.sha256Hex(JSON.stringify(rows));
   const r=await h.call('POST','/api/journal/default/'+hash,{token,body:{rows}});
   assert.equal(r.status,200,r.text);
   return hash;
 };
 const entry={...txn40(111,111),id:'je1',code:'A'};
 const hash=await upload([entry]);
 const push=(parts,base='',locks=['2026-12'],count=1)=>h.call('POST','/api/sync/push',{token,body:{items:[
   {store:'app_state',id:'accounting_state_ws_default',base_updated_at:base,data:{workspaceId:'default',state:{
    accounts:[{code:'1121'},{code:'511'}],vouchers:[],lockedPeriods:locks,
    journalPack:{version:1,parts,count,ws:'default'}
   }}}
 ]}});
 assert.equal((await push(['0'.repeat(64)])).status,409);
 assert.equal((await push([hash,hash])).status,409);
 assert.equal((await push([hash],'',[],2)).status,409);
 assert.equal((await push([await upload([entry,entry])],'',[],2)).status,409);
 assert.equal((await push([await upload([{...entry,...txn40(111,110)}])])).status,409);
 const first=await push([hash]);assert.equal(first.data.upserted,1,first.text);
 const stamp=first.data.server_time;
 const edited=await upload([{...entry,...txn40(222,222)}]);
 assert.equal((await push([edited],stamp)).data.code,'PERIOD_LOCKED');
 assert.equal((await push([edited],stamp,[])).data.code,'PERIOD_LOCKED');
 assert.equal((await push([hash])).data.conflicts.length,1);
 await h.call('POST','/api/sync/push',{token,body:{items:[{store:'app_state',id:'accounting_state_v1',data:{states:{},activeWorkspaceId:'default'}}]}});
 assert.equal((await helpers.loadAccountingSnapshot(h.env,user)).totalDebit,111);
 assert.equal((await h.call('GET','/api/journal/other/'+hash,{token})).status,409);
 h.FILES._map.get('journals/'+user.id+'/default/'+hash).body='[]';
 assert.equal(await helpers.loadAccountingSnapshot(h.env,user),null);
 assert.equal((await push([hash],stamp)).status,409);
});

test('Journal storage • account isolation, retry and explicit purge',async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const rows=[{...txn40(10,10),id:'demo'}],hash=await helpers.sha256Hex(JSON.stringify(rows));
 const probe=()=>h.call('POST','/api/journal-presence/default',{token,body:{parts:[hash]}});
 assert.deepEqual((await probe()).data.missing,[hash]);
 await h.call('POST','/api/journal/default/'+hash,{token,body:{rows}});
 assert.deepEqual((await probe()).data.missing,[]);
 await h.FILES.put('journals/other/default/'+hash,'[]');
 const usage=await h.call('GET','/api/storage/usage',{token});
 assert.equal(usage.data.usage.r2.backup_bytes,Buffer.byteLength(JSON.stringify(rows)));
 await h.call('DELETE','/api/cloud-data',{token});
 assert.ok(h.FILES._map.has('journals/'+user.id+'/default/'+hash));
 await h.call('DELETE','/api/cloud-data?includeAccounting=1',{token});
 assert.deepEqual([...h.FILES._map.keys()],['journals/other/default/'+hash]);
});

async function backupFixture(n=3){
  const h=createHarness(),{token}=await h.bootstrapAndLogin();
  const call=(method,path='/api/backups',body)=>h.call(method,path,{token,body});
  const add=async()=>{
    const r=await call('POST','/api/backup',{audits:[],findings:[]});
    assert.equal(r.status,201);
    return r.data.id;
  };
  const lock=async()=>assert.equal((await call('POST','/api/sync/push',{items:[
    {store:'app_state',id:'accounting_state_ws_A',data:{state:{lockedPeriods:['2026-12']}}}
  ]})).status,200);
  const ids=[];
  while(ids.length<n)ids.push(await add());
  return {...h,call,add,lock,ids,list:async()=>(await call('GET')).data.backups.map(b=>b.id)};
}
test('Backup: locked account blocks both DELETE routes',async()=>{
  const h=await backupFixture();
  await h.lock();
  for(const path of ['/api/backups','/api/backup/'+h.ids[0]]){
    const r=await h.call('DELETE',path);
    assert.equal(r.status,409);
    assert.equal(r.data.code,'PERIOD_LOCKED');
  }
  assert.equal((await h.list()).length,3);
  assert.equal(h.FILES._map.size,3);
});
test('Backup: R2 failure on second file preserves exactly two usable entries',async()=>{
  const h=await backupFixture(),del=h.FILES.delete;
  let calls=0;
  h.FILES.delete=async k=>{if(++calls===2)throw Error('offline');await del(k)};
  const r=await h.call('DELETE');
  const left=await h.list();
  assert.equal(left.length,2);
  assert.equal(r.status,503);
  assert.equal(r.data.deleted_backups,1);
  for(const id of left)assert.equal((await h.call('GET','/api/backup/'+id)).status,200);
  assert.equal((await h.call('DELETE')).data.deleted_backups,2);
  assert.equal((await h.call('DELETE')).data.deleted_backups,0);
  assert.equal(h.FILES._map.size,0);
});
test('Backup: D1 finalization failure hides lost file, retry completes',async()=>{
  const h=await backupFixture(1);
  h.DB._db.exec("CREATE TRIGGER fail_delete BEFORE DELETE ON backups BEGIN SELECT RAISE(ABORT,'D1 failure'); END");
  assert.equal((await h.call('DELETE')).status,503);
  assert.equal(h.FILES._map.size,0);
  assert.deepEqual(await h.list(),[]);
  assert.equal((await h.call('GET','/api/backup/'+h.ids[0])).status,404);
  h.DB._db.exec('DROP TRIGGER fail_delete');
  assert.equal((await h.call('DELETE')).data.deleted_backups,1);
  assert.equal((await h.DB.prepare('SELECT COUNT(*) n FROM backups').first()).n,0);
});
test('Backup: lock acquired mid-batch stops the next file',async()=>{
  const h=await backupFixture(),del=h.FILES.delete;
  h.FILES.delete=async k=>{await del(k);await h.lock()};
  const r=await h.call('DELETE');
  assert.equal(r.data.code,'PERIOD_LOCKED');
  assert.equal(r.data.deleted_backups,1);
  assert.equal((await h.list()).length,2);
  assert.equal(h.FILES._map.size,2);
});
test('Backup: snapshot preserves new backup, concurrent DELETE cannot claim same row',async()=>{
  const h=await backupFixture(1),del=h.FILES.delete;
  let added,others;
  h.FILES.delete=async k=>{
    others=await Promise.all(Array.from({length:12},()=>h.call('DELETE','/api/backup/'+h.ids[0])));
    added=await h.add();
    await del(k);
  };
  assert.equal((await h.call('DELETE')).data.deleted_backups,1);
  assert.ok(others.every(r=>r.status===409));
  assert.deepEqual(await h.list(),[added]);
  assert.equal((await h.call('GET','/api/backup/'+added)).status,200);
});
test('Backup: timeout after R2 deletion never republishes missing file',async()=>{
  const h=await backupFixture(1),del=h.FILES.delete;
  h.FILES.delete=async k=>{await del(k);throw Error('timeout')};
  assert.equal((await h.call('DELETE')).status,503);
  assert.deepEqual(await h.list(),[]);
  h.FILES.delete=del;
  assert.equal((await h.call('DELETE')).data.deleted_backups,1);
});
test('Backup: migrate old catalog without losing entries, reject wrong account key',async()=>{
  const h=await backupFixture(1);
  h.DB._db.exec('ALTER TABLE backups DROP COLUMN delete_started');
  h.env.DB={...h.DB};
  assert.deepEqual(await h.list(),h.ids);
  assert.equal((await h.call('GET','/api/backup/'+h.ids[0])).status,200);
  h.DB._db.exec("UPDATE backups SET r2_key='backups/foreign/other.json'");
  assert.equal((await h.call('DELETE')).data.code,'BACKUP_KEY_INVALID');
  assert.equal(h.FILES._map.size,1);
  assert.deepEqual(await h.list(),h.ids);
});
test('G12 Telegram loại VAT 0% sai tiền và không đếm rủi ro VAT bằng 0',async()=>{
 const {s}=await snapshot40([],[
 {...input41,docNo:'A',vatRate:0,vatAmount:500},
 {...input41,docNo:'B',vatCode:'KCT',vatAmount:100},
 {...input41,docNo:'C',vatRate:'KKKNT',paymentMethod:'TM'}]);
 assert.deepEqual([s.invalidVoucherCount,s.vatIn,s.cashRiskCount],[2,0,0]);
});
test('G12 khóa chính sách TNDN theo năm, giữ năm khác được phép chỉnh',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const push=(byYear,base_updated_at)=>h.call('POST','/api/sync/push',{token,body:{items:[{
 store:'app_state',id:'accounting_state_ws_A',base_updated_at,data:{state:{lockedPeriods:['2026-12'],taxPolicy:{byYear}}}}]}});
 const first=await push({2026:{prevYearRevenue:2000000000}});
 assert.equal(first.data.upserted,1);
 assert.equal((await push({2026:{prevYearRevenue:0}},first.data.server_time)).data.code,'PERIOD_LOCKED');
 assert.equal((await push({2026:{prevYearRevenue:2000000000},2027:{prevYearRevenue:0}},first.data.server_time)).data.upserted,1);
});
test('Backup refuses malformed stores, missing or duplicate IDs and partial journals without publishing',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 for(const bad of [{documents:{}},{audits:[{}]},{logs:[{id:'X'},{id:'X'}]},
    {app_state:[{id:'accounting_state_ws_A',state:{journalPack:{}}}]}]){
  const r=await h.call('POST','/api/backup',{token,body:{data:{audits:[],findings:[],...bad}}});
  assert.equal(r.status,400);
 }
 assert.equal(h.FILES._map.size,0);
 assert.equal((await h.call('GET','/api/backups',{token})).data.backups.length,0);
});
test('Backup verifies the account path before reading even if D1 metadata is wrong',async()=>{
 const h=await backupFixture(1);
 h.DB._db.exec("UPDATE backups SET r2_key='backups/other/1.json'");
 let reads=0;
 h.FILES.get=async()=>{reads++;return null};
 await h.call('GET','/api/backup/'+h.ids[0]);
 assert.equal(reads,0);
});
test('Backup from Telegram refuses damaged JSON and incomplete ledgers',async()=>{
 const h=createHarness(),{user}=await h.bootstrapAndLogin();
 for(const raw of ['{','{"state":{"journalPack":{"parts":[]}}}']){
  h.DB.prepare("INSERT OR REPLACE INTO records(account_id,store,id,data,updated_at) VALUES(?,'app_state','accounting_state_ws_A',?,?)").bind(user.id,raw,new Date().toISOString()).run();
  await assert.rejects(helpers.routeTelegramCallback(h.env,user,'backup_now','private'));
 }
 assert.equal(h.FILES._map.size,0);
});
test('Backup: complete workspace and scan survive upload and readback',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const data={audits:[{id:'A'}],findings:[],app_state:[
   {id:'accounting_state_v1',data:{states:{default:{accounts:[],vouchers:[],journalEntries:[]}}}},
   {id:'smart_scan_queue_v1',data:{queue:{records:[{id:'D'}]}}}]};
 const saved=await h.call('POST','/api/backup',{token,body:{data}});
 assert.equal(saved.status,201);assert.equal(saved.data.record_count,3);
 const loaded=await h.call('GET','/api/backup/'+saved.data.id,{token});
 assert.equal(loaded.status,200);
 assert.deepEqual(loaded.data.data.app_state,data.app_state);
 assert.equal(loaded.data.checksum_sha256,saved.data.checksum_sha256);
});

test('2.4.39 · Telegram nhận, lưu, liên kết trùng và gửi lại PDF nguyên gốc',async t=>{
 const h=createHarness({TELEGRAM_BOT_TOKEN:'mock'}),{token,user}=await h.bootstrapAndLogin();
 await h.DB.prepare("INSERT INTO telegram_links(chat_id,account_id,telegram_user_id,linked_at) VALUES('123',?,'123',?)").bind(user.id,new Date().toISOString()).run();
 const orig=globalThis.fetch;t.after(()=>globalThis.fetch=orig);
 const bytes='%PDF-1.4\n%%EOF';
 let sent,signal;
 globalThis.fetch=async (url,opts)=>{
   if(url.includes('/file/bot')){signal=opts.signal;return new Response(bytes);}
   if(url.endsWith('/sendDocument')){
     sent=opts.body.get('document');
     return Response.json({ok:true,result:{document:{file_id:'1',file_size:sent.size}}});
   }
   return Response.json({ok:true,result:{file_path:'file.pdf'}});
 };
 for(let i=0;i<2;i++) await helpers.handleTelegramFile(h.env,user,{document:{file_id:'abc',file_name:'hd.pdf'}},'123');
 assert.ok(signal);assert.equal(h.FILES._map.size,1);
 const row=await h.DB.prepare('SELECT key,ref_count FROM cloud_files').first();
 assert.equal(row.ref_count,2);
 assert.equal((await h.call('POST','/api/files/telegram',{token,body:{key:row.key}})).status,200);
 assert.equal(sent.name,'hd.pdf');assert.equal(sent.type,'application/pdf');assert.equal(await sent.text(),bytes);
});
test('2.4.39 · tìm theo giá trị, từ chối nút cũ và đồng bộ trạng thái mới',async()=>{
 const h=createHarness(),{token,user}=await h.bootstrapAndLogin();
 const data={id:'f1',title:'THUẾ',status:'Mới'};
 const push=await h.call('POST','/api/sync/push',{token,body:{items:[{store:'findings',id:data.id,data}]}});
 assert.equal(push.data.upserted,1);
 assert.match((await helpers.searchScreen(h.env,user,'thuế')).text,/THUẾ/);
 assert.match((await helpers.searchScreen(h.env,user,'title')).text,/Không thấy/);
 const run=cmd=>helpers.routeTelegramCallback(h.env,user,cmd,'private');
 const screen=await run('v:f:f1');
 const cmd=screen.keyboard.inline_keyboard.flat().find(b=>b.callback_data.startsWith('fs:d')).callback_data;
 assert.match((await run(cmd)).text,/Đã đổi trạng thái/);
 assert.match((await run(cmd.replace('fs:d','fs:o'))).text,/đã thay đổi/);
 const row=await h.DB.prepare("SELECT * FROM records WHERE id='f1'").first();
 assert.equal(JSON.parse(row.data).status,'Hoàn thành');
 assert.equal(JSON.parse(row.data).updated_at,row.updated_at);
 assert.ok(row.updated_at>push.data.server_time);
});
test('2.4.39 · biên số lượng backup không cắt dữ liệu',async()=>{
 const h=createHarness(),{user}=await h.bootstrapAndLogin();
 for(const size of [9999,10000,10001]){
   const rows=Array.from({length:size},(_,i)=>({store:'documents',id:String(i),data:'{}'}));
   const env={...h.env,DB:{prepare:q=>q.startsWith('SELECT store, id, audit_id')?{bind:()=>({all:()=>({results:rows})})}:h.DB.prepare(q)}};
   const make=()=>helpers.createSnapshotBackup(env,user,'test');
   if(size>10000) await assert.rejects(make,/10.000/);
   else assert.equal((await make()).recordCount,size);
 }
 assert.equal(h.FILES._map.size,2);
});
test('2.4.39 · trùng nội dung giữ nguyên loại tệp',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const upload=name=>h.call('POST','/api/files/upload',{token,body:{name,contentType:'application/json',base64:Buffer.from('{"a":2}').toString('base64')}});
 const a=await upload('accounting_demo.json'),b=await upload('other.json');
 assert.equal(a.data.category,'backup');assert.equal(b.data.key,a.data.key);
 assert.equal(b.data.category,a.data.category);
});
test('2.4.39 · Telegram cảnh báo ở ngày chuyển tiếp GTGT 8%',async()=>{
 for(const day of ['24','25','31']){
  const r=await snapshot40([],[{...input41,vatRate:8,amount:1080000,docDate:'2026-12-'+day}]);
  assert.equal(r.tax.includes('hóa đơn 8%'),day!=='24');
 }
});
test('2.4.39 · phân trang cùng thời điểm không mất bản sao, kiểm tra trang Telegram',async()=>{
 const h=await backupFixture(51);
 await h.DB.prepare("UPDATE backups SET created_at='2026-12-01T00:00:00.000Z'").run();
 const first=(await h.call('GET')).data;
 assert.equal(first.backups.length,50);assert.equal(first.has_more,true);
 const second=(await h.call('GET','/api/backups?cursor='+encodeURIComponent(first.next_cursor))).data;
 assert.equal(second.backups.length,1);assert.equal(second.has_more,false);
 assert.deepEqual([...first.backups,...second.backups].map(x=>x.id).sort(),h.ids.sort());
 assert.equal((await h.call('GET','/api/backups?cursor=x')).status,400);
 const user=await h.DB.prepare('SELECT id FROM accounts LIMIT 1').first();
 const run=x=>helpers.routeTelegramCallback(h.env,user,x,'private');
 for(const cmd of ['backups','findings']){
   if(cmd==='findings'){
     const items=Array.from({length:11},(_,i)=>({store:'findings',id:'x'+i,data:{id:'x'+i,title:'chung tu '+i}}));
     assert.equal((await h.call('POST','/api/sync/push',{items})).data.upserted,11);
   }
   const next=(await run(cmd)).keyboard.inline_keyboard.flat().find(x=>x.text.includes('Tiếp'));
   const page=await run(next.callback_data);
   assert.ok(page.keyboard.inline_keyboard.flat().some(x=>x.text.includes('Trước')));
 }
});
test('2.4.39 · lỗi D1 trước commit không để tệp Telegram mồ côi',async t=>{
 const h=createHarness({TELEGRAM_BOT_TOKEN:'mock'}),{user}=await h.bootstrapAndLogin();
 const orig=globalThis.fetch;t.after(()=>globalThis.fetch=orig);
 globalThis.fetch=async url=>url.includes('/file/bot')?new Response('%PDF-1.4\n%%EOF'):Response.json({ok:true,result:{file_path:'hd.pdf'}});
 const env={...h.env,DB:{prepare:h.DB.prepare,batch:async()=>{throw Error('D1 offline')}}};
 await assert.rejects(helpers.handleTelegramFile(env,user,{document:{file_id:'abc',file_name:'hd.pdf'}},'123'),/D1 offline/);
 assert.equal(h.FILES._map.size,0);
 assert.equal((await h.DB.prepare('SELECT count(*) n FROM cloud_files').first()).n,0);
});
test('2.4.39 · tệp thường không thể xác nhận thay cho bản sao kế toán',async()=>{
 const h=createHarness(),{token}=await h.bootstrapAndLogin();
 const upload=name=>h.call('POST','/api/files/upload',{token,body:{name,contentType:'application/json',base64:Buffer.from('{"x":1}').toString('base64')}});
 assert.equal((await upload('test.json')).status,201);
 assert.equal((await upload('accounting_ws.json')).status,409);
});

test('GTGT Telegram · gộp ngày, khử trùng và chuyển kỳ qua 01/07/2025',async()=>{
 const input=(docDate,docNo,amount)=>({...input41,party:'ABC',docNo,docDate,amount,paymentMethod:'TM'});
 const rows=[input('2025-06-30','1',11000000),input('2025-07-01','2',3300000),
  input('2025-07-01','3',3300000),input('2025-07-01','03',3300000)];
 const june=(await snapshot40([],rows,'2025-06-01','2025-06-30')).s;
 const july=(await snapshot40([],rows,'2025-07-01','2025-07-31')).s;
 assert.deepEqual([june.vatIn,june.vatAtRisk,june.vatCredit],[1000000,0,1000000]);
 assert.deepEqual([july.vatIn,july.vatAtRisk,july.vatCredit,july.cashRiskCount],[0,600000,1000000,2]);
});
