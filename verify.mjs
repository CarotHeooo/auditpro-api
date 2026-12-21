import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = path.dirname(new URL(import.meta.url).pathname);
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');

const results = [];
async function runTest(id, name, fn) {
  try {
    const detail = await fn();
    results.push({ id, name, ok: true, detail });
    console.log(`PASS [${id}] ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    results.push({ id, name, ok: false, detail: err.message });
    console.error(`FAIL [${id}] ${name} — ${err.message}`);
  }
}

const scriptMatches = [...html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)];
const mainScript = scriptMatches.map((m) => m[1]).reduce((a, b) => (b.length > a.length ? b : a), '');

function extractFunction(src, name) {
  const re = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`);
  const match = re.exec(src);
  if (!match) throw new Error(`Không tìm thấy hàm ${name}`);
  const start = match.index;
  const sigClose = src.indexOf(') {', match.index);
  if (sigClose === -1) throw new Error(`Không tìm thấy thân hàm ${name}`);
  let depth = 0;
  for (let i = sigClose + 2; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Không đóng được dấu ngoặc cho hàm ${name}`);
}

const helpers = [
  'isSignedDoc', '_normVendorName', 'isAuditLocked', 'buildDocPartyKey',
  'calcMaterialityLevels', 'getAuditMateriality', 'projectMisstatement',
  'computeTraceabilityBlindSpots', 'evalMathMismatch',
  'normalizeSourceLocations', 'runDataQualityAudit', 'runFinancialAnalysis',
  'runSmartReconciliation', 'buildAuditIntelligenceSummary', 'openAuditIntelModal',
  'computeCrossCheckAuditFacts', 'runAnomalyScan', 'buildContradictionMatrix',
].map((fn) => extractFunction(mainScript, fn)).join('\n');

const els = new Map();
const getEl = (id) => {
  if (!els.has(id)) els.set(id, { value: '', innerHTML: '', textContent: '', classList: { added: [], add(c) { this.added.push(c); } } });
  return els.get(id);
};
const APP = {
  audits: [{ id: 'A1', locked: false, materiality_om: 100000000, materiality_pm_pct: 0.75, materiality_ctt_pct: 0.05, checklist: [{ code: 'TT-01', result: 'Đạt', doc_refs: [] }] }],
  documents: [
    { id: 'D1', audit_id: 'A1', doc_type: 'Hóa đơn', doc_number: 'HD-1', doc_date: '2026-03-02', vendor: 'NCC A', tax_code: '0101234567', subtotal: 10000000, vat: 1000000, total: 11000000, payment_method: 'Chuyển khoản', has_signature: 'Có', source_locations: [{ doc_name: 'HD-1.pdf', page: 1, region: 'Góc phải dưới', field: 'total', value: 11000000 }] },
    { id: 'D2', audit_id: 'A1', doc_type: 'Phiếu chi', doc_number: 'PC-1', doc_date: '2026-03-02', vendor: 'NCC A', tax_code: '0101234567', subtotal: 0, vat: 0, total: 11000000, payment_method: 'Chuyển khoản', has_signature: 'Có' },
  ],
  findings: [{ id: 'F1', audit_id: 'A1', risk: 'Cao', status: 'Mở', remediation_note: '' }],
  rcm: [{ id: 'R1', audit_id: 'A1' }],
  procedures: [],
  samples: [],
  lastAnomalies: [],
  prefs: { splitThreshold: 20000000 },
};
const ctx = {
  APP, Map, Set, Array, Object, String, Number, Math, JSON, RegExp, Date, console,
  document: { getElementById: getEl },
  toast: () => {}, fmtMoney: (n) => `${n}đ`, fmtDate: (d) => d, esc: (s) => String(s || ''),
};
vm.createContext(ctx);
vm.runInContext(helpers, ctx);

await runTest('T1', 'Cú pháp JS hợp lệ & sw.js = auditpro-cache-v8.29', () => {
  new vm.Script(mainScript, { filename: 'index.html' });
  assert.match(sw, /auditpro-cache-v8\.29/);
  return `main script ${mainScript.length} chars, 0 lỗi cú pháp`;
});

await runTest('T2', 'Modal HTML & 4 nút bấm Trung tâm AI có mặt trong index.html', () => {
  assert.match(html, /id="auditIntelModal"/);
  assert.match(html, /openAuditIntelModal\('overview'\)/);
  assert.match(html, /openAuditIntelModal\('dq'\)/);
  assert.match(html, /openAuditIntelModal\('fin'\)/);
  assert.match(html, /openAuditIntelModal\('recon'\)/);
  return 'đủ modal #auditIntelModal + 4 nút bấm';
});

await runTest('T3', 'openAuditIntelModal() render chạy thật cho cả 4 tab', () => {
  ctx.openAuditIntelModal('overview');
  assert.match(getEl('auditIntelBody').innerHTML, /Chất lượng dữ liệu/);
  assert.ok(getEl('auditIntelModal').classList.added.includes('open'));
  ctx.openAuditIntelModal('dq');
  assert.match(getEl('auditIntelBody').innerHTML, /Điểm chất lượng/);
  ctx.openAuditIntelModal('fin');
  assert.match(getEl('auditIntelBody').innerHTML, /Top nhà cung cấp/);
  ctx.openAuditIntelModal('recon');
  assert.match(getEl('auditIntelBody').innerHTML, /Tỷ lệ khớp: <strong>100%<\/strong>/);
  return '4/4 tab render sạch, recon khớp 100%';
});

await runTest('T4', 'Hồi quy: Data Quality Gate (8 kiểm tra) & Provenance', () => {
  const dq = ctx.runDataQualityAudit([
    { id: '1', doc_number: 'HD-01', doc_date: '2026-03-05', vendor: 'NCC A', total: 'abc' },
  ], { periodStart: '2026-03-01', periodEnd: '2026-03-31', expectedRowCount: 2 });
  assert.equal(dq.pass, false);
  assert.equal(dq.checks.length, 8);
  assert.equal(ctx.normalizeSourceLocations([], { doc_name: 'a.pdf', page: 1 }).length, 1);
  return `DQ score=${dq.score}/100, checks=8`;
});

await runTest('T5', 'Hồi quy whole-file sạch lỗi cũ (0 budget_hours=40, 0 >1đ, 0 total/1.1, 0 lookup title)', () => {
  assert.equal(html.split('\n').filter((l) => /budget_hours/.test(l) && /\b40\b/.test(l)).length, 0);
  assert.equal(html.split('\n').filter((l) => /Math\.abs\(\(sub\s*\+\s*vat\)\s*-\s*tot\)\s*>\s*1\b/.test(l)).length, 0);
  assert.equal(html.split('\n').filter((l) => /total\s*\/\s*1\.1\b/.test(l)).length, 0);
  assert.equal(/\.find\(\(x\)\s*=>\s*x\.title\s*===\s*title\)/.test(html), false);
  return '0/0/0/0 mẫu lỗi cũ còn sót';
});




// ====== Cloud Sync v8.29 real execution tests ======
const cloudBlock = html.slice(
  html.indexOf('const LS_CLOUD_CFG'),
  html.indexOf('/* ==================== END CLOUD SYNC v8.29 ==================== */')
);

function makeCloudSandbox(mockFetchImpl, initialStoreData = {}) {
  const lsMap = new Map();
  const dbMap = new Map();
  const stores = [
    'audits', 'findings', 'documents', 'logs', 'risk_universe',
    'annual_plan', 'reviews', 'samples', 'rcm', 'procedures',
    'employees', 'cases', 'library'
  ];
  for (const s of stores) {
    dbMap.set(s, Array.isArray(initialStoreData[s]) ? initialStoreData[s].map((x) => ({ ...x })) : []);
  }
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) {
      elements.set(id, { id, value: '', textContent: '', innerHTML: '', className: '', addEventListener() {}, _boundCloudRestore: false });
    }
    return elements.get(id);
  };
  const ctx = {
    console,
    Math, Date, JSON, Array, Object, Number, String, Boolean, Map, Set, RegExp, Error, Promise, encodeURIComponent,
    ALL_AUDITPRO_STORES: stores,
    DATA_SCHEMA_VERSION: 4,
    APP: Object.fromEntries(stores.map((s) => [s, []])),
    localStorage: {
      getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
      setItem: (k, v) => lsMap.set(k, String(v)),
      removeItem: (k) => lsMap.delete(k)
    },
    document: { getElementById: getEl },
    esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])),
    todayISO: () => '2026-12-21',
    toast: () => {},
    addLog: async () => {},
    confirm: () => true,
    renderAll: () => {},
    populateSingleAuditSelect: () => {},
    migrateDataDefaults: () => {},
    dbGetAll: async (s) => (dbMap.get(s) || []).map((x) => ({ ...x })),
    dbPut: async (s, item) => {
      const arr = dbMap.get(s) || [];
      const idx = arr.findIndex((x) => String(x.id) === String(item.id));
      if (idx >= 0) arr[idx] = { ...item };
      else arr.push({ ...item });
      dbMap.set(s, arr);
    },
    fetch: mockFetchImpl,
    __dbMap: dbMap,
    __lsMap: lsMap,
    __getEl: getEl
  };
  vm.createContext(ctx);
  vm.runInContext(cloudBlock, ctx);
  return ctx;
}

await runTest('T6', 'Cloud Sync HTML card + saveCloudSyncConfig() chuẩn hóa URL & chặn URL sai', async () => {
  assert.match(html, /id="cloudSyncCard"/);
  assert.match(html, /id="cloudWorkerUrl"/);
  assert.match(html, /id="cloudAuthToken"/);
  const sbx = makeCloudSandbox(async () => ({ ok: true, status: 200, json: async () => ({}) }));
  sbx.__getEl('cloudWorkerUrl').value = 'ftp://bad-url.com/';
  assert.equal(sbx.saveCloudSyncConfig(), false);
  sbx.__getEl('cloudWorkerUrl').value = 'https://auditpro-api.maxtnoob.workers.dev///';
  sbx.__getEl('cloudAuthToken').value = '  secret-token-1234567890  ';
  assert.equal(sbx.saveCloudSyncConfig(), true);
  const saved = sbx.getCloudSyncConfig();
  assert.equal(saved.url, 'https://auditpro-api.maxtnoob.workers.dev');
  assert.equal(saved.token, 'secret-token-1234567890');
  return 'chuẩn hóa URL bỏ /// và chặn ftp://';
});

await runTest('T7', 'testCloudSyncConnection() & cloudBackupNow() gửi đúng Bearer token, đủ 13 kho & bắt lỗi 401', async () => {
  const calls = [];
  const sbx = makeCloudSandbox(async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith('/health')) return { ok: true, status: 200, json: async () => ({ ok: true, service: 'auditpro-backend', version: '1.0', stores: 13 }) };
    if (url.endsWith('/api/backups')) return { ok: true, status: 200, json: async () => ({ ok: true, backups: [{ id: 'bk_1', record_count: 2, checksum_sha256: 'abcdef123456', created_at: '2026-12-21T09:00:00Z' }] }) };
    if (url.endsWith('/api/backup')) {
      const parsed = JSON.parse(opts.body);
      assert.equal(Object.keys(parsed.data).length, 13);
      assert.equal(parsed.data.audits.length, 1);
      assert.ok(!opts.body.includes('secret-token-1234567890'));
      return { ok: true, status: 201, json: async () => ({ ok: true, id: 'bk_2', record_count: 2, checksum_sha256: '9876543210ab', created_at: '2026-12-21T09:05:00Z' }) };
    }
    return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
  }, { audits: [{ id: 'a1', title: 'KT 2026' }], findings: [{ id: 'f1', title: 'PH 1' }] });
  sbx.__getEl('cloudWorkerUrl').value = 'https://auditpro-api.maxtnoob.workers.dev';
  sbx.__getEl('cloudAuthToken').value = 'secret-token-1234567890';
  assert.equal(await sbx.testCloudSyncConnection(), true);
  assert.equal(calls[1].opts.headers.Authorization, 'Bearer secret-token-1234567890');
  const bkRes = await sbx.cloudBackupNow('test note');
  assert.equal(bkRes.id, 'bk_2');

  // Test 401 handling
  const sbx401 = makeCloudSandbox(async (url) => {
    if (url.endsWith('/health')) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    return { ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }) };
  });
  sbx401.__getEl('cloudWorkerUrl').value = 'https://auditpro-api.maxtnoob.workers.dev';
  sbx401.__getEl('cloudAuthToken').value = 'wrong';
  assert.equal(await sbx401.testCloudSyncConnection(), false);
  assert.match(sbx401.__getEl('cloudSyncStatus').textContent, /401/);
  return 'Bearer OK, đủ 13 kho, không rò AUTH_TOKEN, bắt lỗi 401';
});

await runTest('T8', 'cloudSyncPush() chia batch <= 400 (650 bản ghi -> 2 lượt)', async () => {
  const pushBatches = [];
  const docs = Array.from({ length: 650 }, (_, i) => ({ id: `doc_${i}`, title: `CT ${i}`, updated_at: '2026-12-21T01:00:00Z' }));
  const sbx = makeCloudSandbox(async (url, opts) => {
    if (url.endsWith('/api/sync/push')) {
      const body = JSON.parse(opts.body);
      pushBatches.push(body.items.length);
      return { ok: true, status: 200, json: async () => ({ ok: true, upserted: body.items.length, server_time: '2026-12-21T09:10:00Z' }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  }, { documents: docs });
  sbx.__getEl('cloudWorkerUrl').value = 'https://auditpro-api.maxtnoob.workers.dev';
  sbx.__getEl('cloudAuthToken').value = 'tok-123';
  sbx.saveCloudSyncConfig();
  const res = await sbx.cloudSyncPush();
  assert.equal(res.ok, true);
  assert.equal(res.upserted, 650);
  assert.deepEqual(pushBatches, [400, 250]);
  return '650 bản ghi -> 2 batch [400, 250]';
});

await runTest('T9', 'cloudSyncPull() gộp bản mới hơn, bỏ qua bản cũ hơn & bỏ qua deleted', async () => {
  const sbx = makeCloudSandbox(async (url) => {
    assert.ok(url.includes('/api/sync/pull?since='));
    return {
      ok: true, status: 200,
      json: async () => ({
        ok: true, server_time: '2026-12-21T10:00:00Z',
        items: [
          { store: 'audits', id: 'a1', data: { id: 'a1', title: 'Cũ hơn' }, updated_at: '2026-12-20T00:00:00Z', deleted: false },
          { store: 'audits', id: 'a2', data: { id: 'a2', title: 'Mới từ Cloud' }, updated_at: '2026-12-21T09:00:00Z', deleted: false },
          { store: 'audits', id: 'a3', data: { id: 'a3', title: 'Đã xóa' }, updated_at: '2026-12-21T09:30:00Z', deleted: true }
        ]
      })
    };
  }, { audits: [{ id: 'a1', title: 'Bản mới trên máy', updated_at: '2026-12-21T08:00:00Z' }] });
  sbx.__getEl('cloudWorkerUrl').value = 'https://auditpro-api.maxtnoob.workers.dev';
  sbx.__getEl('cloudAuthToken').value = 'tok-123';
  sbx.saveCloudSyncConfig();
  const res = await sbx.cloudSyncPull();
  assert.equal(res.ok, true);
  assert.equal(res.applied, 1);
  assert.equal(res.skippedOlder, 1);
  const audits = sbx.__dbMap.get('audits');
  assert.equal(audits.find((x) => x.id === 'a1').title, 'Bản mới trên máy');
  assert.equal(audits.find((x) => x.id === 'a2').title, 'Mới từ Cloud');
  assert.equal(audits.find((x) => x.id === 'a3'), undefined);
  return 'applied=1, skippedOlder=1, giữ nguyên a1 & không tự xóa';
});

const passed = results.filter((r) => r.ok).length;
console.log(`\nSUMMARY: ${passed}/${results.length} PASS`);
if (passed !== results.length) process.exit(1);
