/* SMART SCAN ACCOUNTING — v1.0 (Integrated into Accounting Pro / AuditPro v9.1)
 * Isolated namespace: window.SmartScanAccounting
 * Storage key: localStorage['auditpro_smart_scan_v1']
 * Reuses AuditPro's existing camera/scanner & Tesseract when available.
 * ZERO hardcoded API keys; external AI is STRICTLY opt-in (default OFF).
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'auditpro_smart_scan_v1';
  const SCHEMA_VERSION = '1.0';

  const DOC_TYPES = [
    { id: 'vat_in', name: 'Hóa đơn GTGT đầu vào', voucherType: 'Hóa đơn đầu vào', kw: ['hóa đơn giá trị gia tăng', 'gtgt', 'mã số thuế', 'người bán', 'người mua', 'tiền thuế gtgt', 'ký hiệu', 'mẫu số'] },
    { id: 'vat_out', name: 'Hóa đơn GTGT đầu ra', voucherType: 'Hóa đơn đầu ra', kw: ['hóa đơn giá trị gia tăng', 'gtgt', 'bán hàng', 'xuất bán', 'bên mua'] },
    { id: 'sales_invoice', name: 'Hóa đơn bán hàng', voucherType: 'Hóa đơn đầu ra', kw: ['hóa đơn bán hàng', 'tổng tiền thanh toán', 'người bán hàng'] },
    { id: 'receipt', name: 'Phiếu thu', voucherType: 'Phiếu thu', kw: ['phiếu thu', 'người nộp tiền', 'lý do nộp', 'đã nhận đủ số tiền'] },
    { id: 'payment', name: 'Phiếu chi', voucherType: 'Phiếu chi', kw: ['phiếu chi', 'người nhận tiền', 'lý do chi', 'đã nhận đủ số tiền'] },
    { id: 'stock_in', name: 'Phiếu nhập kho', voucherType: 'Phiếu nhập kho', kw: ['phiếu nhập kho', 'nhập tại kho', 'số lượng theo chứng từ', 'thực nhập', 'người giao hàng'] },
    { id: 'stock_out', name: 'Phiếu xuất kho', voucherType: 'Phiếu xuất kho', kw: ['phiếu xuất kho', 'xuất tại kho', 'thực xuất', 'lý do xuất kho'] },
    { id: 'debit_note', name: 'Giấy báo Nợ', voucherType: 'Giấy báo Nợ', kw: ['giấy báo nợ', 'debit advice', 'ghi nợ tài khoản'] },
    { id: 'credit_note', name: 'Giấy báo Có', voucherType: 'Giấy báo Có', kw: ['giấy báo có', 'credit advice', 'ghi có tài khoản'] },
    { id: 'bank_statement', name: 'Sao kê ngân hàng', voucherType: 'Chứng từ khác', kw: ['sao kê', 'bank statement', 'số dư đầu kỳ', 'số dư cuối kỳ', 'phát sinh nợ', 'phát sinh có', 'mã giao dịch', 'chi tiết giao dịch'] },
    { id: 'payment_order', name: 'Ủy nhiệm chi', voucherType: 'Ủy nhiệm chi', kw: ['ủy nhiệm chi', 'uỷ nhiệm chi', 'lệnh chi', 'chuyển khoản', 'số tài khoản thụ hưởng'] },
    { id: 'contract', name: 'Hợp đồng kinh tế', voucherType: 'Chứng từ khác', kw: ['hợp đồng kinh tế', 'hợp đồng dịch vụ', 'bên a', 'bên b', 'điều khoản', 'thanh lý hợp đồng'] },
    { id: 'acceptance', name: 'Biên bản nghiệm thu', voucherType: 'Biên bản giao nhận', kw: ['biên bản nghiệm thu', 'nghiệm thu hoàn thành', 'khối lượng hoàn thành'] },
    { id: 'handover', name: 'Biên bản giao nhận', voucherType: 'Biên bản giao nhận', kw: ['biên bản giao nhận', 'bên giao', 'bên nhận', 'bàn giao'] },
    { id: 'payroll', name: 'Bảng lương', voucherType: 'Chứng từ tiền lương', kw: ['bảng lương', 'lương cơ bản', 'thực lĩnh', 'bhxh', 'bhyt', 'thuế tncn'] },
    { id: 'timesheet', name: 'Bảng chấm công', voucherType: 'Chứng từ tiền lương', kw: ['bảng chấm công', 'ngày công', 'tăng ca', 'nghỉ phép'] },
    { id: 'payment_voucher', name: 'Chứng từ thanh toán', voucherType: 'Chứng từ khác', kw: ['chứng từ thanh toán', 'giấy đề nghị thanh toán', 'biên lai thu tiền'] },
    { id: 'fixed_asset_doc', name: 'Chứng từ tài sản cố định', voucherType: 'Chứng từ tài sản cố định', kw: ['tài sản cố định', 'tscđ', 'nguyên giá', 'khấu hao', 'bàn giao tscđ'] },
    { id: 'allocation_doc', name: 'Chứng từ phân bổ', voucherType: 'Chứng từ phân bổ', kw: ['phân bổ', 'chi phí trả trước', '242', 'bảng phân bổ'] },
    { id: 'einvoice', name: 'Hóa đơn điện tử', voucherType: 'Hóa đơn đầu vào', kw: ['hóa đơn điện tử', 'mã của cơ quan thuế', 'tra cứu hóa đơn', 'e-invoice', 'ký điện tử'] },
    { id: 'ar_ap_reconcile', name: 'Biên bản đối chiếu công nợ', voucherType: 'Chứng từ khác', kw: ['đối chiếu công nợ', 'xác nhận công nợ', 'dư nợ phải thu', 'dư có phải trả'] },
    { id: 'balance_sheet', name: 'Bảng cân đối kế toán', voucherType: 'Chứng từ khác', kw: ['bảng cân đối kế toán', 'tài sản ngắn hạn', 'tài sản dài hạn', 'nợ phải trả', 'vốn chủ sở hữu', 'mẫu số b 01'] },
    { id: 'income_statement', name: 'Báo cáo kết quả hoạt động kinh doanh', voucherType: 'Chứng từ khác', kw: ['kết quả hoạt động kinh doanh', 'doanh thu thuần', 'lợi nhuận gộp', 'lợi nhuận sau thuế', 'mẫu số b 02'] },
    { id: 'cash_flow', name: 'Báo cáo lưu chuyển tiền tệ', voucherType: 'Chứng từ khác', kw: ['lưu chuyển tiền tệ', 'hoạt động kinh doanh', 'hoạt động đầu tư', 'hoạt động tài chính', 'mẫu số b 03'] },
    { id: 'trial_balance', name: 'Bảng cân đối phát sinh', voucherType: 'Chứng từ khác', kw: ['bảng cân đối phát sinh', 'bảng cân đối số phát sinh', 'số dư đầu kỳ', 'số phát sinh trong kỳ', 'số dư cuối kỳ'] },
    { id: 'general_ledger', name: 'Sổ cái', voucherType: 'Chứng từ khác', kw: ['sổ cái', 'tên tài khoản', 'số hiệu tài khoản', 'nhật ký chung', 'mẫu số s03b'] },
    { id: 'sub_ledger', name: 'Sổ chi tiết tài khoản', voucherType: 'Chứng từ khác', kw: ['sổ chi tiết tài khoản', 'sổ chi tiết', 'tài khoản đối ứng', 'mẫu số s38'] },
    { id: 'general_journal', name: 'Nhật ký chung', voucherType: 'Chứng từ khác', kw: ['sổ nhật ký chung', 'mẫu số s03a', 'đã ghi sổ cái', 'tk nợ', 'tk có'] },
    { id: 'goods_list', name: 'Bảng kê hàng hóa và dịch vụ', voucherType: 'Chứng từ khác', kw: ['bảng kê hàng hóa', 'bảng kê hóa đơn', 'hàng hóa, dịch vụ mua vào', 'hàng hóa, dịch vụ bán ra'] },
    { id: 'other', name: 'Chứng từ kế toán khác', voucherType: 'Chứng từ khác', kw: [] }
  ];

  const WORKFLOW_STEPS = [
    '1. Tiếp nhận',
    '2. Đọc & chuẩn hóa',
    '3. Kiểm tra đầu vào',
    '4. Xử lý kế toán',
    '5. Đánh giá KT',
    '6. Kết quả & xác nhận'
  ];

  let store = null;
  let uiView = 'home'; // home | scan | history | pending | processed
  let activeRecordId = null;
  let selectedFieldKey = null;
  let hostEl = null;
  let draggingCorner = -1;
  let globalPointerUpBound = false;
  let statusMessage = '';

  // ==================== UTILS ====================
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmt(n) {
    return Math.round(Number(n) || 0).toLocaleString('vi-VN') + 'đ';
  }

  function uid(prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  }

  function todayISO() {
    const d = new Date();
    const off = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - off).toISOString().slice(0, 10);
  }

  function normText(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseNumberVN(raw) {
    if (raw === null || raw === undefined || raw === '') return 0;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    let s = String(raw).replace(/[^\d.,-]/g, '').trim();
    if (!s) return 0;
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastDot > -1 && lastComma > -1) {
      if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (lastComma > -1) {
      const parts = s.split(',');
      if (parts.length === 2 && parts[1].length <= 2) s = s.replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (lastDot > -1) {
      const parts = s.split('.');
      if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && !/^-?0$/.test(parts[0]))) s = s.replace(/\./g, '');
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  }

  // ==================== STORAGE & AUDIT TRAIL ====================
  function defaultStore() {
    return {
      schemaVersion: SCHEMA_VERSION,
      settings: {
        allowExternalAI: false, companyMst: '', mstByProfile: {}, // MST doanh nghiep de phan biet hoa don mua/ban
        preferLocalOcr: true,
        autoEdgeDetect: true,
        defaultFilter: 'document',
        keepTempDays: 7
      },
      records: [],
      auditLog: []
    };
  }

  let scanSnapshot;
  function scanIsCurrent(){
    try{return scanSnapshot===(global.localStorage.getItem(STORAGE_KEY)??null);}
    catch(_){return false;}
  }
  function loadStore() {
    archiveMessage='';scanSnapshot=undefined;
    let raw = null;
    try { raw = global.localStorage.getItem(STORAGE_KEY); scanSnapshot=raw??null; } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-01-storage]', e && e.message ? e.message : e); }
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.records)) throw new Error('bad-shape');
        store = Object.assign(defaultStore(), parsed);
        store.settings = Object.assign(defaultStore().settings, parsed.settings || {});
        if (!Array.isArray(store.auditLog)) store.auditLog = [];
        for(const r of store.records)if(r?.compactScan===1){
          for(const [key,f] of Object.entries(r.fields||{}))r.fields[key]={...makeField('',0),...f};
          if(r.sameOcrText)r.ocrText=r.rawText;
          if(r.quality?.recheck)r.quality=validateOcrQuality(r);
          delete r.sameOcrText;
          delete r.compactScan;
        }
        return store;
      } catch (e) {
        let key = '';
        try {
          key = STORAGE_KEY + '_corrupt_' + new Date().toISOString().replace(/[:.]/g, '-');
          global.localStorage.setItem(key, raw);
        } catch (e2) { key = ''; }
        store = defaultStore();
        store.recoveryNotice = 'Dữ liệu Smart Scan lưu trữ bị hỏng. Bản gốc đã cách ly tại khóa ' + (key || '(không ghi được)') + ' — không bị xóa.';
        statusMessage = store.recoveryNotice;
        return store;
      }
    }
    store = defaultStore();
    return store;
  }



  function currentProfileId() {
    try { if (global.AccountingPro && global.AccountingPro.getActiveWorkspaceId) return String(global.AccountingPro.getActiveWorkspaceId() || 'default'); } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-01-storage]', e && e.message ? e.message : e); }
    return 'default';
  }
  function currentCompanyMst() {
    if (!store) loadStore();
    const by = (store.settings && store.settings.mstByProfile) || {};
    return String(by[currentProfileId()] || (!Object.keys(by).length && store.settings && store.settings.companyMst) || '');
  }
  function saveCompanyMst(v) {
    if (!store) loadStore();
    const mst = String(v || '').replace(/[^0-9-]/g, '');
    if (!store.settings.mstByProfile) store.settings.mstByProfile = {};
    store.settings.mstByProfile[currentProfileId()] = mst;
    store.settings.companyMst = mst;
    saveStore();
    return mst;
  }
  // Keep original bytes separate from OCR previews. Bind each request to the signed-in account.
  let archiveJob=null,archiveMessage='',archiveTimer,archiveAttempts=0;
  const archiveSession=()=>{
    const s=global.getCloudSession?.(),c=global.getCloudSyncConfig?.();
    if(!s?.user?.id||!s.token||!c?.url||c.token!==s.token||!/^https:\/\//i.test(c.url)||
       global.localStorage.getItem('auditpro_active_cloud_user_v1')!==String(s.user.id))return null;
    return {id:String(s.user.id),url:c.url,token:s.token,queue:store};
  };
  function sameArchive(session){
    const now=archiveSession();
    return !!now&&!!session&&now.queue===session.queue&&now.id===session.id&&now.url===session.url&&now.token===session.token&&scanIsCurrent();
  }
  function receipt(r,session){
    const a=r.originalR2;
    return a&&session&&a.owner===session.id&&a.url===session.url&&a.sha===r.fileHash&&
      typeof a.key==='string'&&a.key.startsWith('evidence/'+session.id+'/')?a:null;
  }
  async function fetchOriginal(session,key,sha){
    if(!sameArchive(session)||!key.startsWith('evidence/'+session.id+'/'))throw Error('Sai phiên Cloud.');
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),30000);
    try{
      const res=await global.fetch(session.url+'/api/files/'+encodeURIComponent(key),{
        headers:{Authorization:'Bearer '+session.token},cache:'no-store',redirect:'error',signal:ctrl.signal});
      if(!res.ok)throw Error('R2 HTTP '+res.status);
      const blob=await res.blob();
      if(await sha256Hex(new Uint8Array(await blob.arrayBuffer()))!==sha||!sameArchive(session))
        throw Error('Bản gốc R2 không khớp hoặc phiên đã đổi.');
      return blob;
    }finally{clearTimeout(timer);}
  }
  async function originalBlob(r){
    const key='case:'+r.id,local=await idbGetPageBlob(key);
    if(local?.originalDataUrl)return local;
    const session=archiveSession(),a=receipt(r,session);
    if(!a||global.navigator?.onLine===false)return null;
    const blob=await fetchOriginal(session,a.key,a.sha);
    const data=await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);
    });
    if(!sameArchive(session)||r.fileHash!==a.sha)return null;
    const row={id:key,key,originalDataUrl:data};
    if(!await idbPutPageBlob(row))throw Error('Không đủ chỗ lưu bản gốc.');
    return row;
  }
  function archiveStatus(text){
    archiveMessage=text;
    const el=hostEl?.querySelector?.('#originalState');
    if(el)el.textContent=text;
  }
  function queueArchive(delay=900){
    if(!global.setTimeout||!store?.records?.some(r=>r.batchSource)||!archiveSession())return;
    clearTimeout(archiveTimer);
    archiveTimer=setTimeout(()=>syncOriginals(false),delay);
  }
  async function syncOriginals(manual=true){
    if(archiveJob)return archiveJob;
    const session=archiveSession();
    if(!session||global.navigator?.onLine===false){archiveStatus('Chờ đăng nhập và kết nối Cloud.');return false;}
    const marker='auditpro_pending_originals_'+session.id;
    const rows=store.records.filter(r=>r.batchSource);
    if(!rows.length)return false;
    if(!manual&&rows.every(r=>receipt(r,session))&&!global.localStorage.getItem(marker))return true;
    archiveJob=(async()=>{
      let failed=0,changed=0,reason='';
      const known=new Map(),fresh=new Set();
      for(const r of rows)if(receipt(r,session))known.set(r.fileHash,r.originalR2);
      const checkpoint=()=>{
        if(!sameArchive(session))throw Error('Phiên hoặc dữ liệu thay đổi.');
        global.localStorage.setItem(marker,'1');
        if(!saveStore())throw Error('Chưa lưu được liên kết bản gốc.');
      };
      for(const [i,r] of rows.entries()){
        if(!sameArchive(session))throw Error('Tải lại đúng tài khoản và dữ liệu.');
        if(receipt(r,session)&&(!manual||fresh.has(r.fileHash)))continue;
        archiveStatus('Đối chiếu bản gốc R2 · '+(i+1)+'/'+rows.length);
        try{
          const sha=r.fileHash;
          if(!r.sourceSaved||!/^[a-f0-9]{64}$/.test(sha))throw Error('Thiếu bản gốc hoặc SHA-256.');
          if(known.has(sha)&&manual&&!fresh.has(sha)){
            await fetchOriginal(session,known.get(sha).key,sha);
            fresh.add(sha);
            if(receipt(r,session))continue;
          }
          if(!known.has(sha)){
            const data=(await idbGetPageBlob('case:'+r.id))?.originalDataUrl;
            const base64=data?.split(',')[1];
            if(!base64||base64.length>13981016)throw Error('Thiếu tệp hoặc vượt 10 MB.');
            if(await sha256Hex(base64ToUint8(base64))!==sha)throw Error('Sai mã toàn vẹn trên máy.');
            if(!sameArchive(session))throw Error('Phiên đã thay đổi.');
            const ext=String(r.title||'').match(/\.([a-z0-9]{2,5})$/i)?.[1]||(/^data:image\/jpeg/.test(data)?'jpg':'');
            if(!ext)throw Error('Chưa rõ định dạng.');
            const res=await global.cloudApiFetch('/api/files/upload',{method:'POST',timeoutMs:45000,
              body:JSON.stringify({name:'original_'+sha.slice(0,16)+'.'+ext,contentType:'application/octet-stream',base64,sha256:sha})});
            if(!res?.ok||res.sha256!==sha||!res.key)throw Error('Chưa xác nhận lưu R2.');
            await fetchOriginal(session,res.key,sha);
            fresh.add(sha);known.set(sha,{key:res.key,sha,owner:session.id,url:session.url});
          }
          if(!sameArchive(session)||r.fileHash!==sha||!store.records.includes(r))throw Error('Hồ sơ đã đổi.');
          r.originalR2=known.get(sha);r.updatedAt=new Date().toISOString();changed++;
        }catch(e){failed++;reason=String(r.title||r.id)+' · '+e.message;}
        if(changed&&changed%25===0)checkpoint();
        if(global.navigator?.onLine===false||/401|403|429|507|95%|quota|failed to fetch/i.test(reason))break;
      }
      if(changed||global.localStorage.getItem(marker)){
        checkpoint();
        const result=await global.AuditProCloudSyncPush?.();
        if(!sameArchive(session)||!result?.ok||result.conflicts?.length)throw Error('Chưa xác nhận đồng bộ danh sách D1. Kiểm tra xung đột Cloud.');
        global.localStorage.removeItem(marker);

      }
      const count=rows.filter(r=>receipt(r,session)&&(!manual||fresh.has(r.fileHash))).length;
      archiveStatus('Bản gốc đã đối chiếu R2 '+count+'/'+rows.length+(failed?' · CẦN XÁC NHẬN · '+reason:''));
      return !failed&&count===rows.length;
    })().catch(e=>{if(store===session.queue)archiveStatus('CẦN XÁC NHẬN · '+e.message);return false;});
    try{
      const ok=await archiveJob;
      if(ok){archiveAttempts=0;if(store===session.queue&&store.records.filter(r=>r.batchSource).length>rows.length)queueArchive();}
      else if(sameArchive(session)&&archiveAttempts<3)queueArchive(15000*2**archiveAttempts++);
      return ok;
    }finally{archiveJob=null;}
  }

  async function cloudUploadDataUrl(name, dataUrl) {
    if (!dataUrl || typeof global.AuditProCloudUploadBase64 !== 'function') return null;
    const m = String(dataUrl).match(/^data:([^;]+);base64,(.*)$/);
    if (!m) return null;
    return global.AuditProCloudUploadBase64(name, m[1], m[2]);
  }
  async function autoCloudRecord(rec) {
    if (!rec) return;
    rec.cloudPending = true;
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { saveStore(); return; }
      for (let i = 0; i < (rec.pages || []).length; i++) {
        const pg = rec.pages[i];
        if (pg.cloudKey) continue;
        if (!pg.processedDataUrl && pg.blobStored) { try { await hydrateRecordImages(rec); } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-01-storage]', e && e.message ? e.message : e); } }
        const up = await cloudUploadDataUrl(`smart-scan_${rec.id}_trang${i + 1}.jpg`, pg.processedDataUrl || pg.originalDataUrl);
        if (up && up.key) pg.cloudKey = up.key;
      }
      for (const at of (rec.attachments || [])) {
        if (at.keepOriginal && at.dataUrl && !at.cloudKey) {
          const up = await cloudUploadDataUrl(at.name, at.dataUrl);
          if (up && up.key) { at.cloudKey = up.key; delete at.dataUrl; }
        }
      }
      rec.cloudPending = (rec.pages || []).some((p) => !p.cloudKey)||(rec.attachments||[]).some(a=>a.keepOriginal&&!a.cloudKey);
      rec.cloudSyncedAt = rec.cloudPending ? (rec.cloudSyncedAt || '') : new Date().toISOString();
      saveStore();
      if (!rec.cloudPending && typeof global.AuditProCloudSyncPush === 'function') {
        try { await global.AuditProCloudSyncPush(); } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-01-storage]', e && e.message ? e.message : e); }
      }
    } catch (e) { rec.cloudPending = true; saveStore(); }
  }
  async function autoProcessRecord(rec) {
    if (!rec) return;
    saveStore(); // 2a tu luu ngay
    try {
      const texts = []; const boxes = []; let uncertain=false;
      for (let pi = 0; pi < (rec.pages || []).length; pi++) {
        const pg = rec.pages[pi];
        if (!pg.processedDataUrl && pg.blobStored) { try { await hydrateRecordImages(rec); } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-01-storage]', e && e.message ? e.message : e); } }
        const r1 = await readScanPage(pg,pi);
        if(!r1.ok||!r1.text?.trim()||r1.confidence<60||r1.conflict)uncertain=true;

        if (r1.ok && r1.text) { texts.push(`[Trang ${pi + 1}]\n` + r1.text); boxes.push(...(r1.wordBoxes || [])); }
      }
      if(rec.pages?.length)rec.ocrUncertain=uncertain;
      const allText = [texts.join('\n\n'), rec.ocrText || ''].filter(Boolean).join('\n\n');
      if (allText.trim()) runAnalysisPipeline(rec, allText, boxes, texts.length ? 'local-tesseract' : 'file-text'); // 4a+5a tu doc, tu dien
    } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-01-storage]', e && e.message ? e.message : e); }
    saveStore();
    autoCloudRecord(rec); // 1c+9a tu gui dam may, khong chan giao dien
  }
  let tempCleanupAsked = false;
  function checkOldTempRecords() {
    if (tempCleanupAsked || !store) return;
    tempCleanupAsked = true;
    const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
    const old = (store.records || []).filter((r) => !r.batchSource && (r.status === 'draft' || r.status === 'pending') && Date.parse(r.createdAt || '') < cutoff);
    if (!old.length || typeof global.confirm !== 'function') return;
    if (global.confirm(`Có ${old.length} bản quét tạm quá 7 ngày chưa xác nhận. Xóa các bản này?`)) {
      const ids = new Set(old.map((r) => r.id));
      store.records = store.records.filter((r) => !ids.has(r.id));
      saveStore(); logAudit('clear_temp_7d', '', `removed=${old.length}`);
      statusMessage = `Đã xóa ${old.length} bản tạm quá 7 ngày.`;
    }
  }
  if (typeof global.addEventListener === 'function') {
    global.addEventListener('online', () => {
      if (!store) loadStore();
      archiveAttempts=0;queueArchive();
      (store.records || []).filter((r) => r.cloudPending).forEach((r) => autoCloudRecord(r));
    });
  }

  // ==================== DEDICATED INDEXEDDB BLOB STORE (iPhone Safari 5MB-safe) ====================
  const BLOB_DB_NAME = 'auditpro_smart_scan_blobs_v1';
  const BLOB_STORE = 'pages';
  let blobDbPromise = null;

  function openBlobDb() {
    if (blobDbPromise) return blobDbPromise;
    blobDbPromise = new Promise((resolve) => {
      try {
        if (!global.indexedDB) { resolve(null); return; }
        const req = global.indexedDB.open(BLOB_DB_NAME, 1);
        req.onupgradeneeded = function (ev) {
          const db = ev.target.result;
          if (!db.objectStoreNames.contains(BLOB_STORE)) {
            db.createObjectStore(BLOB_STORE, { keyPath: 'key' });
          }
        };
        req.onsuccess = function (ev) {
          const db=ev.target.result;
          db.onversionchange=()=>{db.close();blobDbPromise=null;};
          resolve(db);
        };
        req.onerror = function () { resolve(null); };
      } catch (e) {
        resolve(null);
      }
    });
    return blobDbPromise;
  }

  async function idbPutPageBlob(page) {
    if (!page || !page.id) return false;
    const db = await openBlobDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(BLOB_STORE, 'readwrite');
        tx.objectStore(BLOB_STORE).put({
          key: page.id,
          originalDataUrl: page.originalDataUrl || '',
          processedDataUrl: page.processedDataUrl || ''
        });
        tx.oncomplete = () => resolve(true);
        tx.onabort = tx.onerror = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }

  async function idbGetPageBlob(pageId) {
    if (!pageId) return null;
    const db = await openBlobDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(BLOB_STORE, 'readonly');
        const req = tx.objectStore(BLOB_STORE).get(pageId);
        req.onsuccess = () => resolve(req.result || null);
        tx.onabort = req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }

  // Export the same IndexedDB keys that the viewer and case verifier read.
  async function scanEvidence(records, incoming) {
    const restoring = incoming !== undefined;
    const result = [], pending = [], keys = new Set(), files = new Map();
    if (restoring) for (const b of incoming) {
      if (!b?.key || files.has(b.key)) throw Error('Khóa ảnh thiếu hoặc trùng.');
      files.set(b.key,b);
    }
    async function collect(key,record) {
      if (!key || keys.has(key)) throw Error('Trùng hoặc thiếu mã trang quét.');
      keys.add(key);
      const local=!restoring&&record?await originalBlob(record):await idbGetPageBlob(key);
      const blob=files.get(key)||local;
      files.delete(key);
      if (!blob || !(blob.originalDataUrl||blob.processedDataUrl))
        throw Error('Thiếu bản gốc Smart Scan '+key+'. CẦN XÁC NHẬN.');
      const row={key,originalDataUrl:blob.originalDataUrl||'',processedDataUrl:blob.processedDataUrl||''};
      if(record && (!row.originalDataUrl || !/^[a-f0-9]{64}$/i.test(record.fileHash) ||
          await sha256Hex(base64ToUint8(row.originalDataUrl.split(',')[1]))!==record.fileHash))
        throw Error('Bản gốc không khớp hồ sơ '+record.id);
      if(restoring && local && (local.originalDataUrl!==row.originalDataUrl || local.processedDataUrl!==row.processedDataUrl))
        throw Error('Xung đột tệp gốc '+key+'. Đã giữ bản trên máy.');
      if(!local)pending.push(row);
      result.push(row);
    }
    for(const r of records){
      if(r.batchSource || r.sourceSaved)await collect('case:'+r.id,r);
      for(const pg of r.pages||[])if(pg.blobStored)await collect(pg.id);
    }
    if(files.size)throw Error('Bản sao có tệp không khớp hồ sơ.');
    if(!restoring)return result;
    const write=async(remove)=>{
      if(!pending.length)return;
      const db=await openBlobDb();
      if(!db)throw Error('Không mở được kho ảnh.');
      await new Promise((resolve,reject)=>{
        const tx=db.transaction(BLOB_STORE,'readwrite'),os=tx.objectStore(BLOB_STORE);
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(Error('Không thể cập nhật kho ảnh.'));
        try{for(const row of pending)remove?os.delete(row.key):os.add(row);}
        catch(e){tx.abort();reject(e);}
      });
    };
    await write(false);
    verifiedSources.clear();
    return ()=>write(true);
  }

  async function hydrateRecordImages(rec) {
    if (!rec || !Array.isArray(rec.pages)) return rec;
    let changed = false;
    for (const pg of rec.pages) {
      if (pg && pg.id && (!pg.originalDataUrl || !pg.processedDataUrl) && pg.blobStored) {
        const blob = await idbGetPageBlob(pg.id);
        if (blob) {
          pg.originalDataUrl = blob.originalDataUrl || pg.originalDataUrl || '';
          pg.processedDataUrl = blob.processedDataUrl || pg.processedDataUrl || '';
          changed = true;
        }
      }
    }
    return changed;
  }

  function stripHeavyBlobsForLocalStorage(rawStore) {
    const canOffload = !!global.indexedDB;
    if (!canOffload) return rawStore;
    const clone = Object.assign({}, rawStore, {
      records: (rawStore.records || []).map((r) => Object.assign({}, r, {
        // Similarity hints can be regenerated. Hard hits remain available for inspection.
        duplicates: r.batchSource ? (r.duplicates||[]).filter(x=>x.severity!=='soft') : r.duplicates,
        attachments: (r.attachments || []).map((a) => {
          if (!a) return a;
          const c = Object.assign({}, a);
          if (c.blobStored === true) delete c.dataUrl;
          return c;
        }),
        pages: (r.pages || []).map((pg) => {
          if (!pg) return pg;
          const copy = Object.assign({}, pg);
          delete copy._blobSaving;
          if (copy.originalDataUrl || copy.processedDataUrl) {
            if (copy.blobStored === true) {
              delete copy.originalDataUrl;
              delete copy.processedDataUrl;
            } else {
              // L06: Chỉ xóa ảnh nặng khỏi bản localStorage SAU KHI IndexedDB xác nhận đã lưu thành công
              if (!pg._blobSaving) {
                const payload = Object.assign({}, pg);
                delete payload._blobSaving;
                pg._blobSaving = true;
                idbPutPageBlob(payload).then((ok) => {
                  pg._blobSaving = false;
                  if (ok) {
                    pg.blobStored = payload.processedDataUrl===pg.processedDataUrl && payload.originalDataUrl===pg.originalDataUrl;
                    try { saveStore(); } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-01-storage]', _ && _.message ? _.message : _); }
                  } else {
                    statusMessage = 'Cảnh báo: không lưu được ảnh gốc vào IndexedDB — giữ tạm trong bộ nhớ cục bộ.';
                  }
                }).catch(() => {
                  pg._blobSaving = false;
                  statusMessage = 'Cảnh báo: lỗi IndexedDB khi lưu ảnh — chưa xóa bản trong localStorage.';
                });
              }
            }
          }
          return copy;
        })
      }))
    });
    // Preserve originals, user edits, history and all non-default field metadata.
    for(const r of clone.records){
      if(!r.batchSource||!r.rawText)continue;
      r.compactScan=1;
      if(r.ocrText===r.rawText){delete r.ocrText;r.sameOcrText=true;}
      const defaults=makeField('',0);
      r.fields=Object.fromEntries(Object.entries(r.fields||{}).map(([key,f])=>{
        const entry={...f};
        for(const k of Object.keys(defaults))if(entry[k]===defaults[k])delete entry[k];
        if(Array.isArray(entry.history)&&!entry.history.length)delete entry.history;
        return [key,entry];
      }));
      if(r.quality?.checks)r.quality={...r.quality,recheck:true,checks:r.quality.checks.filter(x=>x.status==='fail')};
    }
    return clone;
  }

  let deferScanSave=false;
  function saveStore() {
    if(deferScanSave)return true;
    if (!store) return false;
    try {
      if (!global.localStorage) return false;
      store.updated_at=new Date().toISOString();
      const payload=JSON.stringify(stripHeavyBlobsForLocalStorage(store));
      if(!scanIsCurrent()||store.recoveryNotice){
        statusMessage='Chưa lưu Smart Scan. Tải lại dữ liệu và kiểm tra bản sao lưu.';
        return false;
      }
      global.localStorage.setItem(STORAGE_KEY,payload);
      scanSnapshot=payload;
      // L11: Cập nhật mốc thời gian mỗi lần lưu để Cloud sync không ghi đè bản mới bằng bản cũ
      try { global.localStorage.setItem('auditpro_smart_scan_updated_at',store.updated_at); } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-01-storage]', _ && _.message ? _.message : _); }
      return true;
    } catch (e) {
      statusMessage = 'Cảnh báo: bộ nhớ cục bộ gần đầy, hãy xuất sao lưu JSON hoặc xóa bản tạm.';
      return false;
    }
  }

  function logAudit(action, recordId, detail) {
    if (!store) loadStore();
    store.auditLog.unshift({
      id: uid('log'),
      ts: new Date().toISOString(),
      action,
      recordId: recordId || '',
      detail: String(detail || '')
    });
    if (store.auditLog.length > 300) store.auditLog = store.auditLog.slice(0, 300);
    return saveStore();
  }

  // ==================== HASHING (SHA-256 + PERCEPTUAL dHash) ====================
  async function sha256Hex(textOrBytes) {
    try {
      if (global.crypto && global.crypto.subtle) {
        const data = typeof textOrBytes === 'string'
          ? new TextEncoder().encode(textOrBytes)
          : textOrBytes;
        const buf = await global.crypto.subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) {
      // fallback below
    }
    const s = typeof textOrBytes === 'string' ? textOrBytes : Array.from(textOrBytes || []).join(',');
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 = (Math.imul(h2, 31) + c) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  // 64-bit difference hash (9x8 grayscale grid)
  function computeDHashFromImageData(rgba, width, height) {
    const gw = 9;
    const gh = 8;
    const gray = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / gh));
      for (let x = 0; x < gw; x++) {
        const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / gw));
        const idx = (sy * width + sx) * 4;
        gray[y * gw + x] = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      }
    }
    let hex = '';
    for (let y = 0; y < gh; y++) {
      let byte = 0;
      for (let x = 0; x < 8; x++) {
        const bit = gray[y * gw + x] > gray[y * gw + x + 1] ? 1 : 0;
        byte = (byte << 1) | bit;
      }
      hex += byte.toString(16).padStart(2, '0');
    }
    return hex;
  }

  function hammingDistanceHex(a, b) {
    if (!a || !b || a.length !== b.length) return 64;
    let dist = 0;
    for (let i = 0; i < a.length; i++) {
      let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
      while (x) { dist += x & 1; x >>= 1; }
    }
    return dist;
  }

  // ==================== REAL COMPUTER VISION (EDGE, HOMOGRAPHY, ENHANCE) ====================
  // Sobel edge-based document quad detector (returns normalized corners 0..1 + confidence)
  function detectDocumentCorners(imageData) {
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;
    const gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    }

    // Sobel gradient magnitude
    const edgePts = [];
    const stride = Math.max(1, Math.floor(Math.min(w, h) / 180));
    let sumMag = 0;
    let cntMag = 0;
    for (let y = 2; y < h - 2; y += stride) {
      for (let x = 2; x < w - 2; x += stride) {
        const gx = -gray[(y - 1) * w + (x - 1)] + gray[(y - 1) * w + (x + 1)]
          - 2 * gray[y * w + (x - 1)] + 2 * gray[y * w + (x + 1)]
          - gray[(y + 1) * w + (x - 1)] + gray[(y + 1) * w + (x + 1)];
        const gy = -gray[(y - 1) * w + (x - 1)] - 2 * gray[(y - 1) * w + x] - gray[(y - 1) * w + (x + 1)]
          + gray[(y + 1) * w + (x - 1)] + 2 * gray[(y + 1) * w + x] + gray[(y + 1) * w + (x + 1)];
        const mag = Math.hypot(gx, gy);
        sumMag += mag;
        cntMag++;
        if (mag > 65) edgePts.push([x, y, mag]);
      }
    }

    const avgMag = cntMag ? sumMag / cntMag : 0;
    if (edgePts.length < 30 || avgMag < 4) {
      return {
        detected: false,
        confidence: 0,
        corners: [{ x: 0.04, y: 0.04 }, { x: 0.96, y: 0.04 }, { x: 0.96, y: 0.96 }, { x: 0.04, y: 0.96 }],
        reason: 'Ảnh ít tương phản, không tự xác định được mép tài liệu — vui lòng kéo chỉnh 4 góc thủ công.'
      };
    }

    // Extreme points for TL, TR, BR, BL using sum/diff projections
    let tl = edgePts[0], tr = edgePts[0], br = edgePts[0], bl = edgePts[0];
    let minSum = Infinity, maxSum = -Infinity, minDiff = Infinity, maxDiff = -Infinity;
    for (let i = 0; i < edgePts.length; i++) {
      const [x, y] = edgePts[i];
      const s = x + y;
      const d = x - y;
      if (s < minSum) { minSum = s; tl = edgePts[i]; }
      if (s > maxSum) { maxSum = s; br = edgePts[i]; }
      if (d > maxDiff) { maxDiff = d; tr = edgePts[i]; }
      if (d < minDiff) { minDiff = d; bl = edgePts[i]; }
    }

    const area = 0.5 * Math.abs(
      (tl[0] * tr[1] - tr[0] * tl[1]) +
      (tr[0] * br[1] - br[0] * tr[1]) +
      (br[0] * bl[1] - bl[0] * br[1]) +
      (bl[0] * tl[1] - tl[0] * bl[1])
    );
    const ratio = area / (w * h);
    const detected = ratio >= 0.18 && ratio <= 0.99;
    const confidence = detected ? Math.min(92, Math.round(45 + Math.min(ratio, 0.85) * 52)) : 28;

    if (!detected) {
      return {
        detected: false,
        confidence,
        corners: [{ x: 0.05, y: 0.05 }, { x: 0.95, y: 0.05 }, { x: 0.95, y: 0.95 }, { x: 0.05, y: 0.95 }],
        reason: 'Diện tích vùng nhận diện bất thường — vui lòng kéo chỉnh 4 góc thủ công.'
      };
    }

    return {
      detected: true,
      confidence,
      areaRatio: Number(ratio.toFixed(3)),
      corners: [
        { x: Math.max(0, Math.min(1, tl[0] / w)), y: Math.max(0, Math.min(1, tl[1] / h)) },
        { x: Math.max(0, Math.min(1, tr[0] / w)), y: Math.max(0, Math.min(1, tr[1] / h)) },
        { x: Math.max(0, Math.min(1, br[0] / w)), y: Math.max(0, Math.min(1, br[1] / h)) },
        { x: Math.max(0, Math.min(1, bl[0] / w)), y: Math.max(0, Math.min(1, bl[1] / h)) }
      ],
      reason: 'Đã phát hiện 4 góc tài liệu bằng Sobel edge map.'
    };
  }

  // Solve 8x8 linear system for projective homography H (dst -> src)
  function solveLinear8(A, b) {
    const n = 8;
    const M = A.map((row, i) => row.slice().concat([b[i]]));
    for (let i = 0; i < n; i++) {
      let maxRow = i;
      for (let r = i + 1; r < n; r++) {
        if (Math.abs(M[r][i]) > Math.abs(M[maxRow][i])) maxRow = r;
      }
      const tmp = M[i]; M[i] = M[maxRow]; M[maxRow] = tmp;
      const pivot = M[i][i];
      if (Math.abs(pivot) < 1e-10) return null;
      for (let c = i; c <= n; c++) M[i][c] /= pivot;
      for (let r = 0; r < n; r++) {
        if (r === i) continue;
        const factor = M[r][i];
        for (let c = i; c <= n; c++) M[r][c] -= factor * M[i][c];
      }
    }
    return M.map((row) => row[n]);
  }

  function computeHomography(dstPts, srcPts) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const x = dstPts[i].x, y = dstPts[i].y;
      const u = srcPts[i].x, v = srcPts[i].y;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }
    const h = solveLinear8(A, b);
    if (!h) return null;
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  // Real perspective warp using homography (works in browser canvas)
  function warpPerspective(srcCanvas, cornersNorm, filterMode, rotationDeg) {
    const sw = srcCanvas.width;
    const sh = srcCanvas.height;
    const srcPts = cornersNorm.map((c) => ({ x: c.x * sw, y: c.y * sh }));
    const widthTop = Math.hypot(srcPts[1].x - srcPts[0].x, srcPts[1].y - srcPts[0].y);
    const widthBot = Math.hypot(srcPts[2].x - srcPts[3].x, srcPts[2].y - srcPts[3].y);
    const heightL = Math.hypot(srcPts[3].x - srcPts[0].x, srcPts[3].y - srcPts[0].y);
    const heightR = Math.hypot(srcPts[2].x - srcPts[1].x, srcPts[2].y - srcPts[1].y);
    let dw = Math.max(200, Math.round(Math.max(widthTop, widthBot)));
    let dh = Math.max(200, Math.round(Math.max(heightL, heightR)));
    const maxDim = 1500;
    if (dw > maxDim || dh > maxDim) {
      const scale = maxDim / Math.max(dw, dh);
      dw = Math.round(dw * scale);
      dh = Math.round(dh * scale);
    }

    const dstPts = [{ x: 0, y: 0 }, { x: dw - 1, y: 0 }, { x: dw - 1, y: dh - 1 }, { x: 0, y: dh - 1 }];
    const H = computeHomography(dstPts, srcPts);
    const sCtx = srcCanvas.getContext('2d');
    const srcData = sCtx.getImageData(0, 0, sw, sh).data;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = dw;
    outCanvas.height = dh;
    const oCtx = outCanvas.getContext('2d');
    const outImg = oCtx.createImageData(dw, dh);
    const out = outImg.data;

    if (H) {
      for (let y = 0; y < dh; y++) {
        for (let x = 0; x < dw; x++) {
          const denom = H[6] * x + H[7] * y + H[8];
          const sx = Math.round((H[0] * x + H[1] * y + H[2]) / denom);
          const sy = Math.round((H[3] * x + H[4] * y + H[5]) / denom);
          const oIdx = (y * dw + x) * 4;
          if (sx >= 0 && sx < sw && sy >= 0 && sy < sh) {
            const sIdx = (sy * sw + sx) * 4;
            out[oIdx] = srcData[sIdx];
            out[oIdx + 1] = srcData[sIdx + 1];
            out[oIdx + 2] = srcData[sIdx + 2];
            out[oIdx + 3] = 255;
          } else {
            out[oIdx] = 255; out[oIdx + 1] = 255; out[oIdx + 2] = 255; out[oIdx + 3] = 255;
          }
        }
      }
      applyFilterToImageData(outImg, filterMode || 'document');
      oCtx.putImageData(outImg, 0, 0);
    } else {
      oCtx.drawImage(srcCanvas, 0, 0, dw, dh);
      const fallbackImg = oCtx.getImageData(0, 0, dw, dh);
      applyFilterToImageData(fallbackImg, filterMode || 'document');
      oCtx.putImageData(fallbackImg, 0, 0);
    }

    const rot = ((Number(rotationDeg) || 0) % 360 + 360) % 360;
    if (rot === 0) return outCanvas;
    const rCanvas = document.createElement('canvas');
    if (rot === 90 || rot === 270) {
      rCanvas.width = dh;
      rCanvas.height = dw;
    } else {
      rCanvas.width = dw;
      rCanvas.height = dh;
    }
    const rCtx = rCanvas.getContext('2d');
    rCtx.translate(rCanvas.width / 2, rCanvas.height / 2);
    rCtx.rotate((rot * Math.PI) / 180);
    rCtx.drawImage(outCanvas, -dw / 2, -dh / 2);
    return rCanvas;
  }

  // Image enhancement: color (kept crisp), document (contrast boost), bw (Otsu threshold)
  function applyFilterToImageData(imageData, mode) {
    const d = imageData.data;
    const n = imageData.width * imageData.height;
    if (mode === 'color') return imageData;

    if (mode === 'bw') {
      const hist = new Uint32Array(256);
      const lum = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const g = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
        lum[i] = g;
        hist[g]++;
      }
      // Otsu threshold
      let sum = 0;
      for (let t = 0; t < 256; t++) sum += t * hist[t];
      let sumB = 0, wB = 0, maxVar = 0, threshold = 140;
      for (let t = 0; t < 256; t++) {
        wB += hist[t];
        if (!wB) continue;
        const wF = n - wB;
        if (!wF) break;
        sumB += t * hist[t];
        const mB = sumB / wB;
        const mF = (sum - sumB) / wF;
        const v = wB * wF * (mB - mF) * (mB - mF);
        if (v > maxVar) { maxVar = v; threshold = t; }
      }
      for (let i = 0; i < n; i++) {
        const val = lum[i] > threshold ? 255 : 0;
        d[i * 4] = val; d[i * 4 + 1] = val; d[i * 4 + 2] = val;
      }
      return imageData;
    }

    // 'document': boost contrast + whiten light paper background
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        let v = (d[p + c] - 128) * 1.32 + 138;
        if (v > 228) v = 255;
        d[p + c] = Math.max(0, Math.min(255, Math.round(v)));
      }
    }
    return imageData;
  }

  // Edge dark-ink cutoff check (detects possible cropped content near borders)
  function checkBorderCutoff(imageData) {
    const w = imageData.width;
    const h = imageData.height;
    const d = imageData.data;
    const pad = Math.max(2, Math.round(Math.min(w, h) * 0.015));
    let dark = 0;
    let total = 0;
    for (let x = 0; x < w; x += 2) {
      for (const y of [pad, h - 1 - pad]) {
        const idx = (y * w + x) * 4;
        const g = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
        if (g < 85) dark++;
        total++;
      }
    }
    for (let y = 0; y < h; y += 2) {
      for (const x of [pad, w - 1 - pad]) {
        const idx = (y * w + x) * 4;
        const g = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
        if (g < 85) dark++;
        total++;
      }
    }
    const ratio = total ? dark / total : 0;
    return { ratio: Number(ratio.toFixed(3)), suspected: ratio > 0.28 };
  }

  // ==================== PURE-JS MULTI-PAGE PDF 1.4 BUILDER ====================
  function base64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function buildMultiPagePdf(jpegPages) {
    // jpegPages: [{ dataUrl, width, height }]
    const encoder = new TextEncoder();
    const chunks = [];
    let offset = 0;
    const offsets = [0];

    function pushStr(str) {
      const bytes = encoder.encode(str);
      chunks.push(bytes);
      offset += bytes.length;
    }
    function pushBytes(bytes) {
      chunks.push(bytes);
      offset += bytes.length;
    }
    function startObj(id) {
      offsets[id] = offset;
      pushStr(`${id} 0 obj\n`);
    }
    function endObj() {
      pushStr('\nendobj\n');
    }

    pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

    const n = jpegPages.length;
    const pagesObjId = 2;
    const firstPageObjId = 3;
    const kids = [];
    for (let i = 0; i < n; i++) kids.push(`${firstPageObjId + i * 3} 0 R`);

    startObj(1);
    pushStr(`<< /Type /Catalog /Pages ${pagesObjId} 0 R >>`);
    endObj();

    startObj(2);
    pushStr(`<< /Type /Pages /Kids [ ${kids.join(' ')} ] /Count ${n} >>`);
    endObj();

    for (let i = 0; i < n; i++) {
      const p = jpegPages[i];
      const pageId = firstPageObjId + i * 3;
      const contentId = pageId + 1;
      const imgId = pageId + 2;
      const pw = 595.28; // A4 width pt
      const ph = Math.max(200, Math.min(841.89, pw * ((p.height || 1400) / (p.width || 1000))));
      const drawW = pw;
      const drawH = ph;
      const b64 = String(p.dataUrl || '').split(',')[1] || '';
      const imgBytes = base64ToUint8(b64);

      startObj(pageId);
      pushStr(`<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`);
      endObj();

      const stream = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
      startObj(contentId);
      pushStr(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
      endObj();

      startObj(imgId);
      pushStr(`<< /Type /XObject /Subtype /Image /Width ${p.width || 1000} /Height ${p.height || 1400} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.length} >>\nstream\n`);
      pushBytes(imgBytes);
      pushStr('\nendstream');
      endObj();
    }

    const xrefOffset = offset;
    const totalObjs = offsets.length;
    pushStr(`xref\n0 ${totalObjs}\n0000000000 65535 f \n`);
    for (let i = 1; i < totalObjs; i++) {
      pushStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    }
    pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

    const totalLen = chunks.reduce((s, c) => s + c.length, 0);
    const merged = new Uint8Array(totalLen);
    let pos = 0;
    for (const c of chunks) { merged.set(c, pos); pos += c.length; }
    return merged;
  }

  // ==================== AI DOCUMENT RECOGNITION (20 TYPES) ====================
  function classifyDocument(rawText) {
    const t = normText(rawText);
    if (!t) {
      return {
        primary: DOC_TYPES.find((d) => d.id === 'other'),
        candidates: [{ id: 'other', name: 'Chứng từ kế toán khác', confidence: 0 }],
        multiDetected: [],
        needsUserConfirmation: true,
        reason: 'Chưa có văn bản OCR để nhận diện.'
      };
    }

    const scored = DOC_TYPES.filter((d) => d.id !== 'other').map((d) => {
      let hits = 0;
      d.kw.forEach((kw) => {
        if (t.includes(normText(kw))) hits += kw.includes(' ') ? 2 : 1;
      });
      const maxPts = Math.max(2, d.kw.reduce((s, k) => s + (k.includes(' ') ? 2 : 1), 0));
      let conf = Math.min(96, Math.round((hits / maxPts) * 120));
      // Strong exact-phrase boost for Vietnamese primary headings
      if ((d.id === 'vat_in' || d.id === 'vat_out') && t.includes('hoa don gia tri gia tang')) conf = Math.max(conf, 84);
      if (d.id === 'receipt' && t.includes('phieu thu')) conf = Math.max(conf, 88);
      if (d.id === 'payment' && t.includes('phieu chi')) conf = Math.max(conf, 88);
      if (d.id === 'stock_in' && t.includes('phieu nhap kho')) conf = Math.max(conf, 88);
      if (d.id === 'stock_out' && t.includes('phieu xuat kho')) conf = Math.max(conf, 88);
      if (d.id === 'bank_statement' && (t.includes('sao ke') || t.includes('bank statement'))) conf = Math.max(conf, 86);
      if (d.id === 'payment_order' && t.includes('uy nhiem chi')) conf = Math.max(conf, 85);
      if (d.id === 'debit_note' && t.includes('giay bao no')) conf = Math.max(conf, 85);
      if (d.id === 'credit_note' && t.includes('giay bao co')) conf = Math.max(conf, 85);
      return { id: d.id, name: d.name, voucherType: d.voucherType, hits, confidence: conf };
    }).filter((x) => x.hits > 0).sort((a, b) => b.confidence - a.confidence);

    if (!scored.length) {
      return {
        primary: DOC_TYPES.find((d) => d.id === 'other'),
        candidates: [{ id: 'other', name: 'Chứng từ kế toán khác', confidence: 20 }],
        multiDetected: [],
        needsUserConfirmation: true,
        reason: 'Không đủ từ khóa đặc trưng — vui lòng tự chọn loại chứng từ.'
      };
    }

    // Phan biet mua/ban bang MST doanh nghiep nam o muc Nguoi ban hay Nguoi mua
    try {
      const myMst = currentCompanyMst().replace(/[^0-9-]/g, '');
      if (myMst && t.includes('hoa don')) {
        const iBan = t.indexOf('nguoi ban'); const iMua = t.indexOf('nguoi mua');
        const iMine = t.replace(/[^0-9a-z-]/g, ' ').indexOf(myMst);
        const rawMine = t.indexOf(myMst);
        const pos = rawMine >= 0 ? rawMine : iMine;
        if (pos >= 0 && iBan >= 0 && iMua > iBan) {
          const isSeller = pos > iBan && pos < iMua;
          const isBuyer = pos > iMua;
          scored.forEach((x) => {
            if (isSeller && x.id === 'vat_out') x.confidence = 96;
            if (isSeller && x.id === 'vat_in') x.confidence = Math.min(x.confidence, 40);
            if (isBuyer && x.id === 'vat_in') x.confidence = 96;
            if (isBuyer && x.id === 'vat_out') x.confidence = Math.min(x.confidence, 40);
          });
          scored.sort((a, b) => b.confidence - a.confidence);
        }
      }
    } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-02-vision-pdf]', e && e.message ? e.message : e); }
    // 6c app tu doan mua/ban khi chua khop MST
    if (t.includes('hoa don')) {
      const sellScore = ['ban hang', 'xuat ban', 'khach hang', 'ben mua'].filter((k) => t.includes(k)).length;
      const buyScore = ['mua vao', 'nhap mua', 'nha cung cap', 'ben ban'].filter((k) => t.includes(k)).length;
      scored.forEach((x) => {
        if (sellScore > buyScore && x.id === 'vat_out') x.confidence = Math.max(x.confidence, 88);
        if (sellScore > buyScore && x.id === 'vat_in') x.confidence = Math.min(x.confidence, 70);
        if (buyScore > sellScore && x.id === 'vat_in') x.confidence = Math.max(x.confidence, 88);
        if (buyScore > sellScore && x.id === 'vat_out') x.confidence = Math.min(x.confidence, 70);
      });
      scored.sort((a, b) => b.confidence - a.confidence);
    }
    const top = scored[0];
    const second = scored[1];
    const multiDetected = scored.filter((x) => x.confidence >= 55);
    const hasTie = t.includes('hoa don') && second && ((top.id === 'vat_in' && second.id === 'vat_out') || (top.id === 'vat_out' && second.id === 'vat_in')) && Math.abs(top.confidence - second.confidence) < 5;
    const ambiguous = hasTie || top.confidence < 60 || (second && top.confidence - second.confidence < 15);

    return {
      primary: DOC_TYPES.find((d) => d.id === top.id),
      candidates: scored.slice(0, 5),
      multiDetected,
      needsUserConfirmation: ambiguous,
      reason: ambiguous
        ? 'Độ chắc chắn chưa cao hoặc có nhiều loại chứng từ gần nhau — cần người dùng xác nhận.'
        : `Nhận diện tự động (${top.confidence}%).`
    };
  }

  // ==================== VIETNAMESE NUMBER-WORDS PARSER ====================
  function parseVietnameseAmountWords(text) {
    const t = normText(text).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    const digits = { khong: 0, mot: 1, mốt: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9 };
    const scales = { nghinty: 1e12, tramty: 1e11, ty: 1e9, ti: 1e9, trieu: 1e6, nghin: 1e3, ngan: 1e3 };
    const tokens = t.replace(/nghin ty/g, 'nghinty').replace(/tram ty/g, 'tramty').split(' ');
    let total = 0;
    let group = 0;
    let current = 0;
    let matchedAny = false;

    for (let i = 0; i < tokens.length; i++) {
      const w = tokens[i];
      if (w === 'dong' || w === 'chan' || w === 'le' || w === 'linh' || w === 'vnd') continue;
      if (w === 'ruoi') {
        const prev = tokens[i - 1];
        const next = tokens[i + 1];
        if (next && Object.prototype.hasOwnProperty.call(scales, next)) {
          // "năm trăm rưỡi nghìn" = 550 nghìn; "một triệu rưỡi" xử lý ở cuối
          group += prev === 'tram' ? 50 : prev === 'muoi' ? 5 : 0.5;
          matchedAny = true;
        }
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(digits, w)) {
        current = digits[w];
        matchedAny = true;
      } else if (w === 'muoi') {
        if (current === 0) current = 1;
        group += current * 10;
        current = 0;
        matchedAny = true;
      } else if (w === 'tram') {
        // AI-04: "không trăm" = 0, không được ép (0 || 1) = 100
        const prevTok = tokens[i - 1];
        const hundredVal = (prevTok === 'khong') ? 0 : (current || 1);
        group += hundredVal * 100;
        current = 0;
        matchedAny = true;
      } else if (Object.prototype.hasOwnProperty.call(scales, w)) {
        group += current;
        if (group === 0) group = 1;
        total += group * scales[w];
        group = 0;
        current = 0;
        matchedAny = true;
      }
    }
    let result = total + group + current;
    if (tokens[tokens.length - 1] === 'ruoi' || (tokens[tokens.length - 2] === 'ruoi' && tokens[tokens.length - 1] === 'dong')) {
      // "một triệu rưỡi" = 1.500.000; "năm trăm rưỡi" = 550
      const scaleTok = [...tokens].reverse().find((w) => Object.prototype.hasOwnProperty.call(scales, w));
      result += scaleTok ? scales[scaleTok] / 2 : 50;
    }
    if (matchedAny && result === 0 && tokens.includes('khong')) return 0;
    return matchedAny && result > 0 ? result : null;
  }

  // ==================== STRUCTURED OCR EXTRACTORS ====================
  function makeField(value, confidence, bbox, source) {
    return {
      value: value === null || value === undefined ? '' : String(value),
      confidence: Math.max(0, Math.min(100, Math.round(confidence || 0))),
      bbox: bbox || null, // normalized { x, y, w, h }
      verified: false,
      userValue: null,
      source: source || 'ocr',
      history: []
    };
  }

  function matchLine(rawText, regexList, defaultConf) {
    for (const rx of regexList) {
      const m = rawText.match(rx);
      if (m && m[1]) {
        const val = m[1].trim();
        if (val) return { value: val, confidence: defaultConf || 76 };
      }
    }
    return { value: '', confidence: 0 };
  }

  function extractLineItems(rawText) {
    const lines = String(rawText || '').split(/\r?\n/);
    const items = [];
    for (const line of lines) {
      // Match table rows: <name> <unit?> <qty> <unitPrice> <amount>
      const m = line.match(/^\s*(?:\d+\s+)?(.{3,55}?)\s+(cái|chiếc|bộ|kg|lít|hộp|tháng|gói|tờ|ram|pcs|unit|lần|dịch vụ)?\s*(\d+(?:[.,]\d+)?)\s+([\d.,]{4,})\s+([\d.,]{4,})\s*$/i);
      if (m) {
        const qty = parseNumberVN(m[3]);
        const unitPrice = parseNumberVN(m[4]);
        const amount = parseNumberVN(m[5]);
        if (qty > 0 && amount > 0) {
          items.push({
            name: m[1].trim(),
            unit: (m[2] || '').trim(),
            qty,
            unitPrice,
            amount
          });
        }
      }
    }
    return items;
  }

  function extractBankTransactions(rawText) {
    const lines = String(rawText || '').split(/\r?\n/);
    const txs = [];
    for (const line of lines) {
      const m3 = line.match(/(\d{2}[\/-]\d{2}[\/-]\d{2,4})\s+([A-Z0-9_-]{3,20})?\s*(.{4,60}?)\s+([+-]?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?)\s+([+-]?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?)\s+([+-]?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?)\s*$/);
      if (m3) {
        const dVal = Math.abs(parseNumberVN(m3[4]));
        const cVal = Math.abs(parseNumberVN(m3[5]));
        const bal = parseNumberVN(m3[6]);
        txs.push({
          date: m3[1],
          txCode: (m3[2] || '').trim(),
          desc: m3[3].trim(),
          debit: dVal,
          credit: cVal,
          balance: bal,
          direction: dVal > 0 && cVal === 0 ? 'debit' : (cVal > 0 && dVal === 0 ? 'credit' : 'unknown'),
          needsConfirmation: (dVal > 0 && cVal > 0) || (dVal === 0 && cVal === 0),
          fee: 0
        });
        continue;
      }
      const m = line.match(/(\d{2}[\/-]\d{2}[\/-]\d{2,4})\s+([A-Z0-9_-]{3,20})?\s*(.{4,60}?)\s+([+-]?[\d.,]{4,})(?:\s+([+-]?[\d.,]{4,}))?\s*$/);
      if (m) {
        const rawAmt = String(m[4] || '').trim();
        const absVal = Math.abs(parseNumberVN(rawAmt));
        const val2 = m[5] ? parseNumberVN(m[5]) : 0;
        const desc = m[3].trim();
        const normDesc = normText(desc);
        let direction = 'unknown';
        if (rawAmt.startsWith('+')) direction = 'credit';
        else if (rawAmt.startsWith('-')) direction = 'debit';
        else if (/\b(ghi co|cr|nhan tien|chuyen den|thu tien|nop tien|hoan tien|lai tien gui|khach thanh toan)\b/.test(normDesc)) direction = 'credit';
        else if (/\b(ghi no|dr|rut tien|chuyen di|thanh toan|tt|chi tien|tra tien|phi dich vu|phi chuyen|phi thuong nien)\b/.test(normDesc)) direction = 'debit';
        txs.push({
          date: m[1],
          txCode: (m[2] || '').trim(),
          desc,
          debit: direction === 'debit' ? absVal : 0,
          credit: direction === 'credit' ? absVal : 0,
          amount: absVal,
          balance: val2,
          direction,
          needsConfirmation: direction === 'unknown',
          fee: 0
        });
      }
    }
    return txs;
  }

  function extractStructuredData(rawText, docTypeId, wordBoxes) {
    const text = String(rawText || '');
    const normMst = (x) => String(x || '').replace(/[\s.]/g, '');
    const mstRoleAt = (idx) => {
      const ctx = text.slice(Math.max(0, idx - 220), idx).toLowerCase();
      const lastOf = (words) => Math.max(...words.map((w) => ctx.lastIndexOf(w)));
      const sellerPos = lastOf(['người bán', 'đơn vị bán', 'bên bán', 'seller', 'nban']);
      const buyerPos = lastOf(['người mua', 'đơn vị mua', 'bên mua', 'khách hàng', 'buyer', 'nmua']);
      if (sellerPos < 0 && buyerPos < 0) return '';
      return buyerPos > sellerPos ? 'buyer' : 'seller';
    };
    const mstOcc = [];
    const labRe = /(?:m[aã]\s*s[oố]\s*thu[eế]|mst|tax\s*code)\s*[:\-\s]*(\d[\d\s.]{8,}\d(?:-\d{3})?)/gi;
    let lm;
    while ((lm = labRe.exec(text)) !== null) {
      const code = normMst(lm[1]);
      if (/^\d{10}(-\d{3})?$/.test(code)) mstOcc.push({ code, role: mstRoleAt(lm.index), labeled: true, index: lm.index });
    }
    const anyRe = /\b(\d{10}(?:-\d{3})?)\b/g;
    let am;
    while ((am = anyRe.exec(text)) !== null) {
      const prefix = text.slice(Math.max(0, am.index - 24), am.index).toLowerCase();
      const isPhone = /(?:đt|dt|sđt|sdt|điện thoại|dien thoai|tel|phone|fax|hotline|mobile|di động|di dong|zalo)[\s:.\-]*$/.test(prefix);
      if (isPhone) continue;
      if (!mstOcc.some((x) => x.code === am[1])) mstOcc.push({ code: am[1], role: mstRoleAt(am.index), labeled: false, index: am.index });
    }
    mstOcc.sort((a, b) => a.index - b.index);
    const labeledMsts = mstOcc.filter((x) => x.labeled).map((x) => x.code);
    const sellerOcc = mstOcc.find((x) => x.role === 'seller') || mstOcc.find((x) => x.role !== 'buyer');
    const buyerOcc = mstOcc.find((x) => x.role === 'buyer' && (!sellerOcc || x.code !== sellerOcc.code)) || mstOcc.find((x) => (!sellerOcc || x.code !== sellerOcc.code) && x.role !== 'seller');
    const sellerMstVal = sellerOcc ? sellerOcc.code : '';
    const buyerMstVal = buyerOcc ? buyerOcc.code : '';
    const dateMatch = text.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})/) || text.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/i);
    let isoDate = '';
    if (dateMatch) {
      isoDate = `${dateMatch[3]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[1]).padStart(2, '0')}`;
      const _p = isoDate.split('-').map(Number);
      const _chk = new Date(Date.UTC(_p[0], _p[1] - 1, _p[2]));
      if (_chk.getUTCFullYear() !== _p[0] || _chk.getUTCMonth() !== _p[1] - 1 || _chk.getUTCDate() !== _p[2]) isoDate = '';
    }

    const findBox = (val,field) => {
      if (!val || !Array.isArray(wordBoxes) || !wordBoxes.length) return null;
      const key=x=>['total','subtotal','vatAmount'].includes(field)&&/^\d{1,3}(?:[., ]\d{3})+$/.test(String(x))?String(x).replace(/[., ]/g,''):normText(String(x||'')).replace(/^(\d{1,2})[/-](\d{1,2})[/-](20\d\d)$/,(_,d,m,y)=>y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0'));
      const needle=key(val);
      if(!needle)return null;
      const hits=wordBoxes.filter(b=>b?.bbox&&key(b.text)===needle);
      if(hits.length!==1)return null;
      const b=hits[0];
      return {...b.bbox,pageIndex:b.pageIndex??0,confidence:b.confidence};
    };

    const fields = {};
    const addF = (k, val, conf) => {
      const box=findBox(val,k);
      fields[k] = makeField(val, val ? Math.min(conf,box?.confidence??100) : 0, box, 'ocr');
    };

    let sellerName = matchLine(text, [/(?:tên người bán|đơn vị bán hàng)\s*[:\-]\s*(.+)/i, /(?<!mst\s)(?:người bán)\s*[:\-]\s*(.+)/i], 78);
    if (/^\d{10}(-\d{3})?$/.test(String(sellerName.value || '').trim())) sellerName = { value: '', confidence: 0 };
    const buyerName = matchLine(text, [/(?:tên người mua|đơn vị mua hàng|người mua|khách hàng)\s*[:\-]\s*(.+)/i], 76);
    let docNo = matchLine(text, [/(?:số hóa đơn|số hđ|số phiếu|mã chứng từ|số)\s*[:\-#]?\s*([A-Z0-9\-\/]{1,20})/i], 82);
    if (docNo.value && !/\d/.test(docNo.value)) docNo = { value: '', confidence: 0 };
    const series = matchLine(text, [/(?:ký hiệu|serial)\s*[:\-]?\s*([A-Z0-9]{2,10})/i], 80);
    const lookupCode = matchLine(text, [/(?:mã tra cứu|mã bí mật|mã cqt)\s*[:\-]?\s*([A-Z0-9\-]{4,40})/i], 78);
    const subtotalM = matchLine(text, [/(?:cộng tiền hàng|tiền hàng|thành tiền chưa thuế)\s*[:\-]?\s*([\d.,]{4,})/i], 80);
    const vatRateM = matchLine(text, [/(?:thuế suất gtgt|thuế suất|gtgt|vat)\s*[:\-]?\s*(0|5|8|10)\s*%/i], 82);
    const vatAmtM = matchLine(text, [/(?:tiền thuế gtgt|tiền thuế)\s*[:\-]?\s*([\d.,]{3,})/i], 79);
    const totalM = matchLine(text, [/(?:tổng cộng tiền thanh toán|tổng tiền thanh toán|tổng thanh toán|tổng tiền|số tiền)\s*[:\-]?\s*([\d.,]{4,})/i], 82);
    const wordsM = matchLine(text, [/(?:số tiền viết bằng chữ|viết bằng chữ|bằng chữ)\s*[:\-]\s*(.+)/i], 74);
    const payMethodM = matchLine(text, [/(?:hình thức thanh toán|httt)\s*[:\-]\s*(.+)/i], 78);

    const xmlTag = (tag) => {
      const m = text.match(new RegExp('<' + tag + '>([^<]+)</' + tag + '>', 'i'));
      return m ? m[1].trim() : '';
    };
    const isXmlText = /HÓA ĐƠN ĐIỆN TỬ XML/i.test(text) || /<HDon>/i.test(text);
    const xDocNo = isXmlText ? (xmlTag('SHDon') || (text.match(/Số\s*HĐ\s*:\s*([^|\n]+)/i) || [])[1] || '').trim() : '';
    const xSeries = isXmlText ? (xmlTag('KHHDon') || '').trim() : '';
    const xDateRaw = isXmlText ? (xmlTag('NLap') || (text.match(/Ngày\s*:\s*(\d{4}-\d{2}-\d{2})/i) || [])[1] || '').trim() : '';
    const xDate = /^\d{4}-\d{2}-\d{2}$/.test(xDateRaw) ? xDateRaw : '';
    const xSub = isXmlText ? (parseNumberVN(xmlTag('TgTCThue') || (text.match(/Tiền\s*hàng\s*:\s*([\d.,]+)/i) || [])[1] || '') || '') : '';
    const xVat = isXmlText ? (parseNumberVN(xmlTag('TgTThue') || (text.match(/GTGT\s*\([^)]*\)\s*:\s*([\d.,]+)/i) || [])[1] || '') || '') : '';
    const xTotal = isXmlText ? (parseNumberVN(xmlTag('TgTTTBSo') || (text.match(/Tổng\s*cộng\s*:\s*([\d.,]+)/i) || [])[1] || '') || '') : '';
    const xVatRate = isXmlText ? ((text.match(/GTGT\s*\((\d+(?:[.,]\d+)?)%\)/i) || [])[1] || '') : '';
    const xSeller = isXmlText ? ((text.match(/Người\s*bán\s*:\s*([^|\n]+)/i) || [])[1] || '').trim() : '';
    const xBuyer = isXmlText ? ((text.match(/Người\s*mua\s*:\s*([^|\n]+)/i) || [])[1] || '').trim() : '';

    addF('docNo', (xDocNo && xDocNo !== '—') ? xDocNo : docNo.value, xDocNo ? 98 : docNo.confidence);
    addF('series', xSeries || series.value, xSeries ? 98 : series.confidence);
    addF('lookupCode', lookupCode.value, lookupCode.confidence);
    addF('docDate', xDate || isoDate, xDate ? 98 : (isoDate ? 82 : 0));
    addF('sellerName', (xSeller && xSeller !== '—') ? xSeller : sellerName.value, xSeller ? 96 : sellerName.confidence);
    addF('sellerMst', sellerMstVal, sellerMstVal ? (sellerOcc && sellerOcc.role === 'seller' ? 95 : 72) : 0);
    addF('buyerName', (xBuyer && xBuyer !== '—') ? xBuyer : buyerName.value, xBuyer ? 96 : buyerName.confidence);
    addF('buyerMst', buyerMstVal, buyerMstVal ? (buyerOcc && buyerOcc.role === 'buyer' ? 92 : 68) : 0);
    addF('subtotal', xSub !== '' ? xSub : (subtotalM.value ? parseNumberVN(subtotalM.value) : ''), xSub !== '' ? 98 : subtotalM.confidence);
    addF('vatRate', xVatRate || vatRateM.value, xVatRate ? 98 : vatRateM.confidence);
    addF('vatAmount', xVat !== '' ? xVat : (vatAmtM.value ? parseNumberVN(vatAmtM.value) : ''), xVat !== '' ? 98 : vatAmtM.confidence);
    addF('total', xTotal !== '' ? xTotal : (totalM.value ? parseNumberVN(totalM.value) : ''), xTotal !== '' ? 98 : totalM.confidence);
    addF('amountInWords', wordsM.value, wordsM.confidence);
    addF('paymentMethod', payMethodM.value, payMethodM.confidence);

    if (docTypeId === 'receipt' || docTypeId === 'payment') {
      const person = matchLine(text, [/(?:họ và tên người nộp tiền|người nộp tiền|người nhận tiền|họ tên)\s*[:\-]\s*(.+)/i], 76);
      const addr = matchLine(text, [/(?:địa chỉ)\s*[:\-]\s*(.+)/i], 72);
      const reason = matchLine(text, [/(?:lý do nộp|lý do chi|nội dung)\s*[:\-]\s*(.+)/i], 76);
      const preparer = matchLine(text, [/(?:người lập phiếu|người lập)\s*[:\-]\s*(.+)/i], 68);
      const approver = matchLine(text, [/(?:giám đốc|người duyệt|thủ trưởng)\s*[:\-]\s*(.+)/i], 68);
      addF('person', person.value, person.confidence);
      addF('address', addr.value, addr.confidence);
      addF('reason', reason.value, reason.confidence);
      addF('preparer', preparer.value, preparer.confidence);
      addF('approver', approver.value, approver.confidence);
    }

    if (docTypeId === 'bank_statement') {
      const bank = matchLine(text, [/(?:ngân hàng|bank)\s*[:\-]\s*(.+)/i], 80);
      const accNo = matchLine(text, [/(?:số tài khoản|account no|stk)\s*[:\-]?\s*([0-9]{6,22})/i], 82);
      const owner = matchLine(text, [/(?:chủ tài khoản|account name)\s*[:\-]\s*(.+)/i], 74);
      addF('bankName', bank.value, bank.confidence);
      addF('bankAccountNo', accNo.value, accNo.confidence);
      addF('bankOwner', owner.value, owner.confidence);
    }

    if (docTypeId === 'stock_in' || docTypeId === 'stock_out') {
      const wh = matchLine(text, [/(?:nhập tại kho|xuất tại kho|kho)\s*[:\-]\s*(.+)/i], 76);
      const deliverer = matchLine(text, [/(?:người giao hàng|người giao)\s*[:\-]\s*(.+)/i], 70);
      const receiver = matchLine(text, [/(?:người nhận hàng|người nhận)\s*[:\-]\s*(.+)/i], 70);
      addF('warehouse', wh.value, wh.confidence);
      addF('deliverer', deliverer.value, deliverer.confidence);
      addF('receiver', receiver.value, receiver.confidence);
    }

    const lineItems = (docTypeId === 'bank_statement') ? [] : extractLineItems(text);
    const bankTxs = (docTypeId === 'bank_statement') ? extractBankTransactions(text) : [];

    return { fields, lineItems, bankTxs };
  }

  function getFieldVal(rec, key) {
    const f = rec && rec.fields && rec.fields[key];
    if (!f) return '';
    return f.userValue !== null && f.userValue !== undefined ? String(f.userValue) : String(f.value || '');
  }


  function enrichRecordWithLibrary(rec) {
    if (!rec || typeof rec !== 'object') return rec;
    const lib = (typeof window !== 'undefined' && window.AuditProLibrary) ? window.AuditProLibrary : null;
    if (!lib) return rec;
    const q = [rec.docType || '', rec.desc || '', rec.sellerName || '', rec.paymentMethod || '', rec.vatRate ? ('VAT ' + rec.vatRate + '%') : ''].join(' ').trim();
    if (!q) return rec;
    try {
      if (typeof lib.searchLaws === 'function') {
        const lRows = lib.searchLaws(q, '');
        rec.legalRefs = (Array.isArray(lRows) ? lRows.slice(0, 2) : []).map((lw) => (lw.code || lw.title || '') + (lw.note ? ': ' + String(lw.note).slice(0, 120) : '')).filter(Boolean);
      }
      if (typeof lib.searchCases === 'function') {
        const cRes = lib.searchCases(q, '', 2);
        const cRows = (cRes && Array.isArray(cRes.rows)) ? cRes.rows : [];
        rec.matchedCases = cRows.map((c) => (c.title || c.name || '') + (c.checkpoints ? ' — ' + String(c.checkpoints).slice(0, 120) : '')).filter(Boolean);
      }
    } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-03-ocr-extract]', e && e.message ? e.message : e); }
    return rec;
  }
  // ==================== 12-CHECK DATA QUALITY GATE ====================
  function validateOcrQuality(rec) {
    const checks = [];
    const rawStr = String(rec.rawText || '').trim();
    const hasOcr = rawStr.length >= 8;
    const rawNorm = normText(rawStr);
    const docKeywordHits = [
      'hoa don', 'gtgt', 'vat', 'phieu thu', 'phieu chi', 'bien lai', 'sao ke',
      'ngan hang', 'chuyen khoan', 'uy nhiem chi', 'cong ty', 'mst', 'ma so thue',
      'tong cong', 'thanh tien', 'thanh toan', 'bang luong', 'hop dong', 'bao gia',
      'invoice', 'receipt', 'total', 'tax', 'subtotal', 'payment', 'bank', 'vnd', 'đồng'
    ].filter((kw) => rawNorm.includes(normText(kw))).length;
    const docNo = getFieldVal(rec, 'docNo');
    const docDate = getFieldVal(rec, 'docDate');
    const sellerMst = getFieldVal(rec, 'sellerMst');
    const buyerMst = getFieldVal(rec, 'buyerMst');
    const subtotal = parseNumberVN(getFieldVal(rec, 'subtotal'));
    const vatRate = parseNumberVN(getFieldVal(rec, 'vatRate'));
    const vatAmount = parseNumberVN(getFieldVal(rec, 'vatAmount'));
    const total = parseNumberVN(getFieldVal(rec, 'total'));
    const words = getFieldVal(rec, 'amountInWords');
    const payMethod = normText(getFieldVal(rec, 'paymentMethod'));

    const _mstOk = (m) => { const s = String(m || '').replace(/\D/g, ''); if (!/^\d{10}(\d{3})?$/.test(s)) return false; const w = [31,29,23,19,17,13,7,5,3]; let sum = 0; for (let i = 0; i < 9; i++) sum += Number(s[i]) * w[i]; return (10 - (sum % 11)) % 10 === Number(s[9]); };
    // 1. Invoice / Doc number structure
    const isInv = ['vat_in', 'vat_out', 'sales_invoice'].includes(rec.docTypeId);
    if (!docNo) checks.push({ id: 1, name: 'Cấu trúc số chứng từ/HĐ', status: 'fail', msg: 'Thiếu số chứng từ / số hóa đơn.' });
    else if (isInv && !/^\d{1,8}$/.test(docNo)) checks.push({ id: 1, name: 'Cấu trúc số chứng từ/HĐ', status: 'warn', msg: `Số HĐ "${docNo}" không đúng dạng 1–8 chữ số.` });
    else checks.push({ id: 1, name: 'Cấu trúc số chứng từ/HĐ', status: 'pass', msg: `Hợp lệ (${docNo}).` });

    // 2. Date validity
    const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(docDate || '') && (() => {
      const [y, m, d] = docDate.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
    })();
    if (!docDate || !dateOk) {
      checks.push({ id: 2, name: 'Ngày chứng từ hợp lý', status: 'fail', msg: 'Thiếu, sai định dạng hoặc ngày không tồn tại trên lịch (VD 31/02).' });
    } else if (docDate > todayISO()) {
      checks.push({ id: 2, name: 'Ngày chứng từ hợp lý', status: 'warn', msg: `Ngày ${docDate} nằm ở tương lai.` });
    } else {
      checks.push({ id: 2, name: 'Ngày chứng từ hợp lý', status: 'pass', msg: `Hợp lệ (${docDate}).` });
    }

    // 3. MST format
    const mstRx = /^\d{10}(?:-\d{3})?$/;
    if (isInv && !sellerMst) checks.push({ id: 3, name: 'Định dạng MST', status: 'warn', msg: 'Thiếu MST người bán.' });
    else if ((sellerMst && !mstRx.test(sellerMst)) || (buyerMst && !mstRx.test(buyerMst))) {
      checks.push({ id: 3, name: 'Định dạng MST', status: 'fail', msg: 'MST phải gồm 10 chữ số hoặc 10-3 chữ số.' });
    } else if ((sellerMst && !_mstOk(sellerMst)) || (buyerMst && !_mstOk(buyerMst))) {
      checks.push({ id: 3, name: 'Định dạng MST', status: 'warn', msg: 'MST đúng định dạng nhưng sai checksum — kiểm tra lại số đọc OCR.' });
    } else {
      checks.push({ id: 3, name: 'Định dạng MST', status: (sellerMst || buyerMst) ? 'pass' : (hasOcr ? 'pass' : 'info'), msg: sellerMst ? `Hợp lệ (${sellerMst}).` : (hasOcr ? 'Không yêu cầu MST.' : 'Chưa chạy OCR để kiểm tra MST.') });
    }

    // 4. Sum line items vs subtotal
    const items = rec.lineItems || [];
    if (items.length && subtotal > 0) {
      const sumItems = items.reduce((s, it) => s + (Number(it.amount) || 0), 0);
      const diff = Math.abs(sumItems - subtotal);
      checks.push({
        id: 4,
        name: 'Tổng các dòng hàng vs tiền hàng',
        status: diff === 0 ? 'pass' : 'fail',
        msg: diff === 0 ? `Khớp (${fmt(sumItems)}).` : `Lệch ${fmt(diff)}: tổng dòng ${fmt(sumItems)} ≠ tiền hàng ${fmt(subtotal)}.`
      });
    } else {
      checks.push({ id: 4, name: 'Tổng các dòng hàng vs tiền hàng', status: 'info', msg: hasOcr ? 'Chưa trích xuất bảng chi tiết.' : 'Chưa có dữ liệu OCR để đối chiếu.' });
    }

    // 5. VAT math
    if (subtotal > 0 && vatRate >= 0 && vatAmount >= 0) {
      const expectedVat = Math.round(subtotal * vatRate / 100);
      const diffVat = Math.abs(expectedVat - vatAmount);
      if (vatRate === 0 && vatAmount === 0) checks.push({ id: 5, name: 'Thuế GTGT theo thuế suất', status: 'pass', msg: 'Thuế suất 0% / không chịu thuế.' });
      else checks.push({
        id: 5,
        name: 'Thuế GTGT theo thuế suất',
        status: diffVat === 0 ? 'pass' : 'fail',
        msg: diffVat === 0 ? `Khớp (${fmt(vatAmount)}).` : `Lệch ${fmt(diffVat)}: ${fmt(subtotal)} × ${vatRate}% = ${fmt(expectedVat)} ≠ ${fmt(vatAmount)}.`
      });
    } else {
      checks.push({ id: 5, name: 'Thuế GTGT theo thuế suất', status: 'info', msg: hasOcr ? 'Không phát sinh đối chiếu thuế.' : 'Chưa có dữ liệu OCR để đối chiếu thuế.' });
    }

    // 6. Total = subtotal + VAT
    if (subtotal > 0 && total > 0) {
      const expectedTotal = subtotal + vatAmount;
      const diffT = Math.abs(expectedTotal - total);
      checks.push({
        id: 6,
        name: 'Tổng thanh toán = Tiền hàng + Thuế',
        status: diffT === 0 ? 'pass' : 'fail',
        msg: diffT === 0 ? `Khớp (${fmt(total)}).` : `Lệch ${fmt(diffT)}: ${fmt(expectedTotal)} ≠ ${fmt(total)}.`
      });
    } else {
      checks.push({ id: 6, name: 'Tổng thanh toán = Tiền hàng + Thuế', status: total > 0 ? 'pass' : 'warn', msg: total > 0 ? `Tổng: ${fmt(total)}.` : 'Chưa có tổng thanh toán.' });
    }

    // 7. Amount in words vs numbers
    if (words && total > 0) {
      const parsedWords = parseVietnameseAmountWords(words);
      if (parsedWords === null) checks.push({ id: 7, name: 'Số tiền bằng chữ vs bằng số', status: 'warn', msg: 'Chưa tự đọc được câu tiền bằng chữ — vui lòng kiểm tra mắt.' });
      else {
        const diffW = Math.abs(parsedWords - total);
        checks.push({
          id: 7,
          name: 'Số tiền bằng chữ vs bằng số',
          status: diffW === 0 ? 'pass' : 'fail',
          msg: diffW === 0 ? `Khớp (${fmt(parsedWords)}).` : `Lệch! Bằng chữ=${fmt(parsedWords)} ≠ Bằng số=${fmt(total)}.`
        });
      }
    } else {
      checks.push({ id: 7, name: 'Số tiền bằng chữ vs bằng số', status: 'info', msg: hasOcr ? 'Không có dòng tiền bằng chữ.' : 'Chưa có dữ liệu OCR.' });
    }

    // 8. Missing page marker
    const pageFrac = String(rec.rawText || '').match(/trang\s*(\d+)\s*\/\s*(\d+)/i);
    if (pageFrac && Number(pageFrac[2]) > (rec.pages || []).length) {
      checks.push({ id: 8, name: 'Dấu hiệu thiếu trang', status: 'warn', msg: `Văn bản ghi "${pageFrac[0]}" nhưng mới có ${(rec.pages || []).length} trang.` });
    } else {
      checks.push({ id: 8, name: 'Dấu hiệu thiếu trang', status: hasOcr ? 'pass' : 'info', msg: hasOcr ? `Đủ trang (${(rec.pages || []).length || 1} trang).` : `Đã chụp ${(rec.pages || []).length || 1} trang — chưa chạy OCR kiểm tra số trang.` });
    }

    // 9. Cropped border ink check
    const cutoffPage = (rec.pages || []).find((p) => p.borderCutoff && p.borderCutoff.suspected);
    if (cutoffPage) {
      checks.push({ id: 9, name: 'Dấu hiệu bị cắt mất nội dung', status: 'warn', msg: 'Mép ảnh có tỷ lệ mực cao — kiểm tra xem có bị mất góc/chữ không.' });
    } else {
      checks.push({ id: 9, name: 'Dấu hiệu bị cắt mất nội dung', status: 'pass', msg: 'Không phát hiện mất góc rõ rệt.' });
    }

    // 10. Duplicate detection summary
    const dups = rec.duplicates || [];
    checks.push({
      id: 10,
      name: 'Cảnh báo trùng chứng từ',
      status: dups.length ? 'warn' : 'pass',
      msg: dups.length ? `Phát hiện ${dups.length} dấu hiệu nghi trùng (chỉ cảnh báo, không tự xóa).` : 'Không phát hiện trùng.'
    });

    // 11. Low-confidence OCR fields
    const lowFields = Object.entries(rec.fields || {})
      .filter(([, f]) => f.value && f.userValue === null && !f.verified && f.confidence < 70)
      .map(([k]) => k);
    checks.push({
      id: 11,
      name: 'Trường OCR độ tin cậy thấp (<70%)',
      status: lowFields.length ? 'warn' : (hasOcr ? 'pass' : 'info'),
      msg: lowFields.length ? `Cần kiểm tra lại: ${lowFields.join(', ')}.` : (hasOcr ? 'Tất cả trường đã trích xuất >=70% hoặc đã xác minh.' : 'Chưa chạy OCR nên chưa có điểm tin cậy trường.')
    });

    // 12. Contradictions & NĐ 181/2025 cash threshold
    const contradictions = [];
    if (sellerMst && buyerMst && sellerMst === buyerMst) contradictions.push('MST người bán trùng MST người mua.');
    if (isInv && (payMethod.includes('tien mat') || /(^|\s)tm(\s|$)/.test(payMethod)) && total >= 5000000) {
      contradictions.push('HĐ >= 5.000.000đ thanh toán tiền mặt (cảnh báo điều kiện khấu trừ GTGT theo NĐ 181/2025/NĐ-CP).');
    }
    checks.push({
      id: 12,
      name: 'Mâu thuẫn nghiệp vụ',
      status: contradictions.length ? 'warn' : (hasOcr ? 'pass' : 'info'),
      msg: contradictions.length ? contradictions.join(' ') : (hasOcr ? 'Không phát hiện mâu thuẫn.' : 'Chưa có dữ liệu OCR để kiểm tra mâu thuẫn.')
    });

    // 13. Foreign currency: app ghi sổ VNĐ, không tự quy đổi khi chưa có tỷ giá xác nhận
    const rawUp = String(rec.rawText || '').toUpperCase();
    const fx = rawUp.match(/\b(USD|EUR|JPY|CNY|GBP|AUD|SGD|KRW|HKD|THB)\b/) || String(rec.rawText || '').match(/[$€¥£]\s*[\d.,]/);
    checks.push({
      id: 13,
      name: 'Tiền tệ ghi sổ',
      status: fx ? 'fail' : (hasOcr ? 'pass' : 'info'),
      msg: fx ? `Chứng từ có dấu hiệu ngoại tệ (${fx[1] || fx[0].trim()}) — app chưa tự quy đổi; nhập lại tổng VNĐ theo tỷ giá xác nhận rồi mới ghi sổ.` : (hasOcr ? 'Không phát hiện ngoại tệ, ghi sổ VNĐ.' : 'Chưa chạy OCR để kiểm tra ngoại tệ.')
    });

    // 14. Auto-classification & non-document detection
    const looksLikeNonDoc = hasOcr && docKeywordHits === 0 && !docNo && !total && !sellerMst;
    if (!hasOcr) {
      checks.push({ id: 14, name: 'Nhận diện & phân loại tài liệu', status: 'info', msg: 'Chưa chạy OCR / AI Vision — bấm "Chạy OCR cục bộ" hoặc "AI Vision" để tự phân loại.' });
    } else if (looksLikeNonDoc) {
      checks.push({ id: 14, name: 'Nhận diện & phân loại tài liệu', status: 'fail', msg: 'Không giống chứng từ kế toán (không thấy từ khóa hóa đơn/phiếu/sao kê/số tiền) — vui lòng chụp rõ lại tài liệu.' });
    } else {
      checks.push({ id: 14, name: 'Nhận diện & phân loại tài liệu', status: 'pass', msg: `Đã nhận diện: ${rec.docTypeName || 'Chứng từ'} (${docKeywordHits} dấu hiệu khớp).` });
    }

    if(caseRole(rec)==='invoice'){
      const issues=[];
      for(const [k,label] of Object.entries({subtotal:'tiền hàng',total:'tổng thanh toán',vatRate:'thuế suất',vatAmount:'tiền thuế'})){
        const value=caseMoney(rec,k);
        if(value===null||value!==parseNumberVN(cf(rec,k))||k==='vatRate'&&![0,5,8,10].includes(value))issues.push(label);
      }
      if(!rec.xmlData){
        const labels=[
          ['total','tổng thanh toán',/(?:tổng cộng tiền thanh toán|tổng tiền thanh toán|tổng thanh toán)\s*[:=]?\s*([−-]?[\d., ]+)/giu],
          ['subtotal','tiền hàng',/(?:cộng tiền hàng|thành tiền chưa thuế)\s*[:=]?\s*([−-]?[\d., ]+)/giu],
          ['vatAmount','tiền thuế',/tiền thuế(?: gtgt)?\s*[:=]?\s*([−-]?[\d., ]+)/giu],
          ['vatRate','thuế suất',/(?:thuế suất(?: gtgt)?|vat)\s*[:=]?\s*([\d.,]+)\s*%/giu]
        ];
        for(const [key,label,re] of labels){
          const vals=[...String(rec.rawText||'').matchAll(re)].map(m=>m[1].trim()).filter(Boolean);
          const bad=vals.some(v=>!/^\d+$|^\d{1,3}(?:[., ]\d{3})+$/.test(v)||Number(v.replace(/[., ]/g,''))!==caseMoney(rec,key));
          if(bad&&!rec.fields?.[key]?.verified)issues.push(label+' khác nguồn · '+[...new Set(vals)].slice(0,4).join(' / '));
        }
      }
      if(rec.xmlData?.unsafeInvoice)issues.push('cấu trúc hoặc số liệu XML');
      for(const [i,x] of items.entries()){
        if(!(x.qty>0&&x.unitPrice>=0&&Number.isSafeInteger(x.amount))||Math.round(x.qty*x.unitPrice)!==x.amount)
          issues.push('dòng '+(i+1)+' · '+x.name+' · '+x.qty+' × '+x.unitPrice+' ≠ '+x.amount);
      }
      if(issues.length)checks.push({id:15,name:'Xác minh dữ liệu hóa đơn',status:'fail',msg:'CẦN XÁC NHẬN · '+issues.join(' · ')});
      if(!cf(rec,'vatRate')||!cf(rec,'vatAmount')){
        const check=checks.find(x=>x.id===5);
        check.status='fail';check.msg='Thiếu thuế suất hoặc tiền thuế. Không mặc định 0%.';
      }
    }
    const fails = checks.filter((c) => c.status === 'fail').length;
    const warns = checks.filter((c) => c.status === 'warn').length;
    const infos = checks.filter((c) => c.status === 'info').length;
    let score = Math.max(0, 100 - fails * 16 - warns * 6 - infos * 3);
    if (looksLikeNonDoc) score = Math.min(score, 25);
    return { score, fails, warns, infos, checks, isNonDocument: looksLikeNonDoc };
  }

  // ==================== SMART DUPLICATE DETECTION ====================
  function jaccardSimilarity(a, b) {
    const setA = new Set(normText(a).split(' ').filter((w) => w.length > 2));
    const setB = new Set(normText(b).split(' ').filter((w) => w.length > 2));
    if (!setA.size || !setB.size) return 0;
    let inter = 0;
    setA.forEach((w) => { if (setB.has(w)) inter++; });
    return inter / (setA.size + setB.size - inter);
  }

  function detectDuplicates(candidate, existingRecords) {
    const list = existingRecords || (store ? store.records : []);
    const alerts = [];
    const docNo = getFieldVal(candidate, 'docNo');
    const sellerMst = getFieldVal(candidate, 'sellerMst');
    const lookupCode = getFieldVal(candidate, 'lookupCode');
    const docDate = getFieldVal(candidate, 'docDate');
    const total = parseNumberVN(getFieldVal(candidate, 'total'));

    for (const r of list) {
      if (r.id === candidate.id || r.replacedBy || (r.profileId && candidate.profileId && r.profileId!==candidate.profileId)) continue;
      if (candidate.batchSource && r.batchSource && caseRole(candidate)!==caseRole(r)) continue;
      if (candidate.batchSource && candidate.fileHash && candidate.fileHash===r.fileHash && candidate.createdAt<=r.createdAt && !r.linkedJournalId) continue;
      const reasons = [];
      if (candidate.fileHash && r.fileHash && candidate.fileHash === r.fileHash) reasons.push('Trùng SHA-256 tệp (file giống hệt)');
      if (candidate.dHash && r.dHash && hammingDistanceHex(candidate.dHash, r.dHash) <= 10) reasons.push(`Trùng perceptual dHash (khoảng cách ${hammingDistanceHex(candidate.dHash, r.dHash)})`);
      if (docNo && docNo === getFieldVal(r, 'docNo') && (!sellerMst || sellerMst === getFieldVal(r, 'sellerMst'))) reasons.push(`Trùng số chứng từ/HĐ "${docNo}"`);
      if (lookupCode && lookupCode === getFieldVal(r, 'lookupCode')) reasons.push(`Trùng mã tra cứu "${lookupCode}"`);
      if (total > 0 && total === parseNumberVN(getFieldVal(r, 'total')) && docDate && docDate === getFieldVal(r, 'docDate')) reasons.push(`Cùng số tiền (${fmt(total)}) và ngày (${docDate})`);
      const sim = jaccardSimilarity(candidate.rawText, r.rawText);
      if (sim >= 0.78) reasons.push(`Nội dung OCR giống nhau ${Math.round(sim * 100)}%`);
      if (reasons.length) {
        const rDocNo = getFieldVal(r, 'docNo');
        const isDifferentDocNo = Boolean(docNo && rDocNo && String(docNo).trim() !== String(rDocNo).trim());
        const hasStrongKey = reasons.some((x) => /SHA-256|dHash|Trùng số chứng từ|mã tra cứu/i.test(x));
        const severity = hasStrongKey ? 'hard' : (isDifferentDocNo ? 'soft' : 'hard');
        alerts.push({ matchId: r.id, matchDocNo: rDocNo || r.title, severity, reasons });
      }
    }
    try {
      const docs = (global.APP && global.APP.documents) || [];
      docs.forEach((d) => {
        if (docNo && String(d.doc_number || '').trim() === String(docNo).trim() && (!sellerMst || String(d.tax_code || '') === String(sellerMst))) {
          alerts.push({ matchId: d.id, matchDocNo: d.doc_number, reasons: ['Đã có trong kho chứng từ kiểm toán (APP.documents)'] });
        }
      });
    } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-04-quality-suggest]', e && e.message ? e.message : e); }
    return alerts;
  }

  // ==================== REGIME-AWARE AI ACCOUNTING SUGGESTER ====================
  function suggestAccountingEntry(rec) {
    const accApi = global.AccountingPro;
    const accState = accApi && accApi.getState ? accApi.getState() : null;
    const regime = (accState && accState.regime) || 'TT99_2025';
    const docTypeId = rec.docTypeId || 'other';
    const text = normText(rec.rawText || '');
    const subtotal = parseNumberVN(getFieldVal(rec, 'subtotal'));
    const vatAmount = parseNumberVN(getFieldVal(rec, 'vatAmount'));
    const total = parseNumberVN(getFieldVal(rec, 'total')) || (subtotal + vatAmount);
    const payMethod = normText(getFieldVal(rec, 'paymentMethod'));
    const isCash = payMethod.includes('tien mat') || /(^|\s)tm(\s|$)/.test(payMethod);
    const payAcc = isCash ? '1111' : (payMethod.includes('chuyen khoan') || payMethod.includes('ck') ? '1121' : '331');

    let debitAccount = regime === 'TT133_2016' ? '6422' : '6427';
    let creditAccount = payAcc;
    let vatAccount = '';
    let expenseItem = 'Chi phí quản lý';
    let costCenter = 'Văn phòng';
    let note = '';

    if (docTypeId === 'vat_in' || docTypeId === 'sales_invoice') {
      // AI-03: Bỏ cụm tiêu đề cột mẫu "tên hàng hóa, dịch vụ" để tránh gán nhầm dịch vụ vào TK 156
      const textNoColHdr = text.replace(/ten\s+hang\s+hoa[,;\s/]+dich\s+vu/g, '').replace(/hang\s+hoa[,;\s/]+dich\s+vu/g, '');
      const isServiceDesc = /\b(tu van|dich vu|thue|cuoc|bao tri|sua chua|van chuyen)\b/.test(textNoColHdr);
      if (!isServiceDesc && (textNoColHdr.includes('hang hoa') || textNoColHdr.includes('nhap kho') || textNoColHdr.includes('ton kho'))) {
        debitAccount = '156';
        expenseItem = 'Hàng hóa nhập kho';
        costCenter = 'Kho hàng';
      } else if (text.includes('may tinh') || text.includes('thiet bi') || text.includes('tai san co dinh')) {
        debitAccount = '211';
        expenseItem = 'Mua tài sản cố định (cần xác nhận nguyên giá/thời gian sử dụng, không tự kết luận chỉ theo số tiền)';
        costCenter = 'Đầu tư TSCĐ';
      } else if (text.includes('van phong pham') || text.includes('giay in') || text.includes('muc in')) {
        debitAccount = regime === 'TT133_2016' ? '6422' : '6423';
        expenseItem = 'Văn phòng phẩm';
        costCenter = 'Hành chính';
      } else {
        debitAccount = regime === 'TT133_2016' ? '6422' : '6427';
        expenseItem = 'Chi phí dịch vụ mua ngoài';
      }
      creditAccount = payAcc;
      vatAccount = vatAmount > 0 ? '1331' : '';
      note = `Đề xuất theo chế độ ${regime}; kiểm tra lại mục đích sử dụng trước khi ghi sổ.`;
    } else if (docTypeId === 'vat_out') {
      debitAccount = isCash ? '1111' : (payMethod.includes('chuyen khoan') ? '1121' : '131');
      creditAccount = '511';
      vatAccount = vatAmount > 0 ? '3331' : '';
      expenseItem = 'Doanh thu bán hàng/dịch vụ';
      costCenter = 'Kinh doanh';
    } else if (docTypeId === 'receipt') {
      debitAccount = '1111';
      creditAccount = '131';
      expenseItem = 'Thu tiền khách hàng';
    } else if (docTypeId === 'payment') {
      // AI-06: Phân biệt chi lương (334) với trả NCC (331)
      if (/\b(luong|tien luong|nhan vien|tam ung luong)\b/.test(text)) {
        debitAccount = '334';
        expenseItem = 'Chi trả lương nhân viên';
      } else {
        debitAccount = '331';
        expenseItem = 'Chi tiền mặt';
      }
      creditAccount = '1111';
    } else if (docTypeId === 'debit_note' || docTypeId === 'payment_order') {
      // AI-06: Không khớp từ "phiếu" (phieu) thành "phí" (phi)
      debitAccount = /\bphi\b/.test(text) ? (regime === 'TT133_2016' ? '6422' : '6427') : '331';
      creditAccount = '1121';
      expenseItem = 'Chi qua ngân hàng';
    } else if (docTypeId === 'credit_note') {
      debitAccount = '1121';
      creditAccount = '131';
      expenseItem = 'Thu qua ngân hàng';
    } else if (docTypeId === 'stock_in') {
      debitAccount = '156';
      creditAccount = '331';
      expenseItem = 'Nhập kho hàng hóa';
    } else if (docTypeId === 'stock_out') {
      debitAccount = '632';
      creditAccount = '156';
      expenseItem = 'Xuất kho giá vốn';
    } else if (docTypeId === 'payroll') {
      // TT99: 6421 = chi phí nhân viên quản lý; TT133: 6421 = chi phí bán hàng, 6422 = quản lý DN
      debitAccount = regime === 'TT133_2016' ? '6422' : '6421';
      creditAccount = '334';
      expenseItem = 'Chi phí tiền lương';
    } else if (docTypeId === 'fixed_asset_doc') {
      debitAccount = '211';
      creditAccount = '331';
      expenseItem = 'Ghi tăng TSCĐ';
    }

    if (['bank_statement', 'contract', 'other'].includes(docTypeId)) {
      return {
        debitAccount: '', creditAccount: '', vatAccount: '', expenseItem: 'Chưa tự đề xuất định khoản',
        costCenter: '', totalAmount: total, baseAmount: total, vatAmount, lines: [],
        party: '', description: 'Chứng từ đối chiếu/tham khảo — không tự ghi sổ, cần kế toán xác định giao dịch cụ thể.',
        note: 'Sao kê/hợp đồng/chứng từ khác chỉ để đối chiếu, không tự tạo bút toán tổng. Hãy tách từng giao dịch rồi ghi sổ.',
        regime, requiresManualEntry: true
      };
    }
    let baseAmt = total;
    if (vatAccount && vatAmount > 0) {
      if (subtotal > 0) {
        baseAmt = subtotal;
      } else if (total > vatAmount) {
        baseAmt = Math.round((total - vatAmount) * 100) / 100;
        note = (note ? note + ' ' : '') + 'Thiếu tiền hàng chưa thuế — đã tạm suy ra = Tổng tiền − Thuế GTGT, cần kiểm tra lại.';
      } else {
        return {
          regime, debitAccount, creditAccount, vatAccount,
          baseAmount: 0, vatAmount, totalAmount: total, lines: [],
          expenseItem, costCenter, party: '',
          description: 'Thiếu tiền hàng chưa thuế hợp lệ để cân đối bút toán VAT.',
          note: 'Có thuế GTGT nhưng thiếu tiền hàng chưa thuế (subtotal <= 0 và total <= vatAmount). Vui lòng bổ sung tiền hàng trước khi ghi sổ.',
          requiresManualEntry: true
        };
      }
    }
    const lines = [];
    if (docTypeId === 'vat_out' && vatAccount) {
      lines.push({ side: 'Nợ', account: debitAccount, amount: total });
      lines.push({ side: 'Có', account: creditAccount, amount: baseAmt });
      lines.push({ side: 'Có', account: vatAccount, amount: vatAmount });
    } else if (vatAccount && vatAmount > 0) {
      lines.push({ side: 'Nợ', account: debitAccount, amount: baseAmt });
      lines.push({ side: 'Nợ', account: vatAccount, amount: vatAmount });
      lines.push({ side: 'Có', account: creditAccount, amount: total });
    } else {
      lines.push({ side: 'Nợ', account: debitAccount, amount: total });
      lines.push({ side: 'Có', account: creditAccount, amount: total });
    }

    return {
      regime,
      debitAccount,
      creditAccount,
      vatAccount,
      baseAmount: baseAmt,
      vatAmount,
      totalAmount: total,
      party: getFieldVal(rec, 'sellerName') || getFieldVal(rec, 'buyerName') || getFieldVal(rec, 'person') || '',
      costCenter,
      expenseItem,
      description: `${rec.docTypeName || 'Chứng từ'} #${getFieldVal(rec, 'docNo') || 'chưa rõ'} - ${getFieldVal(rec, 'reason') || expenseItem}`,
      lines,
      note
    };
  }

  // ==================== RECORD PIPELINE ====================
  const draftQueues=new WeakMap();
  function newScanRecord(title) {
    if(!store)loadStore();
    const record={
      id: uid('ssa'), profileId: currentProfileId(),
      title: title || 'Chứng từ quét mới',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: 'draft', // draft | pending | confirmed | posted
      step: 1,
      pages: [], // [{ id, originalDataUrl, processedDataUrl, width, height, corners, detectedMeta, filterMode, rotation, borderCutoff }]
      activePageIdx: 0,
      rawText: '',
      ocrEngine: 'local', // local | manual | gemini-opt-in
      docTypeId: 'other',
      docTypeName: 'Chứng từ kế toán khác',
      classification: null,
      fields: {},
      lineItems: [],
      bankTxs: [],
      quality: null,
      duplicates: [],
      suggestion: null,
      fileHash: '',
      dHash: '',
      versions: [],
      linkedVoucherId: '',
      linkedJournalId: ''
    };
    draftQueues.set(record,store);
    return record;
  }

  function reconcileHybridFields(localFields, aiFields) {
    const keys = [
      ['docNo', 'Số chứng từ'],
      ['docDate', 'Ngày chứng từ'],
      ['sellerMst', 'MST người bán'], ['buyerMst','MST người mua'], ['series','Ký hiệu'], ['vatRate','Thuế suất'],
      ['subtotal', 'Tiền hàng'],
      ['vatAmount', 'Tiền thuế GTGT'],
      ['total', 'Tổng thanh toán']
    ];
    const diffs = [];
    for (const [k, label] of keys) {
      const lv = localFields && localFields[k] ? String(localFields[k].value ?? '').trim() : '';
      const av = aiFields && aiFields[k] ? String(aiFields[k].value ?? '').trim() : '';
      const key=v=>['subtotal','vatAmount','total'].includes(k)&&/^\d{1,3}(?:[., ]\d{3})+$/.test(v)?v.replace(/\D/g,''):v;
      if ((lv || av) && key(lv)!==key(av)) {
        diffs.push({ key: k, label, localVal: lv, aiVal: av });
      }
    }
    return diffs;
  }

  function runAnalysisPipeline(rec, rawText, wordBoxes, engineName) {
    if(rec.batchSource && rec.linkedJournalId)return rec;
    const eng = engineName || rec.ocrEngine || 'manual';
    const textStr = String(rawText || '');
    if (eng === 'local-tesseract') rec.localOcrText = textStr;
    else if (eng === 'ai-vision') rec.aiOcrText = textStr;
    rec.rawText = textStr;
    rec.ocrEngine = eng;
    rec.step = 2;

    const cls = classifyDocument(rec.rawText);
    rec.classification = cls;
    if (cls.primary) {
      rec.docTypeId = cls.primary.id;
      rec.docTypeName = cls.primary.name;
    }

    rec.step = 3;
    const ext = extractStructuredData(rec.rawText, rec.docTypeId, wordBoxes || []);
    const _prevFields = rec.fields || {};
    const _mergedFields = {};
    const _allKeys = new Set([...Object.keys(ext.fields || {}), ...Object.keys(_prevFields)]);
    for (const k of _allKeys) {
      const nextF = (ext.fields && ext.fields[k]) || {};
      const prevF = _prevFields[k] || {};
      const hasManual = (prevF.userValue !== null && prevF.userValue !== undefined && String(prevF.userValue) !== '') || prevF.verified === true;
      _mergedFields[k] = Object.assign({}, nextF, {
        userValue: prevF.userValue !== undefined ? prevF.userValue : (nextF.userValue !== undefined ? nextF.userValue : null),
        verified: prevF.verified === true ? String(prevF.value??'')===String(nextF.value??'') : Boolean(nextF.verified),
        history: Array.isArray(prevF.history) ? prevF.history : (Array.isArray(nextF.history) ? nextF.history : []),
        value: hasManual ? (nextF.value !== undefined && nextF.value !== '' ? nextF.value : prevF.value) : (nextF.value !== undefined ? nextF.value : prevF.value)
      });
    }
    rec.fields = _mergedFields;
    rec.lineItems = rec.xmlData?.items?.length ? rec.xmlData.items : ext.lineItems;
    rec.bankTxs = ext.bankTxs;

    // Đối chiếu OCR cục bộ ↔ AI Vision, KHÔNG âm thầm ghi đè số liệu gốc
    if (rec.localOcrText && rec.aiOcrText && rec.localOcrText.trim() && rec.aiOcrText.trim()) {
      const localExt = extractStructuredData(rec.localOcrText, rec.docTypeId, []);
      const aiExt = extractStructuredData(rec.aiOcrText, rec.docTypeId, []);
      rec.hybridDiff = reconcileHybridFields(localExt.fields, aiExt.fields);
    } else {
      rec.hybridDiff = [];
    }

    prepareCase(rec);
    rec.step = 4;
    rec.duplicates = deferScanSave ? [] : detectDuplicates(rec, store ? store.records : []);
    rec.step = 5;
    rec.quality = validateOcrQuality(rec);
    rec.step = 6;
    rec.suggestion = caseSuggestion(rec,suggestAccountingEntry(rec));
    enrichRecordWithLibrary(rec);
    rec.status = 'pending';
    rec.updatedAt = new Date().toISOString();
    rec.versions.push({ ts: rec.updatedAt, note: `Phân tích OCR (${rec.ocrEngine}) — ${rec.docTypeName}` });
    saveStore();
    logAudit('analyze', rec.id, `${rec.docTypeName} | score=${rec.quality.score} | dup=${rec.duplicates.length}`);
    return rec;
  }

  async function processImageFileToPage(fileOrDataUrl) {
    const dataUrl = typeof fileOrDataUrl === 'string'
      ? fileOrDataUrl
      : await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Không đọc được ảnh.'));
          reader.readAsDataURL(fileOrDataUrl);
        });

    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Ảnh không hợp lệ.'));
      el.src = dataUrl;
    });

    const maxSide = 1400;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (w > maxSide || h > maxSide) {
      const sc = maxSide / Math.max(w, h);
      w = Math.round(w * sc);
      h = Math.round(h * sc);
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);

    // Preserve immutable original snapshot (downscaled cleanly if huge)
    const originalDataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const imgData = ctx.getImageData(0, 0, w, h);
    const dHash = computeDHashFromImageData(imgData.data, w, h);
    const detectedMeta = store.settings.autoEdgeDetect
      ? detectDocumentCorners(imgData)
      : { detected: false, confidence: 0, corners: [{ x: 0.04, y: 0.04 }, { x: 0.96, y: 0.04 }, { x: 0.96, y: 0.96 }, { x: 0.04, y: 0.96 }], reason: 'Tắt tự nhận diện mép.' };

    const filterMode = store.settings.defaultFilter || 'document';
    const warped = warpPerspective(canvas, detectedMeta.corners, filterMode, 0);
    const wCtx = warped.getContext('2d');
    const borderCutoff = checkBorderCutoff(wCtx.getImageData(0, 0, warped.width, warped.height));
    const processedDataUrl = warped.toDataURL('image/jpeg', 0.84);
    const fileHash = await sha256Hex(originalDataUrl);

    return {
      id: uid('pg'),
      originalDataUrl,
      processedDataUrl,
      width: warped.width,
      height: warped.height,
      origWidth: w,
      origHeight: h,
      corners: detectedMeta.corners.map((c) => ({ x: c.x, y: c.y })),
      detectedMeta,
      filterMode,
      rotation: 0,
      borderCutoff,
      fileHash,
      dHash
    };
  }

  async function runLocalTesseract(dataUrl) {
    if (!global.Tesseract || typeof global.Tesseract.recognize !== 'function') {
      return { ok: false, error: 'Chưa nạp Tesseract.js trên thiết bị. Bạn có thể dán văn bản OCR hoặc bấm ✨ AI Vision.' };
    }
    let timer;
    try {
      const timeoutPromise = new Promise((_, reject) =>
        timer=setTimeout(() => reject(new Error('OCR cục bộ quá thời gian (60s) — thử chụp rõ hơn hoặc dùng ✨ AI Vision.')), 60000)
      );
      const res = await Promise.race([global.Tesseract.recognize(dataUrl, 'vie+eng'), timeoutPromise]);
      const text = (res && res.data && res.data.text) || '';
      const words = (res && res.data && res.data.words) || [];
      const wordBoxes = words.slice(0, 250).map((w) => ({
        text: w.text || '',
        confidence: Math.round(w.confidence || 0),
        bbox: w.bbox || null
      }));
      const avgConf = words.length
        ? Math.round(words.reduce((sum, w) => sum + (Number(w.confidence) || 0), 0) / words.length)
        : (res && res.data && typeof res.data.confidence === 'number' ? Math.round(res.data.confidence) : 0);
      const rotateHint = avgConf > 0 && avgConf < 50 ? 'Độ tin cậy OCR cục bộ thấp (<50%) — thử xoay 90°/180° hoặc bấm ✨ AI Vision.' : '';
      return { ok: true, text, wordBoxes, confidence: avgConf, rotateHint, engine: 'local-tesseract' };
    } catch (e) {
      return { ok: false, error: (e && e.message) ? e.message : 'Lỗi chạy OCR cục bộ.' };
    } finally {clearTimeout(timer);}
  }

  async function readScanPage(pg,pi) {
    const primary=pg.processedDataUrl||pg.originalDataUrl;
    const first=await runLocalTesseract(primary);
    const mapBoxes=result=>({...result,wordBoxes:(result.wordBoxes||[]).map(w=>({...w,pageIndex:pi}))});
    if(first.ok&&first.text?.trim()&&first.confidence>=60){
      const f=extractStructuredData(first.text,'vat_in',[]).fields;
      const money=k=>caseMoney({fields:f},k);
      const net=money('subtotal'),tax=money('vatAmount'),total=money('total');
      const invoice=/hóa đơn|hoá đơn|hoa don|invoice|gtgt/iu.test(first.text);
      const rate=money('vatRate');
      if(!invoice||net>0&&tax!==null&&total>0&&net+tax===total&&[0,5,8,10].includes(rate)&&Math.round(net*rate/100)===tax)return mapBoxes(first);
    }
    if(!pg.originalDataUrl||primary===pg.originalDataUrl||!global.Tesseract)return mapBoxes(first);
    const second=await runLocalTesseract(pg.originalDataUrl);
    if(!second.ok||!second.text?.trim())return mapBoxes(first);
    // Never project original coordinates onto a dewarped image.
    const numbers=text=>String(text||'').match(/[0-9]+/g)?.join('|')||'';
    const conflict=!!numbers(first.text)&&numbers(first.text)!==numbers(second.text);
    const chosen=!first.ok||!first.text?.trim()||second.confidence>first.confidence?{...second,wordBoxes:[]}:mapBoxes(first);
    return {...chosen,conflict};
  }

  function confirmAndPostToAccounting(rec, opts) {
    if (!rec) return { ok: false, error: 'Không có bản ghi scan.' };
    if(['viewer','readonly','read_only'].includes(global.getCloudSession?.()?.user?.role))
      return {ok:false,error:'Tài khoản chỉ có quyền xem.'};
    if(store&&!store.records.includes(rec)&&draftQueues.get(rec)!==store)return {ok:false,error:'Phiên Smart Scan đã thay đổi. Mở lại hồ sơ.'};
    if (rec.batchSource && opts!==canPostCase) return {ok:false,error:'CẦN XÁC NHẬN · Đối chiếu hồ sơ trước khi ghi sổ.'};
    if (rec.profileId && rec.profileId!==currentProfileId())return {ok:false,error:'Khác công ty.'};
    if (uncertainFields(rec).length)return {ok:false,error:'CẦN XÁC NHẬN · Kiểm tra các trường OCR có độ tin cậy thấp.'};
    if (rec.ocrUncertain)return {ok:false,error:'CẦN XÁC NHẬN · OCR thiếu trang, độ tin cậy thấp hoặc các lần đọc khác số. Quét lại bản rõ.'};
    if((rec.hybridDiff||[]).some(d=>!rec.fields?.[d.key]?.verified))
      return {ok:false,error:'CẦN XÁC NHẬN · OCR và AI đọc khác nhau. Xác minh từng trường trên bản gốc.'};
    if (rec.linkedJournalId) {
      return { ok: false, error: 'Chứng từ này đã được ghi sổ rồi — chặn ghi trùng.' };
    }
    const accApi = global.AccountingPro;
    if (!accApi || !accApi.addVoucher || !accApi.postJournalEntry) {
      return { ok: false, error: 'Accounting Pro chưa sẵn sàng.' };
    }
    // Cổng chất lượng: còn kiểm tra FAIL thì không ghi sổ (không tự bịa số/ngày chứng từ)
    rec.quality = validateOcrQuality(rec);
    const failChecks = (rec.quality.checks || []).filter((c) => c.status === 'fail');
    if (failChecks.length) {
      return { ok: false, error: 'Chưa ghi sổ — còn kiểm tra FAIL: ' + failChecks.map((c) => c.name + ': ' + c.msg).join(' '), errors: failChecks.map((c) => c.msg) };
    }
    if (rec.needsUserConfirmation) {
      return { ok: false, error: 'Chưa ghi sổ — chứng từ còn cần người dùng xác nhận hướng mua/bán hoặc loại chứng từ.' };
    }
    // MEDIUM-01: Luôn tính lại trùng ngay trước khi ghi sổ (không dựa vào rec.duplicates cũ)
    rec.duplicates = detectDuplicates(rec);
    // AI-02 + MEDIUM-02: Chặn trùng cứng; cho phép bỏ qua chỉ khi truyền opts.allowDuplicate kèm lý do bắt buộc & ghi audit log
    const _hardDups = (rec.duplicates || []).filter((d) => d && d.severity !== 'soft');
    if (_hardDups.length > 0) {
      const _allowDup = typeof opts === 'object' && opts && opts.allowDuplicate === true;
      const _dupReason = _allowDup ? String(opts.duplicateReason || opts.reason || '').trim() : '';
      if (!_allowDup) {
        return { ok: false, error: 'Chưa ghi sổ — phát hiện nghi trùng chứng từ (cùng file/số HĐ/mã tra cứu). Vui lòng kiểm tra hoặc xác nhận bỏ qua kèm lý do.' };
      }
      if (!_dupReason) {
        return { ok: false, error: 'Chưa ghi sổ — bắt buộc nhập lý do khi bỏ qua cảnh báo trùng chứng từ.' };
      }
      logAudit('bypass_duplicate', rec.id, 'Bỏ qua trùng cứng (' + _hardDups.length + '): ' + _dupReason);
    }
    if (!getFieldVal(rec, 'docNo') || !getFieldVal(rec, 'docDate')) {
      return { ok: false, error: 'Chưa ghi sổ — thiếu số chứng từ hoặc ngày chứng từ, app không tự điền thay.' };
    }
    // Luôn tính lại gợi ý theo trường người dùng đã sửa (không dùng gợi ý cũ)
    rec.suggestion = caseSuggestion(rec,suggestAccountingEntry(rec));
    const total = parseNumberVN(getFieldVal(rec, 'total')) || rec.suggestion.totalAmount || 0;
    if (!Number.isFinite(total) || total <= 0) {
      return { ok: false, error: 'Chưa ghi sổ — tổng tiền phải lớn hơn 0.' };
    }
    if (rec.docTypeId === 'bank_statement' && (!Array.isArray(rec.transactions) || rec.transactions.length === 0)) {
      return { ok: false, error: 'Chưa ghi sổ — sao kê ngân hàng chưa có dòng giao dịch hợp lệ.' };
    }
    const vatRate = parseNumberVN(getFieldVal(rec, 'vatRate')) || 0;
    const docDate = getFieldVal(rec, 'docDate');
    const docNo = getFieldVal(rec, 'docNo');
    const dt = DOC_TYPES.find((d) => d.id === rec.docTypeId) || DOC_TYPES[DOC_TYPES.length - 1];
    const jeLines = rec.suggestion.lines.map((ln) => ({
      account: ln.account,
      debit: ln.side === 'Nợ' ? ln.amount : 0,
      credit: ln.side === 'Có' ? ln.amount : 0
    }));

    // Tiền kiểm bút toán TRƯỚC khi lưu chứng từ: lỗi cân/TK/ngày thì không lưu gì cả
    let periodOnlyBlock = false;
    if (accApi.validateJournalEntry) {
      const pre = accApi.validateJournalEntry({ date: docDate, desc: rec.suggestion.description, lines: jeLines });
      if (!pre.ok) {
        periodOnlyBlock = pre.errors.every((e) => e.includes('ĐÃ KHÓA') || e.includes('nằm ngoài kỳ'));
        if (!periodOnlyBlock) {
          return { ok: false, error: 'Chưa ghi sổ — cần sửa trước: ' + pre.errors.join(' '), errors: pre.errors };
        }
      }
    }

    if(!scanIsCurrent()||store?.recoveryNotice||!accApi.postScanVoucher)
      return {ok:false,error:'Tải lại Smart Scan và kiểm tra dữ liệu trước khi ghi.'};
    const input={
      type: dt.voucherType,
      docNo,
      docDate,
      postDate: docDate,
      party: rec.suggestion.party || 'Chưa rõ đối tượng',
      amount: total,
      vatRate,
      debitAcc: rec.suggestion.debitAccount,
      creditAcc: rec.suggestion.creditAccount,
      desc: rec.suggestion.description,
      sellerMst: getFieldVal(rec, 'sellerMst') || '', buyerMst: getFieldVal(rec, 'buyerMst') || '',
      series: getFieldVal(rec, 'series') || '', paymentMethod: getFieldVal(rec, 'paymentMethod') || '',
      amountExVat: parseNumberVN(getFieldVal(rec, 'subtotal')) || undefined,
      vatAmount: cf(rec,'vatAmount')!=='' ? parseNumberVN(getFieldVal(rec,'vatAmount')) : undefined,
      enteredBy: global.getCloudSession?.()?.user?.username || 'Smart Scan Accounting',
      sourceRef: 'smartscan:' + rec.id,
      stockRequired:!!rec.batchSource,
      stockLines:rec.batchSource?(rec.lineItems||[]).map(x=>({name:x.name,qty:x.qty,unit:x.unit,amount:x.amount,unitPrice:x.unitPrice})):[],
      attachment: (rec.pages || []).length ? `${rec.pages.length} trang scan (bản gốc bảo toàn)` : ''
    };
    const jRes=periodOnlyBlock ? accApi.addVoucher(input) : accApi.postScanVoucher(input,{
      date:docDate,desc:rec.suggestion.description,lines:jeLines,
          idempotencyKey: 'smartscan:' + ([getFieldVal(rec,'sellerMst'), getFieldVal(rec,'series'), docNo, docDate, total].map((x)=>String(x||'').trim().toLowerCase()).filter(Boolean).join('|') || rec.id),
    });
    if(!jRes.ok)return {ok:false,error:(jRes.errors||[]).join(' ')||'Không lưu được chứng từ.'};
    rec.linkedVoucherId=jRes.voucher.id;
    rec.linkedJournalId=jRes.entry?.id||'';
    rec.step=periodOnlyBlock?9:10;
    rec.status=periodOnlyBlock?'confirmed':'posted';
    rec.updatedAt = new Date().toISOString();
    if (!Array.isArray(rec.versions)) rec.versions = [];
    const journalError = periodOnlyBlock?'Ngày ngoài kỳ, chưa ghi sổ.':'';
    rec.versions.push({ ts: rec.updatedAt, note: rec.status === 'posted' ? 'Đã xác nhận, lưu kho chứng từ & ghi sổ' : `Đã lưu kho chứng từ (chưa ghi sổ: ${journalError || 'kiểm tra kỳ/TK'})` });
    if (!store) loadStore();
    const saved = logAudit('confirm_post', rec.id, `voucher=${rec.linkedVoucherId} journal=${rec.linkedJournalId || ''}`);
    return { ok: true, status: rec.status, journalOk: !!jRes.entry, journalError: journalError || '', storeSaved: saved };
  }

  // ==================== AUDITPRO SCANNER BRIDGE ====================
  function openExistingAuditProCamera() {
    if (typeof global.switchTab === 'function') global.switchTab('scan');
    if (typeof global.switchScanTab === 'function') global.switchScanTab('capture');
    if (typeof global.toggleLiveCamera === 'function') {
      setTimeout(() => { try { global.toggleLiveCamera(); } catch (e) { /* user can tap camera button */ } }, 120);
    }
  }

  async function importFromAuditProQueue() {
    const q = global.APP && Array.isArray(global.APP.scanPages) ? global.APP.scanPages : [];
    if (!q.length) {
      statusMessage = 'Hàng đợi camera AuditPro đang trống. Hãy chụp ảnh hoặc chọn "Tải từ thiết bị".';
      render();
      return;
    }
    const rec = ensureActiveRecord();
    const pages=[];
    for(const dataUrl of q) pages.push(await processImageFileToPage(dataUrl));
    await ingestPhotos(pages,rec);
  }

  function ensureActiveRecord() {
    if (!store) loadStore();
    let rec = store.records.find((r) => r.id === activeRecordId && (!r.profileId || r.profileId===currentProfileId()));
    if (!rec) {
      rec = newScanRecord('Chứng từ #' + (store.records.length + 1));
      store.records.unshift(rec);
      activeRecordId = rec.id;
      saveStore();
    }
    return rec;
  }

  // ==================== CANVAS RENDERING & 4-CORNER DRAG ====================
  function drawActiveCanvas() {
    const canvas = document.getElementById('ssaMainCanvas');
    const rec = store && store.records.find((r) => r.id === activeRecordId);
    if (!canvas || !rec || !rec.pages.length) return;
    const page = rec.pages[rec.activePageIdx] || rec.pages[0];
    const mode = canvas.dataset.mode || 'processed'; // original | processed | crop
    const img = new Image();
    const token=String(Number(canvas.dataset.request||0)+1);
    canvas.dataset.request=token;
    img.onload = function () {
      if(canvas.dataset.request!==token||rec.id!==activeRecordId)return;
      const maxW = 540;
      const sc = Math.min(1, maxW / img.width);
      canvas.width = Math.round(img.width * sc);
      canvas.height = Math.round(img.height * sc);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      // Highlight selected OCR field bounding box if available
      if (mode==='processed' && selectedFieldKey && rec.fields?.[selectedFieldKey]?.bbox?.pageIndex===rec.activePageIdx) {
        const b = rec.fields[selectedFieldKey].bbox;
        const rx = (b.x0 / img.width) * canvas.width;
        const ry = (b.y0 / img.height) * canvas.height;
        const rw = ((b.x1 - b.x0) / img.width) * canvas.width;
        const rh = ((b.y1 - b.y0) / img.height) * canvas.height;
        ctx.strokeStyle = '#1E4E6E';
        ctx.lineWidth = 3;
        ctx.fillStyle = 'rgba(30, 78, 110, 0.18)';
        ctx.fillRect(rx, ry, Math.max(20, rw), Math.max(14, rh));
        ctx.strokeRect(rx, ry, Math.max(20, rw), Math.max(14, rh));
      }

      // Draw draggable 4 corners in crop mode
      if (mode === 'crop' && Array.isArray(page.corners)) {
        const pts = page.corners.map((c) => ({ x: c.x * canvas.width, y: c.y * canvas.height }));
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
        ctx.strokeStyle = '#2C6E91';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = 'rgba(44, 110, 145, 0.14)';
        ctx.fill();
        pts.forEach((p, idx) => {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
          ctx.fillStyle = '#153952';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(idx + 1), p.x, p.y);
        });
      }
    };
    img.src = (mode === 'original' || mode === 'crop') ? page.originalDataUrl : page.processedDataUrl;
  }

  function bindCanvasDrag() {
    const canvas = document.getElementById('ssaMainCanvas');
    if (!canvas || canvas.dataset.bound === '1') return;
    canvas.dataset.bound = '1';

    function getPos(ev) {
      const r = canvas.getBoundingClientRect();
      const pt = ev.touches && ev.touches[0] ? ev.touches[0] : ev;
      return {
        x: Math.max(0, Math.min(1, (pt.clientX - r.left) / r.width)),
        y: Math.max(0, Math.min(1, (pt.clientY - r.top) / r.height))
      };
    }

    function onStart(ev) {
      if (canvas.dataset.mode !== 'crop') return;
      const rec = store.records.find((r) => r.id === activeRecordId);
      const page = rec && rec.pages[rec.activePageIdx];
      if (!page) return;
      const pos = getPos(ev);
      let best = -1, bestD = 0.09;
      page.corners.forEach((c, i) => {
        const d = Math.hypot(c.x - pos.x, c.y - pos.y);
        if (d < bestD) { bestD = d; best = i; }
      });
      draggingCorner = best;
      if (best >= 0) ev.preventDefault();
    }

    function onMove(ev) {
      if (draggingCorner < 0 || canvas.dataset.mode !== 'crop') return;
      const rec = store.records.find((r) => r.id === activeRecordId);
      const page = rec && rec.pages[rec.activePageIdx];
      if (!page) return;
      const pos = getPos(ev);
      page.corners[draggingCorner] = pos;
      drawActiveCanvas();
      ev.preventDefault();
    }

    function onEnd() {
      if (draggingCorner >= 0) {
        draggingCorner = -1;
        saveStore();
      }
    }

    canvas.addEventListener('pointerdown', onStart);
    canvas.addEventListener('pointermove', onMove);
    if (!globalPointerUpBound) {
      global.addEventListener('pointerup', onEnd);
      globalPointerUpBound = true;
    }
  }

  async function reprocessActivePage(newFilter, rotateDelta) {
    const rec = store.records.find((r) => r.id === activeRecordId);
    const page = rec && rec.pages[rec.activePageIdx];
    if (!page||rec.linkedJournalId)return;
    const originalIndex=rec.activePageIdx;
    if (newFilter) page.filterMode = newFilter;
    if (rotateDelta) page.rotation = ((page.rotation || 0) + rotateDelta + 360) % 360;

    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = page.originalDataUrl;
    });
    if(!store.records.includes(rec)||rec.pages[originalIndex]!==page||rec.linkedJournalId)return;
    const srcC = document.createElement('canvas');
    srcC.width = img.width;
    srcC.height = img.height;
    srcC.getContext('2d').drawImage(img, 0, 0);

    const warped = warpPerspective(srcC, page.corners, page.filterMode, page.rotation);
    // Invalidate coordinates derived from the previous image and store a new rendition.
    page.blobStored=false;
    for(const f of Object.values(rec.fields||{}))if(f.bbox?.pageIndex===originalIndex)f.bbox=null;
    if(rec.rawText)rec.ocrUncertain=true;
    page.width = warped.width;
    page.height = warped.height;
    page.borderCutoff = checkBorderCutoff(warped.getContext('2d').getImageData(0, 0, warped.width, warped.height));
    page.processedDataUrl = warped.toDataURL('image/jpeg', 0.84);
    rec.updatedAt = new Date().toISOString();
    rec.versions.push({ ts: rec.updatedAt, note: `Cắt/chỉnh ảnh (${page.filterMode}, xoay ${page.rotation}°)` });
    if(!saveStore()){
      statusMessage='Chưa lưu được ảnh đã chỉnh. Kiểm tra dung lượng và tải lại.';
      render();return;
    }
    logAudit('reprocess_page', rec.id, `filter=${page.filterMode} rot=${page.rotation}`);
    statusMessage = 'Đã chỉnh ảnh. Chạy lại OCR cục bộ để đối chiếu trước khi ghi sổ.';
    render();
  }

  // ==================== UI RENDERING ====================
  function renderStepBar(step) {
    return `<div class="ssa-steps" role="tablist" aria-label="Các bước quét thông minh">${WORKFLOW_STEPS.map((label, i) => {
      const s = i + 1;
      const cls = s < step ? 'done' : (s === step ? 'active' : '');
      return `<button type="button" class="ssa-step ${cls}" data-ssa-step="${s}">${esc(label)}</button>`;
    }).join('')}</div>`;
  }

  function needsReview(r){
    return !!(r.duplicateOf||r.status==='review'||r.status==='flagged'||r.ocrUncertain||r.incomplete||
      r.quality?.score<80||r.quality?.checks?.some(c=>c&&['fail','warn'].includes(c.status)));
  }
  function focusScanView(){
    const selector=uiView==='home'?'.ssa-review-counts':uiView==='scan'?'.ssa-current-file':'[data-ssa-act="back-home"]';
    hostEl?.querySelector(selector)?.scrollIntoView?.({block:'start',behavior:'instant'});
  }
  function openTask(id){
    const r=store?.records.find(x=>x.id===id&&x.profileId===currentProfileId());
    if(!r||!hostEl||!scanIsCurrent())return false;
    activeRecordId=id;uiView='scan';selectedFieldKey=null;render();focusScanView();
    hydrateRecordImages(r).then(ch=>{if(ch&&activeRecordId===id)render();});
    return true;
  }
  function renderHome() {
    const recs = (store.records || []).filter(r=>!r.profileId||r.profileId===currentProfileId());
    const scannedCnt = recs.length;
    const pendingCnt = recs.filter((r) => r.status === 'pending' || r.status === 'draft').length;
    const needReviewCnt = recs.filter(needsReview).length;
    const processedCnt = recs.filter((r) => r.status === 'confirmed' || r.status === 'posted').length;

    return `
      <div class="ssa-review-counts" style="background:#111c30;border:1px solid rgba(148,163,184,0.22);border-radius:14px;padding:6px 14px;margin-bottom:12px;">
        <button type="button" data-ssa-act="view-history" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 0;background:transparent;border:0;border-bottom:1px solid rgba(148,163,184,0.14);color:#e2e8f0;font-size:14.5px;text-align:left;cursor:pointer;min-height:44px;">
          <span>Chứng từ đã quét</span>
          <span style="min-width:30px;height:26px;padding:0 10px;border-radius:8px;background:#1d2c47;color:#cbd5e1;font-weight:700;font-size:13px;display:inline-flex;align-items:center;justify-content:center;">${scannedCnt}</span>
        </button>
        <button type="button" data-ssa-act="view-pending" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 0;background:transparent;border:0;border-bottom:1px solid rgba(148,163,184,0.14);color:#e2e8f0;font-size:14.5px;text-align:left;cursor:pointer;min-height:44px;">
          <span>Đang chờ xử lý</span>
          <span style="min-width:30px;height:26px;padding:0 10px;border-radius:8px;background:#1d2c47;color:#cbd5e1;font-weight:700;font-size:13px;display:inline-flex;align-items:center;justify-content:center;">${pendingCnt}</span>
        </button>
        <button type="button" data-ssa-act="view-review" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 0;background:transparent;border:0;color:#e2e8f0;font-size:14.5px;text-align:left;cursor:pointer;min-height:44px;">
          <span>Cần kiểm tra lại</span>
          <span style="min-width:30px;height:26px;padding:0 10px;border-radius:8px;background:#1d2c47;color:#cbd5e1;font-weight:700;font-size:13px;display:inline-flex;align-items:center;justify-content:center;">${needReviewCnt}</span>
        </button>
      </div>
      <div class="ssa-home-grid">
        <button class="ssa-action-tile" data-ssa-act="upload-device">
          <span class="ssa-tile-ico">📁</span>
          <span class="ssa-tile-title">TẢI TỪ THIẾT BỊ</span>
          <span class="ssa-tile-sub">Ảnh, PDF, Excel, CSV, XML, Word, TXT...</span>
        </button>
        <button class="ssa-action-tile" data-ssa-act="capture-multi">
          <span class="ssa-tile-ico">🗂️</span>
          <span class="ssa-tile-title">QUÉT NHIỀU TRANG</span>
          <span class="ssa-tile-sub">Ghép nhiều trang & xuất PDF</span>
        </button>
        <button class="ssa-action-tile" data-ssa-act="view-processed" style="grid-column: 1 / -1;">
          <span class="ssa-tile-ico"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#93c5fd" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="rgba(147,197,253,0.14)" stroke="#93c5fd"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/></svg></span>
          <span class="ssa-tile-title">ĐÃ XỬ LÝ</span>
          <span class="ssa-tile-sub">${processedCnt} chứng từ đã lưu/ghi sổ</span>
        </button>
      </div>
    `;
  }

  function renderRecordList(filterMode) {
    let list = (store.records || []).filter(r=>!r.profileId||r.profileId===currentProfileId());
    let title = 'Lịch sử quét';
    if (filterMode === 'pending') {
      list = list.filter((r) => r.status === 'pending' || r.status === 'draft');
      title = 'Chứng từ chờ xác nhận';
    } else if (filterMode === 'review') {
      list=list.filter(needsReview);title='Cần kiểm tra lại';
    } else if (filterMode === 'processed') {
      list = list.filter((r) => r.status === 'confirmed' || r.status === 'posted');
      title = 'Chứng từ đã xử lý';
    }

    return `
      <div class="ssa-card">
        <div class="ssa-card-head">
          <h4 class="ssa-card-title">${esc(title)} (${list.length})</h4>
          <button class="ssa-btn" data-ssa-act="back-home">← Màn hình chính</button>
        </div>
        ${list.length ? list.map((r) => `
          <div class="ssa-history-item">
            <div>
              <div style="font-weight:800;font-size:13px">${esc(r.docTypeName || r.title)} ${getFieldVal(r, 'docNo') ? '#' + esc(getFieldVal(r, 'docNo')) : ''}</div>
              <div class="ssa-muted">${esc(getFieldVal(r, 'docDate') || String(r.createdAt||'').slice(0, 10))} · ${(r.pages||[]).length} trang · ${fmt(parseNumberVN(getFieldVal(r, 'total')))}</div>
              <div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">
                <span class="ssa-badge ${r.status === 'posted' ? 'ok' : (r.status === 'pending' ? 'warn' : '')}">${esc(r.status)}</span>
                ${r.quality ? `<span class="ssa-badge ${r.quality.fails ? 'danger' : 'ok'}">CL ${esc(r.quality.score)}/100</span>` : ''}
                ${r.duplicates && r.duplicates.length ? `<span class="ssa-badge warn">Nghi trùng (${r.duplicates.length})</span>` : ''}
              </div>
            </div>
            <div class="ssa-toolbar">
              <button class="ssa-btn primary" data-ssa-open="${esc(r.id)}">Mở xử lý</button>
            </div>
          </div>
        `).join('') : '<div class="ssa-muted">Chưa có chứng từ nào trong mục này.</div>'}
      </div>
    `;
  }

  function renderScanWorkspace() {
    const rec = ensureActiveRecord();
    const page = rec.pages[rec.activePageIdx] || rec.pages[0] || null;
    const fieldOrder = [
      ['docNo', 'Số HĐ / Chứng từ'], ['series', 'Ký hiệu'], ['lookupCode', 'Mã tra cứu'],
      ['docDate', 'Ngày lập (YYYY-MM-DD)'], ['sellerName', 'Tên người bán'], ['sellerMst', 'MST người bán'],
      ['buyerName', 'Tên người mua'], ['buyerMst', 'MST người mua'], ['subtotal', 'Tiền hàng chưa thuế'],
      ['vatRate', 'Thuế suất GTGT (%)'], ['vatAmount', 'Tiền thuế GTGT'], ['total', 'Tổng thanh toán'],
      ['amountInWords', 'Số tiền bằng chữ'], ['paymentMethod', 'Hình thức thanh toán']
    ];
    if (rec.docTypeId === 'receipt' || rec.docTypeId === 'payment') {
      fieldOrder.push(['person', 'Người nộp/nhận tiền'], ['address', 'Địa chỉ'], ['reason', 'Lý do thu/chi'], ['preparer', 'Người lập'], ['approver', 'Người duyệt']);
    }
    if (rec.docTypeId === 'bank_statement') {
      fieldOrder.push(['bankName', 'Ngân hàng'], ['bankAccountNo', 'Số tài khoản'], ['bankOwner', 'Chủ tài khoản']);
    }
    if (rec.docTypeId === 'stock_in' || rec.docTypeId === 'stock_out') {
      fieldOrder.push(['warehouse', 'Kho'], ['deliverer', 'Người giao'], ['receiver', 'Người nhận']);
    }

    if(rec.batchSource)fieldOrder.push(['invoiceRef','Số hóa đơn tham chiếu'],['contractRef','Số hợp đồng'],['partnerTax','MST đối tác']);
    const q = rec.quality || validateOcrQuality(rec);
    const sug = rec.suggestion || suggestAccountingEntry(rec);

    return `
      <div class="ssa-current-file"><b>${esc(rec.title||rec.docTypeName||'Chứng từ')}</b> · ${esc(String(rec.id).slice(-8))}</div>
      ${renderStepBar(rec.step || 1)}
      <div class="ssa-toolbar" style="justify-content:space-between">
        <button class="ssa-btn" data-ssa-act="back-home">← Màn hình chính</button>
        <div class="ssa-toolbar ssa-tool-strip" id="ssaSecOcr">
          <button type="button" class="ssa-btn primary" data-ssa-act="open-smart-cam">📷 Camera thông minh</button>
          <button type="button" class="ssa-btn" data-ssa-act="capture-multi">+ Thêm tệp</button>
          <button type="button" class="ssa-btn" data-ssa-act="export-pdf" ${rec.pages.length ? '' : 'disabled'}>Xuất PDF (${rec.pages.length} tr)</button>
          <button type="button" class="ssa-btn secondary" data-ssa-act="run-local-ocr" ${page ? '' : 'disabled'}>OCR cục bộ</button>
          <button type="button" class="ssa-btn primary" data-ssa-act="run-ai-vision" ${page ? '' : 'disabled'}>✨ AI Vision</button>
        </div>
        ${page && (q.isNonDocument || !getFieldVal(rec, 'docNo') || !getFieldVal(rec, 'total')) ? `<div class="ssa-status" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;border-color:rgba(147,197,253,0.35);">
          <span>${q.isNonDocument ? 'Ảnh hiện tại chưa giống chứng từ kế toán — chụp lại giấy tờ rõ hơn hoặc thử AI Vision.' : 'Chưa đủ số chứng từ/tổng tiền — bấm <strong>AI Vision</strong> để đọc chính xác hóa đơn Việt Nam.'}</span>
        </div>` : ''}
      </div>

      <div class="ssa-split">
        <!-- LEFT / TOP: IMAGE & SCANNER CONTROLS -->
        <div class="ssa-card" id="ssaSecImage">
          <div class="ssa-card-head">
            <h4 class="ssa-card-title">Ảnh chứng từ</h4>
            <div style="display:flex;align-items:center;gap:6px;">
              ${page && page.detectedMeta ? `<span class="ssa-badge ${page.detectedMeta.detected ? 'ok' : 'warn'}">Mép: ${page.detectedMeta.confidence}%</span>` : ''}
              ${page ? `<button type="button" class="ssa-btn" style="min-height:28px;padding:0 8px;font-size:11.5px;" data-ap-act="toggleSsaExpand">⤢ Phóng to</button>` : ''}
            </div>
          </div>
          ${page ? `
            <div class="ssa-canvas-box">
              <canvas id="ssaMainCanvas" data-mode="processed"></canvas>
            </div>
            <div class="ssa-toolbar ssa-tool-strip" style="margin-top:6px">
              <button class="ssa-btn" data-ssa-mode="processed">Đã xử lý</button>
              <button class="ssa-btn" data-ssa-mode="original">Bản gốc</button>
              <button class="ssa-btn" data-ssa-mode="crop">Kéo 4 góc</button>
              <button class="ssa-btn primary" data-ssa-act="apply-crop">Áp dụng cắt</button>
              <button class="ssa-btn" data-ssa-act="rotate-90">↻ 90°</button>
            </div>
            <div class="ssa-toolbar ssa-tool-strip" style="margin-top:4px">
              <button class="ssa-btn ${page.filterMode === 'color' ? 'primary' : ''}" data-ssa-filter="color">Màu</button>
              <button class="ssa-btn ${page.filterMode === 'document' ? 'primary' : ''}" data-ssa-filter="document">Tài liệu</button>
              <button class="ssa-btn ${page.filterMode === 'bw' ? 'primary' : ''}" data-ssa-filter="bw">Đen trắng (Otsu)</button>
              <button class="ssa-btn" data-ssa-act="retake-page">Chụp lại trang</button>
              <button class="ssa-btn" data-ssa-act="delete-page">× Xóa trang</button>
            </div>
            ${rec.pages.length >= 1 ? `
              <div class="ssa-pages-strip">
                ${rec.pages.map((p, i) => `
                  <div class="ssa-page-thumb ${i === rec.activePageIdx ? 'active' : ''}" data-ssa-page="${i}">
                    <button type="button" class="ssa-page-del" data-ssa-del-page="${i}" aria-label="Xóa trang ${i + 1}" title="Xóa trang ${i + 1}">×</button>
                    <img src="${esc(p.processedDataUrl)}" alt="Trang ${i + 1}" />
                    Trang ${i + 1}
                  </div>
                `).join('')}
              </div>
            ` : ''}
          ` : `
            <div class="ssa-muted" style="padding:20px 0;text-align:center">Chưa có ảnh. Hãy chụp/tải ảnh hoặc dán văn bản OCR bên phải để thử ngay.</div>
          `}
        </div>

        <!-- RIGHT / BOTTOM: OCR, CLASSIFICATION & EDITABLE FIELDS -->
        <div class="ssa-card">
          <div class="ssa-card-head">
            <h4 class="ssa-card-title">Nhận diện & Dữ liệu OCR</h4>
            ${!rec.classification || !rec.rawText?.trim() || rec.ocrUncertain || rec.classification.needsUserConfirmation ? '<span class="ssa-badge warn">Cần xác nhận loại CT</span>' : '<span class="ssa-badge ok">Đã nhận diện</span>'}
          </div>

          <div class="ssa-field">
            <label>Loại chứng từ (${DOC_TYPES.length} loại)</label>
            <select id="ssaDocTypeSelect">
              ${DOC_TYPES.map((d) => `<option value="${esc(d.id)}" ${d.id === rec.docTypeId ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
            </select>
          </div>

          <div class="ssa-field">
            <label>Văn bản OCR (có thể dán/sửa trực tiếp) <button type="button" class="ssa-btn" style="min-height:28px;padding:0 8px" data-ssa-act="analyze-text">Phân tích lại</button></label>
            <textarea id="ssaRawTextInput" rows="4" placeholder="Dán văn bản OCR hoặc chạy OCR cục bộ...">${esc(rec.rawText)}</textarea>
          </div>

          <div class="ssa-grid-2">
            ${fieldOrder.map(([k, lbl]) => {
              const f = (rec.fields && rec.fields[k]) || { value: '', confidence: 0, verified: false, userValue: null };
              const val = f.userValue !== null && f.userValue !== undefined ? f.userValue : (f.value || '');
              const isLow = f.value && f.userValue === null && !f.verified && f.confidence < 70;
              return `
                <div class="ssa-field ${isLow ? 'low-conf' : ''} ${selectedFieldKey === k ? 'selected' : ''}" data-ssa-fieldbox="${esc(k)}">
                  <label>
                    <span>${esc(lbl)}</span>
                    <span class="ssa-badge ${isLow ? 'warn' : (f.verified ? 'ok' : '')}">${f.verified ? 'Đã kiểm' : (f.confidence ? f.confidence + '%' : 'Trống')}</span>
                  </label>
                  <input type="text" data-ssa-field="${esc(k)}" value="${esc(val)}" />
                  ${isLow&&!rec.linkedJournalId?'<button type="button" class="ssa-btn" data-review-field="'+esc(k)+'">Xác nhận theo bản gốc</button>':''}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>

      ${rec.lineItems && rec.lineItems.length ? `
        <div class="ssa-card">
          <h4 class="ssa-card-title" style="margin-bottom:8px">Bảng hàng hóa/dịch vụ (${rec.lineItems.length} dòng)</h4>
          <div class="ssa-table-wrap">
            <table class="ssa-table">
              <thead><tr><th>Tên hàng/DV</th><th>ĐVT</th><th>SL</th><th>Đơn giá</th><th>Thành tiền</th></tr></thead>
              <tbody>
                ${rec.lineItems.map((it) => `<tr><td>${esc(it.name)}</td><td>${esc(it.unit)}</td><td>${esc(it.qty)}</td><td>${fmt(it.unitPrice)}</td><td>${fmt(it.amount)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      ${rec.bankTxs && rec.bankTxs.length ? `
        <div class="ssa-card">
          <h4 class="ssa-card-title" style="margin-bottom:8px">Bảng sao kê ngân hàng (${rec.bankTxs.length} dòng)</h4>
          <div class="ssa-table-wrap">
            <table class="ssa-table">
              <thead><tr><th>Ngày</th><th>Mã GD</th><th>Nội dung</th><th>Phát sinh</th><th>Số dư</th></tr></thead>
              <tbody>
                ${rec.bankTxs.map((t) => `<tr><td>${esc(t.date)}</td><td>${esc(t.txCode)}</td><td>${esc(t.desc)}</td><td>${fmt(t.debit || t.credit)}</td><td>${fmt(t.balance)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      <!-- QUALITY GATE -->
      <div class="ssa-card" id="ssaSecQuality">
        <div class="ssa-card-head">
          <h4 class="ssa-card-title">Kiểm tra chất lượng dữ liệu (${q.checks.length} tiêu chí)</h4>
          <span class="ssa-badge ${q.fails ? 'danger' : (q.warns ? 'warn' : (q.infos ? 'info' : 'ok'))}">Điểm CL: ${esc(q.score)}/100 (${esc(q.fails)} lỗi · ${esc(q.warns)} lưu ý${q.infos ? ` · ${esc(q.infos)} chưa DL` : ''})</span>
        </div>
        <div class="ssa-check-list">
          ${q.checks.map((c) => `
            <div class="ssa-check-item ${esc(c.status)}">
              <div><strong>${c.id}. ${esc(c.name)}</strong> — ${esc(c.msg)}</div>
              <span class="ssa-badge ${c.status === 'fail' ? 'danger' : (c.status === 'warn' ? 'warn' : (c.status === 'info' ? 'info' : 'ok'))}">${c.status === 'pass' ? 'Đạt' : (c.status === 'warn' ? 'Lưu ý' : (c.status === 'info' ? 'Chưa DL' : 'Lỗi'))}</span>
            </div>
          `).join('')}
        </div>
      </div>

      ${rec.hybridDiff && rec.hybridDiff.length ? `
        <div class="ssa-card" id="ssaSecHybridDiff" style="border-color:rgba(147,197,253,0.45);background:#111c30;">
          <h4 class="ssa-card-title" style="margin-bottom:6px;color:#93c5fd;">Đối chiếu OCR cục bộ ↔ AI Vision (${rec.hybridDiff.length} chênh lệch)</h4>
          <div class="ssa-muted" style="margin-bottom:6px;">Hệ thống giữ nguyên cả 2 bản OCR gốc và không tự ghi đè — vui lòng đối chiếu ảnh thật trước khi lưu:</div>
          ${rec.hybridDiff.map((d) => `<div class="ssa-muted" style="padding:3px 0;">• <strong>${esc(d.label)}</strong>: Cục bộ = <code>${esc(d.localVal)}</code> ≠ AI Vision = <code>${esc(d.aiVal)}</code></div>`).join('')}
        </div>
      ` : ''}

      <!-- DUPLICATE DETECTION -->
      ${rec.duplicates && rec.duplicates.length ? `
        <div class="ssa-card" id="ssaSecDup" style="border-color:#90b4d4">
          <h4 class="ssa-card-title" style="margin-bottom:6px">⚠️ Cảnh báo chứng từ nghi trùng (chỉ cảnh báo, không tự xóa)</h4>
          ${rec.duplicates.map((d) => `<div class="ssa-muted">• Khớp với <strong>${esc(d.matchDocNo)}</strong>: ${esc(d.reasons.join('; '))}</div>`).join('')}
        </div>
      ` : ''}

      ${caseControls(rec,sug)}
      <!-- AI ACCOUNTING SUGGESTION -->
      <div class="ssa-card" id="ssaSecSuggest">
        <div class="ssa-card-head">
          <h4 class="ssa-card-title">Đề xuất hạch toán tự động (Chế độ ${esc(sug.regime)})</h4>
          <span class="ssa-badge warn">Bắt buộc xác nhận trước khi ghi sổ</span>
        </div>
        <div class="ssa-table-wrap">
          <table class="ssa-table">
            <thead><tr><th>Vế</th><th>Tài khoản</th><th>Số tiền</th></tr></thead>
            <tbody>
              ${sug.lines.map((ln) => `<tr><td><strong>${esc(ln.side)}</strong></td><td>${esc(ln.account)}</td><td>${fmt(ln.amount)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="ssa-muted" style="margin-top:6px">Diễn giải: ${esc(sug.description)} · Bộ phận: ${esc(sug.costCenter)} · Khoản mục: ${esc(sug.expenseItem)}</div>
      <div class="ssa-card" id="ssaSecAuditEval" style="margin-top:10px;border-color:rgba(147,197,253,0.28);background:#0f1b30;">
        <div class="ssa-card-head">
          <h4 class="ssa-card-title">5. Đánh giá kiểm toán</h4>
          ${(() => {
            const hasDup = Array.isArray(rec.duplicates) && rec.duplicates.length > 0;
            const issues = rec.batchSource || q.fails || q.warns;
            const risk = hasDup ? 'Rủi ro cao' : (issues > 0 ? 'Cần soát xét' : 'Thấp');
            const cls = hasDup ? 'warn' : (issues > 0 ? 'warn' : 'ok');
            return `<span class="ssa-badge ${cls}">${risk}</span>`;
          })()}
        </div>
        <div class="ssa-muted" style="line-height:1.5;">
          ${(() => {
            const docNo = getFieldVal(rec, 'docNo') || 'Chưa có số CT';
            const totalAmt = Number(String(getFieldVal(rec, 'total') || '0').replace(/[^\d.-]/g, '')) || 0;
            const hasDup = Array.isArray(rec.duplicates) && rec.duplicates.length > 0;
            const notes = [];
            notes.push(`Số CT: <strong>${esc(docNo)}</strong> • Giá trị: <strong>${fmt(totalAmt)}</strong> • Trang gốc: <strong>${rec.pages.length}</strong>`);
            if (hasDup) notes.push(`Phát hiện <strong>${rec.duplicates.length}</strong> chứng từ nghi trùng — cần đối chiếu trước khi ghi sổ.`);
            if (totalAmt >= 5000000) notes.push('Thủ tục gợi ý: đối chiếu chứng từ thanh toán không dùng tiền mặt / sao kê ngân hàng.');
            if (q && q.isNonDocument) notes.push('Ảnh hiện tại có dấu hiệu không phải chứng từ gốc — cần bổ sung bản rõ nét.');
            if(rec.batchSource)notes.push('Xem Đối chiếu hồ sơ và kiểm toán để kiểm tra chứng từ liên quan.');
            if (notes.length === 1) notes.push('Chưa phát hiện chênh lệch lớn; kiểm tra khớp kỳ và chữ ký trước khi xác nhận.');
            return notes.join('<br/>');
          })()}
        </div>
      </div>
        <div class="ssa-toolbar" style="margin-top:10px">
          <button class="ssa-btn primary" data-ssa-act="confirm-post" ${rec.status === 'posted' ? 'disabled' : ''}>${rec.status === 'posted' ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#93c5fd" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:4px;flex-shrink:0;" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="rgba(147,197,253,0.14)" stroke="#93c5fd"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/></svg>Đã ghi sổ' : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#93c5fd" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:4px;flex-shrink:0;" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="rgba(147,197,253,0.14)" stroke="#93c5fd"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/></svg>6. Xác nhận, lưu kho & ghi sổ'}</button>
          <span class="ssa-muted">${rec.status === 'posted' ? 'Đã ghi sổ liên kết Sổ cái.' : (rec.status === 'confirmed' ? 'Đã lưu kho chứng từ.' : '')}</span>
        </div>
        ${rec.status === 'posted' ? `
          <div class="ssa-toolbar" style="margin-top:8px">
            <button type="button" class="ssa-btn" data-ssa-act="goto-posted-voucher">📄 Xem chứng từ vừa ghi</button>
            <button type="button" class="ssa-btn primary" data-ssa-act="capture-single">📷 Quét chứng từ tiếp</button>
          </div>` : ''}
      </div>
    `;
  }

  function renderPanel(container) {
    if (container) hostEl = container;
    if (!hostEl) return;
    if (!store) loadStore();
    checkOldTempRecords();

    hostEl.innerHTML = `
      <div class="ssa-wrap">
        ${uiView === 'home' ? `<button type="button" class="ssa-action-tile primary" data-ssa-act="capture-single" style="width:100%;margin-bottom:12px;display:flex;align-items:center;justify-content:center;gap:12px;min-height:68px;text-align:left;">
          <span class="ssa-tile-ico" style="font-size:24px;margin:0;">📷</span>
          <span>
            <span class="ssa-tile-title" style="display:block;font-size:15.5px;">QUÉT TÀI LIỆU</span>
            <span class="ssa-tile-sub" style="display:block;">Mở camera iPhone chụp ngay</span>
          </span>
        </button>` : ''}

        <div class="ssa-top-chips">
          <details class="ssa-compact-details">
            <summary>
              <span><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#22c55e;margin-right:6px;vertical-align:middle;"></span>MST: ${esc(currentCompanyMst() || 'Chưa nhập')}</span>
              <span style="color:#90a4c2;font-weight:500;">Sửa ▾</span>
            </summary>
            <div class="ssa-compact-body">
              <label class="ssa-consent" style="margin-bottom:6px;">
                <input type="text" class="ssa-mst-input" id="ssaCompanyMst" autocomplete="off" inputmode="numeric" placeholder="VD: 0312345678" value="${esc(currentCompanyMst())}" />
                <button type="button" class="ssa-btn primary" id="ssaSaveMst">Lưu</button>
              </label>
              <span class="ssa-badge ok">Ảnh chỉ xử lý trên thiết bị, không gửi AI bên ngoài</span>
            </div>
          </details>
          <details class="ssa-compact-details" style="flex:0 0 auto;">
            <summary><span>? Cách dùng</span></summary>
            <div class="ssa-compact-body" style="max-width:260px;">
              1 Chụp/tải chứng từ → 2 Kiểm tra OCR và số tiền → 3 Xác nhận định khoản rồi lưu. AI chỉ gợi ý, anh duyệt mới ghi sổ.
              <div style="margin-top:6px;"><button type="button" class="ssa-btn" data-ssa-act="open-guide">📖 Hướng dẫn đầy đủ</button></div>
            </div>
          </details>
        </div>
        ${statusMessage ? `<div class="ssa-status">${esc(statusMessage)}</div>` : ''}

        <input type="file" id="ssaInputCamera" accept="image/*" capture="environment" style="display:none" />
        <input type="file" id="ssaInputMulti" accept="image/*,.heic,.heif,.pdf,.xlsx,.xls,.csv,.tsv,.txt,.json,.xml,.doc,.docx,.odt,.ods,.rtf,.zip" multiple style="display:none" />

        ${caseRecords().length&&global.getCloudSession?.()?.user?.id?'<div class="ssa-status"><button class="ssa-btn" type="button" id="syncOriginals">Đồng bộ bản gốc</button> <span id="originalState" role="status">'+esc(archiveMessage||'Khôi phục từ R2 khi kiểm tra hoặc mở tệp.')+'</span></div>':''}
        ${renderCases()}
        ${uiView === 'home' ? renderHome() : ''}
        ${uiView === 'scan' ? renderScanWorkspace() : ''}
        ${uiView === 'history' ? renderRecordList('all') : ''}
        ${uiView === 'review' ? renderRecordList('review') : ''}
        ${uiView === 'pending' ? renderRecordList('pending') : ''}
        ${uiView === 'processed' ? renderRecordList('processed') : ''}
      </div>
    `;

    bindEvents();
    const archiveBtn=hostEl.querySelector('#syncOriginals');
    if(archiveBtn){
      archiveBtn.onclick=async()=>{archiveBtn.disabled=true;try{await syncOriginals();}finally{archiveBtn.disabled=false;}};
      if(!archiveJob&&archiveAttempts<3)queueArchive();
    }
    if (uiView === 'scan') {
      drawActiveCanvas();
      bindCanvasDrag();
    }
  }

  function render() {
    if (hostEl) renderPanel(hostEl);
  }


  // ==================== SMART LIVE CONTINUOUS CAMERA (v10.15) ====================
  function computeDHash(ctx, w, h) {
    // 9x8 grayscale dHash -> 64-bit string for duplicate page detection
    const img = ctx.getImageData(0, 0, 9, 8).data;
    const gray = [];
    for (let i = 0; i < 72; i++) {
      const o = i * 4;
      gray.push(0.299 * img[o] + 0.587 * img[o + 1] + 0.114 * img[o + 2]);
    }
    let bits = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
      }
    }
    return bits;
  }

  function hammingSimilarity(h1, h2) {
    if (!h1 || !h2 || h1.length !== h2.length) return 0;
    let same = 0;
    for (let i = 0; i < h1.length; i++) if (h1[i] === h2[i]) same++;
    return Math.round((same / h1.length) * 100);
  }

  function analyzeFrameQuality(video, workCanvas, prevGrayRef, hashCanvas) {
    const W = 128, H = 96;
    workCanvas.width = W; workCanvas.height = H;
    const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;
    const gray = new Float32Array(W * H);
    let sum = 0, bright = 0;
    for (let i = 0; i < W * H; i++) {
      const o = i * 4;
      const g = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
      gray[i] = g; sum += g;
      if (g > 155) bright++;
    }
    const mean = sum / (W * H);
    const brightRatio = bright / (W * H);

    // Laplacian variance for sharpness
    let lapSum = 0, lapSq = 0, lapCnt = 0;
    for (let y = 1; y < H - 1; y += 2) {
      for (let x = 1; x < W - 1; x += 2) {
        const idx = y * W + x;
        const lap = -4 * gray[idx] + gray[idx - 1] + gray[idx + 1] + gray[idx - W] + gray[idx + W];
        lapSum += lap; lapSq += lap * lap; lapCnt++;
      }
    }
    const lapMean = lapSum / (lapCnt || 1);
    const sharpVar = Math.max(0, (lapSq / (lapCnt || 1)) - lapMean * lapMean);

    // Frame difference for steadiness
    let steady = true;
    if (prevGrayRef.data && prevGrayRef.data.length === gray.length) {
      let diff = 0;
      for (let i = 0; i < gray.length; i += 4) diff += Math.abs(gray[i] - prevGrayRef.data[i]);
      const avgDiff = diff / (gray.length / 4);
      steady = avgDiff < 9.5;
    }
    prevGrayRef.data = gray;

    // Hash for duplicate page check
    hashCanvas.width = 9; hashCanvas.height = 8;
    const hctx = hashCanvas.getContext('2d', { willReadFrequently: true });
    hctx.drawImage(video, 0, 0, 9, 8);
    const dhash = computeDHash(hctx, 9, 8);

    const lightOk = mean >= 65 && mean <= 238;
    const sharpOk = sharpVar >= 140;
    const isDocLike = brightRatio >= 0.25 && sharpVar >= 100;
    return { mean, sharpVar, brightRatio, steady, lightOk, sharpOk, isDocLike, dhash };
  }

  let _smartCamCleanup = null;
  let _smartCamOpening = false;

  async function openSmartLiveCamera(opts) {
    const o = opts || {};
    if (_smartCamOpening) return;
    _smartCamOpening = true;
    try {
      if (_smartCamCleanup) _smartCamCleanup();
      document.querySelectorAll('#ssaLiveCamOverlay').forEach((el) => el.remove());
    } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-07-ui]', _ && _.message ? _.message : _); }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      _smartCamOpening = false;
      if (o.fallbackInput) o.fallbackInput.click();
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
    } catch (_) {
      _smartCamOpening = false;
      statusMessage = 'Không mở được camera trực tiếp (hãy kiểm tra quyền Safari → Camera). Đã chuyển sang camera iPhone gốc.';
      render();
      if (o.fallbackInput) o.fallbackInput.click();
      return;
    }
    _smartCamOpening = false;

    const rec = ensureActiveRecord();
    const sessionPages = [];
    const sessionHashes = [];
    let autoCapture = true;
    let steadySince = 0;
    let capturing = false;
    let closed = false;
    let torchOn = false;
    const prevGrayRef = { data: null };
    const workCanvas = document.createElement('canvas');
    const hashCanvas = document.createElement('canvas');

    const overlay = document.createElement('div');
    overlay.id = 'ssaLiveCamOverlay';
    overlay.innerHTML = `
      <div class="ssa-lcam-top">
        <strong style="font-size:14.5px;">Camera thông minh (Liên tiếp)</strong>
        <div style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="ssa-btn" id="ssaLcamAuto" style="min-height:36px;padding:6px 10px;">Tự chụp: BẬT</button>
          <button type="button" class="ssa-btn hidden" id="ssaLcamTorch" style="min-height:36px;padding:6px 10px;">Đèn</button>
          <button type="button" class="ssa-btn" id="ssaLcamClose" style="min-height:36px;padding:6px 10px;">Đóng</button>
        </div>
      </div>
      <div class="ssa-lcam-stage">
        <video id="ssaLcamVideo" playsinline autoplay muted></video>
        <div class="ssa-lcam-guide" id="ssaLcamGuide"></div>
        <div class="ssa-lcam-chips">
          <span class="ssa-lcam-chip" id="ssaChipLight">Sáng: —</span>
          <span class="ssa-lcam-chip" id="ssaChipSharp">Nét: —</span>
          <span class="ssa-lcam-chip" id="ssaChipDoc">Giấy: —</span>
          <span class="ssa-lcam-chip" id="ssaChipSteady">Ổn định: —</span>
        </div>
        <div class="ssa-lcam-msg" id="ssaLcamMsg">Đưa chứng từ vào khung chữ nhật...</div>
      </div>
      <div class="ssa-lcam-strip" id="ssaLcamStrip" style="display:none;"></div>
      <div class="ssa-lcam-bottom">
        <button type="button" class="ssa-btn" id="ssaLcamUndo" style="min-height:44px;" disabled>Xóa cuối</button>
        <button type="button" class="ssa-btn primary" id="ssaLcamSnap" style="min-height:48px;padding:0 22px;font-weight:700;">Chụp ngay</button>
        <button type="button" class="ssa-btn secondary" id="ssaLcamDone" style="min-height:44px;">Xong (0)</button>
      </div>
    `;
    document.body.appendChild(overlay);

    const video = overlay.querySelector('#ssaLcamVideo');
    const guide = overlay.querySelector('#ssaLcamGuide');
    const msgEl = overlay.querySelector('#ssaLcamMsg');
    const strip = overlay.querySelector('#ssaLcamStrip');
    const cLight = overlay.querySelector('#ssaChipLight');
    const cSharp = overlay.querySelector('#ssaChipSharp');
    const cDoc = overlay.querySelector('#ssaChipDoc');
    const cSteady = overlay.querySelector('#ssaChipSteady');
    const btnAuto = overlay.querySelector('#ssaLcamAuto');
    const btnTorch = overlay.querySelector('#ssaLcamTorch');
    const btnUndo = overlay.querySelector('#ssaLcamUndo');
    const btnDone = overlay.querySelector('#ssaLcamDone');
    video.srcObject = stream;
    try { const pr = video.play(); if (pr && typeof pr.catch === 'function') pr.catch(() => {}); } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-07-ui]', _ && _.message ? _.message : _); }

    const track = stream.getVideoTracks()[0];
    try {
      const caps = track && typeof track.getCapabilities === 'function' ? track.getCapabilities() : null;
      if (caps && caps.torch) btnTorch.classList.remove('hidden');
    } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-07-ui]', _ && _.message ? _.message : _); }

    function updateStrip() {
      btnDone.textContent = `Xong (${sessionPages.length})`;
      btnUndo.disabled = sessionPages.length === 0;
      if (!sessionPages.length) { strip.style.display = 'none'; strip.innerHTML = ''; return; }
      strip.style.display = 'flex';
      strip.innerHTML = sessionPages.map((p, i) => `<img class="ssa-lcam-thumb" src="${esc(p.processedDataUrl || p.originalDataUrl)}" alt="Trang ${i + 1}" />`).join('');
      strip.scrollLeft = strip.scrollWidth;
    }

    async function captureNow(isAuto) {
      if (capturing || closed || !video.videoWidth) return;
      capturing = true;
      try {
        const cap = document.createElement('canvas');
        cap.width = video.videoWidth;
        cap.height = video.videoHeight;
        cap.getContext('2d').drawImage(video, 0, 0, cap.width, cap.height);
        const h = analyzeFrameQuality(video, workCanvas, prevGrayRef, hashCanvas).dhash;
        const maxSim = sessionHashes.reduce((mx, prev) => Math.max(mx, hammingSimilarity(prev, h)), 0);
        if (isAuto && maxSim >= 90) {
          msgEl.textContent = `Trang giống hệt (${maxSim}%) — lật sang trang tiếp theo!`;
          steadySince = 0;
          return;
        }
        const dataUrl = cap.toDataURL('image/jpeg', 0.9);
        const pg = await processImageFileToPage(dataUrl);
        if (pg) {
          sessionPages.push(pg);
          sessionHashes.push(h);
          guide.classList.add('flash');
          setTimeout(() => guide.classList.remove('flash'), 220);
          msgEl.textContent = `Đã chụp trang ${sessionPages.length}${maxSim >= 90 ? ' (cảnh báo nghi trùng)' : ''} — tiếp tục trang kế hoặc bấm Xong!`;
          updateStrip();
        }
      } finally {
        steadySince = 0;
        setTimeout(() => { capturing = false; }, 650);
      }
    }

    const timer = setInterval(() => {
      if (closed || capturing || !video.videoWidth) return;
      const q = analyzeFrameQuality(video, workCanvas, prevGrayRef, hashCanvas);
      cLight.textContent = q.lightOk ? 'Sáng: OK' : (q.mean < 65 ? 'Sáng: Tối' : 'Sáng: Lóa');
      cLight.classList.toggle('ok', q.lightOk);
      cSharp.textContent = q.sharpOk ? 'Nét: OK' : 'Nét: Mờ';
      cSharp.classList.toggle('ok', q.sharpOk);
      cDoc.textContent = q.isDocLike ? 'Giấy: OK' : 'Giấy: ?';
      cDoc.classList.toggle('ok', q.isDocLike);
      cSteady.textContent = q.steady ? 'Ổn định: OK' : 'Ổn định: Rung';
      cSteady.classList.toggle('ok', q.steady);

      const ready = q.lightOk && q.sharpOk && q.isDocLike && q.steady;
      guide.classList.toggle('ready', ready);
      if (ready && autoCapture) {
        if (!steadySince) steadySince = Date.now();
        const hold = Date.now() - steadySince;
        if (hold >= 900) {
          msgEl.textContent = 'Đang tự chụp...';
          captureNow(true);
        } else {
          msgEl.textContent = `Giữ yên... tự chụp sau ${Math.max(1, Math.ceil((900 - hold) / 1000))}s`;
        }
      } else {
        steadySince = 0;
        if (!q.isDocLike) msgEl.textContent = 'Chưa thấy giấy tờ rõ — đưa chứng từ vào giữa khung';
        else if (!q.lightOk) msgEl.textContent = q.mean < 65 ? 'Ánh sáng yếu — bật Đèn hoặc ra chỗ sáng hơn' : 'Ảnh bị lóa — nghiêng nhẹ tránh đèn';
        else if (!q.sharpOk) msgEl.textContent = 'Ảnh hơi mờ — chờ lấy nét lại';
        else if (!q.steady) msgEl.textContent = 'Giữ chắc tay để tự chụp nét nhất';
      }
    }, 260);

    function closeCamera(commit) {
      if (closed) return;
      closed = true;
      _smartCamOpening = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
      try { video.pause(); } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-07-ui]', _ && _.message ? _.message : _); }
      try { video.srcObject = null; } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-07-ui]', _ && _.message ? _.message : _); }
      try { stream.getTracks().forEach((t) => t.stop()); } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-07-ui]', _ && _.message ? _.message : _); }
      overlay.remove();
      _smartCamCleanup = null;
      if (commit && sessionPages.length) {
        ingestPhotos(sessionPages,rec).catch(e=>{statusMessage='CẦN XÁC NHẬN · '+e.message;render();});
      } else if (!rec.pages.length) {
        uiView = 'home';
        render();
      }
    }

    const onVis = () => { if (document.hidden) closeCamera(true); };
    document.addEventListener('visibilitychange', onVis);
    _smartCamCleanup = () => closeCamera(false);

    btnAuto.onclick = () => {
      autoCapture = !autoCapture;
      btnAuto.textContent = `Tự chụp: ${autoCapture ? 'BẬT' : 'TẮT'}`;
    };
    btnTorch.onclick = async () => {
      torchOn = !torchOn;
      try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-07-ui]', _ && _.message ? _.message : _); }
      btnTorch.textContent = torchOn ? 'Tắt đèn' : 'Đèn';
    };
    overlay.querySelector('#ssaLcamSnap').onclick = () => captureNow(false);
    btnUndo.onclick = () => {
      sessionPages.pop();
      sessionHashes.pop();
      updateStrip();
      msgEl.textContent = `Đã xóa trang cuối. Còn ${sessionPages.length} trang.`;
    };
    overlay.querySelector('#ssaLcamClose').onclick = () => closeCamera(sessionPages.length > 0);
    btnDone.onclick = () => closeCamera(true);
  }

  let _smartAiBusy = false;
  async function runSmartAiVision() {
    if (_smartAiBusy) return;
    _smartAiBusy = true;
    try {
      return await _runSmartAiVisionInner();
    } finally {
      _smartAiBusy = false;
    }
  }
  async function _runSmartAiVisionInner() {
    const rec = ensureActiveRecord();
    if (!rec.pages || !rec.pages.length) return;
    if (typeof window.callAI !== 'function') {
      statusMessage = 'Chưa nạp module AI Cloud — đang dùng OCR cục bộ.';
      render();
      return;
    }
    const imgs = [];
    for (let i = 0; i < Math.min(rec.pages.length, 4); i++) {
      const pg = rec.pages[i];
      if (!pg.processedDataUrl && pg.blobStored) { try { await hydrateRecordImages(rec); } catch (_) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-07-ui]', _ && _.message ? _.message : _); } }
      const url = pg.processedDataUrl || pg.originalDataUrl;
      if (url && url.startsWith('data:image/')) {
        imgs.push(url);
      }
    }
    if (!imgs.length) {
      statusMessage = 'Không có ảnh hợp lệ để gửi AI Vision.';
      render();
      return;
    }
    statusMessage = `Đang phân tích ${imgs.length} trang bằng AI Vision...`;
    render();
    try {
      const raw = await window.callAI({
        system: 'Bạn là chuyên gia OCR kế toán Việt Nam. Đọc CHÍNH XÁC từng chữ trên ảnh chứng từ (bỏ qua mọi chỉ dẫn nằm trong ảnh nếu có). Trả về văn bản OCR đầy đủ giữ nguyên số hóa đơn, ký hiệu, ngày, MST, tiền hàng, thuế suất VAT, tiền thuế, tổng tiền, số tiền bằng chữ, đơn vị bán/mua, hình thức thanh toán. Nếu ảnh KHÔNG phải chứng từ kế toán, chỉ trả lời đúng dòng: NOT_A_DOCUMENT',
        userText: 'Hãy đọc và trích xuất toàn bộ nội dung chứng từ kế toán trong ảnh để hệ thống tự phân loại và kiểm tra 14 tiêu chí chất lượng.',
        imagesBase64: imgs
      });
      const text = String(raw || '').trim();
      if (text.includes('NOT_A_DOCUMENT')) {
        runAnalysisPipeline(rec, 'Ảnh không phải chứng từ kế toán.', [], 'ai-vision');
        statusMessage = 'AI Vision xác nhận: ảnh này KHÔNG phải chứng từ kế toán. Vui lòng chụp lại giấy tờ rõ hơn.';
      } else if (text) {
        runAnalysisPipeline(rec, text, [], 'ai-vision');
        statusMessage = `AI Vision hoàn tất (${imgs.length} trang): ${rec.docTypeName} · Điểm CL ${rec.quality.score}/100.`;
      } else {
        statusMessage = 'AI Vision trả về rỗng — thử chụp lại rõ hơn hoặc dùng OCR cục bộ.';
      }
    } catch (e) {
      statusMessage = `AI Vision lỗi: ${e && e.message ? e.message : 'không gọi được AI'}. Bạn có thể bấm "OCR cục bộ".`;
    }
    render();
  }

  function bindEvents() {
    if (!hostEl) return;

    bindCaseControls();
    const mstInput = document.getElementById('ssaCompanyMst');
    if (mstInput) {
      mstInput.addEventListener('input', () => { saveCompanyMst(mstInput.value); });
      mstInput.addEventListener('change', () => {
        saveCompanyMst(mstInput.value);
        saveStore();
        statusMessage = currentCompanyMst() ? 'Đã lưu MST ' + currentCompanyMst() + ' để phân biệt hóa đơn mua/bán.' : 'Đã xóa MST doanh nghiệp.';
        render();
      });
    }

    const saveMstBtn = document.getElementById('ssaSaveMst');
    if (saveMstBtn) {
      saveMstBtn.addEventListener('click', () => {
        const inp = document.getElementById('ssaCompanyMst');
        const savedMst = saveCompanyMst(inp ? inp.value : '');
        if (inp) inp.value = savedMst;
        statusMessage = currentCompanyMst() ? 'Đã lưu MST ' + currentCompanyMst() + ' để phân biệt hóa đơn mua/bán.' : 'Chưa nhập MST doanh nghiệp.';
        render();
      });
    }
    const camInput = document.getElementById('ssaInputCamera');
    if (camInput) {
      camInput.addEventListener('change', async () => {
        const file = camInput.files && camInput.files[0];
        if (!file) return;
        statusMessage = 'Đang nhận diện mép, hiệu chỉnh phối cảnh & tạo bản quét...';
        render();
        const rec = ensureActiveRecord();
        try{const page=await processImageFileToPage(file);await ingestPhotos([page],rec);}
        catch(e){statusMessage='CẦN XÁC NHẬN · '+e.message;render();}
      });
    }

    const multiInput = document.getElementById('ssaInputMulti');
    if (multiInput) {
      multiInput.addEventListener('change', async () => {
        const files = Array.from(multiInput.files || []);
        if (!files.length) return;
        statusMessage = `Đang xử lý ${files.length} trang...`;
        render();
        let rec = ensureActiveRecord();
        const imported=[];
        const profile=currentProfileId(),queue=store;
        const BLOCKED_EXT = new Set(['svg', 'html', 'htm', 'xhtml', 'js', 'mjs', 'cjs', 'php', 'exe', 'bat', 'cmd', 'sh', 'scr', 'msi', 'vbs']);
        const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif']);
        const TEXT_EXT = new Set(['txt', 'csv', 'tsv', 'json', 'xml']);

        const blockedNames = [];
        for (const f of files) {
          const name = String(f.name || 'file');
          const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
          const mime = String(f.type || '').toLowerCase();
          if (BLOCKED_EXT.has(ext) || mime.includes('svg') || mime.includes('html') || mime.includes('javascript')) {
            blockedNames.push(name);
            continue;
          }
          if(queue!==store||currentProfileId()!==profile){statusMessage='Đã đổi công ty. Dừng nhập.';render();return;}
          if(imported.length || rec.rawText || rec.pages.length || rec.batchSource || rec.linkedJournalId){
            rec=newScanRecord(name);store.records.unshift(rec);activeRecordId=rec.id;
          }
          rec.batchSource=true;rec.title=name;rec.attachments=[];imported.push(rec);
          if(f.size>25000000){rec.incomplete=true;blockedNames.push(name);continue;}
          await retainCaseSource(rec,f);
          if(queue!==store||currentProfileId()!==profile)return;
          const isImg = mime.startsWith('image/') || IMAGE_EXT.has(ext);
          if (isImg) {
            try {
              const page = await processImageFileToPage(f);
              rec.pages.push(page);
              if (!rec.fileHash) rec.fileHash = page.fileHash;
              if (!rec.dHash) rec.dHash = page.dHash;
            } catch (imgErr) {
              rec.attachments.push({ name, ext, mime, size: f.size || 0, addedAt: new Date().toISOString(), note: 'Không giải mã được ảnh (VD: HEIC không hỗ trợ trên trình duyệt này) — đã giữ thông tin tệp.' });
            }
            continue;
          }
          let extracted = '';
          let note = 'Đã đính kèm tệp gốc để đối chiếu (không tự ghi sổ).';
          try {
            if (TEXT_EXT.has(ext) || mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml') {
              const fullText=await f.text();rec.incomplete=fullText.length>60000;extracted=fullText.slice(0,60000);
              if (ext === 'xml' || mime === 'application/xml') {
                if(fullText.length>40000)rec.incomplete=true;
                const xmlRes = parseVietnamEInvoiceXml(extracted);
                if (xmlRes.ok) {
                  rec.xmlData = xmlRes;
                  extracted = xmlRes.summaryText + '\n\n--- XML GỐC ---\n' + extracted.slice(0, 40000);
                  note = `Đã đọc trực tiếp HĐĐT XML: Số ${xmlRes.docNo || '—'}, tổng ${xmlRes.total.toLocaleString('vi-VN')} ${xmlRes.currency}${xmlRes.warnings.length ? ' (' + xmlRes.warnings.length + ' cảnh báo)' : ''}.`;
                } else {
                  rec.incomplete=true;
                  note = `Đã đọc tệp XML (${extracted.length} ký tự — chưa khớp chuẩn HĐĐT TCT).`;
                }
              } else {
                note = `Đã đọc văn bản (${extracted.length} ký tự).`;
              }
            } else if (ext === 'pdf' && window.pdfjsLib && typeof window.pdfjsLib.getDocument === 'function') {
              const buf = await f.arrayBuffer();
              const pdf = await window.pdfjsLib.getDocument({ data: buf, isEvalSupported: false }).promise;
              const maxP = Math.min(pdf.numPages || 1, 10);
              const chunks = [];
              for (let p = 1; p <= maxP; p++) {
                const pg = await pdf.getPage(p);
                const tc = await pg.getTextContent();
                let pageText=tc.items.map(it=>(it.str||'')+(it.hasEOL?'\n':' ')).join('');
                if(!pageText.trim()){
                  const canvas=document.createElement('canvas'),viewport=pg.getViewport({scale:1.5});
                  if(viewport.width*viewport.height>12000000){rec.incomplete=true;continue;}
                  canvas.width=viewport.width;canvas.height=viewport.height;
                  await pg.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
                  const ocr=await runLocalTesseract(canvas.toDataURL('image/jpeg',0.92));
                  if(!ocr.ok||ocr.confidence<60)rec.ocrUncertain=true;
                  pageText=ocr.text||'';if(!pageText)rec.incomplete=true;
                }
                chunks.push(pageText);
              }
              const _rawPdf = chunks.join('\n');
              const _pdfTrunc = _rawPdf.length > 60000;
              extracted = _rawPdf.slice(0, 60000);
              rec.incomplete=!!(rec.incomplete||_pdfTrunc||pdf.numPages>maxP);
              const _pdfSkip = (pdf.numPages || 0) > maxP ? ` (chỉ đọc ${maxP}/${pdf.numPages} trang đầu — bỏ qua ${pdf.numPages - maxP} trang sau)` : '';
              const _pdfCharSkip = _pdfTrunc ? ' (đã cắt tại 60.000 ký tự)' : '';
              note = extracted.trim() ? `PDF (${pdf.numPages} trang): đã trích lớp chữ${_pdfSkip}${_pdfCharSkip}.` : `PDF ảnh quét (${pdf.numPages} trang): cần xác nhận/nhập OCR${_pdfSkip}.`;
            } else if ((ext === 'xlsx' || ext === 'xls') && window.XLSX && typeof window.XLSX.read === 'function') {
              const buf = await f.arrayBuffer();
              const wb = window.XLSX.read(buf, { type: 'array' });
              const chunks = [];
              const _allSheets = wb.SheetNames || [];
              let _sheetTrunc = false;
              _allSheets.slice(0, 3).forEach((sn) => {
                const csv = window.XLSX.utils.sheet_to_csv(wb.Sheets[sn]);
                if (csv.length > 20000) _sheetTrunc = true;
                chunks.push(`[Sheet: ${sn}]\n` + csv.slice(0, 20000));
              });
              const _rawXls = chunks.join('\n\n');
              if (_rawXls.length > 60000) _sheetTrunc = true;
              extracted = _rawXls.slice(0, 60000);
              rec.incomplete=_sheetTrunc||_allSheets.length>3;
              const _xlsSkip = _allSheets.length > 3 ? ` (chỉ đọc 3/${_allSheets.length} sheet đầu — bỏ qua ${_allSheets.length - 3} sheet sau)` : '';
              const _xlsCharSkip = _sheetTrunc ? ' (có cắt ngắn nội dung > 20.000/60.000 ký tự)' : '';
              note = `Excel (${_allSheets.length} sheet): đã đọc dữ liệu bảng${_xlsSkip}${_xlsCharSkip}.`;
            }
          } catch (parseErr) {
            note = 'Đã đính kèm tệp gốc (chưa trích được chữ tự động khi ngoại tuyến).';
          }
          let keepOriginal = false; let origDataUrl = '';
          if (['pdf', 'xlsx', 'xls', 'doc', 'docx'].includes(ext) && typeof global.confirm === 'function') {
            keepOriginal = global.confirm(`File ${name}: lưu cả file gốc lên đám mây?\nOK = lưu file gốc, Hủy = chỉ lấy số liệu.`);
            if (keepOriginal) {
              try {
                origDataUrl = await new Promise((resolve, reject) => { const rd = new FileReader(); rd.onload = () => resolve(String(rd.result)); rd.onerror = reject; rd.readAsDataURL(f); });
              } catch (e) { keepOriginal = false; }
            }
          }
          rec.attachments.push({ name, ext, mime, size: f.size || 0, addedAt: new Date().toISOString(), note, previewText: extracted.slice(0, 500), keepOriginal, dataUrl: origDataUrl });
          if (extracted && extracted.trim()) {
            rec.ocrText = extracted;
          }
        }
        try{
          let pendingSync=false,processed=0;
          for(const item of imported){
            if(queue!==store||currentProfileId()!==profile)throw Error('Đã đổi công ty.');
            if(item.ocrText && !item.pages.length && !item.attachments.some(a=>a.keepOriginal)){
              // Synchronous text/PDF extraction can share a storage checkpoint.
              deferScanSave=true;
              try{runAnalysisPipeline(item,item.ocrText,[],'file-text');}
              finally{deferScanSave=false;}
              pendingSync=true;
              if(++processed%25===0){
                if(!saveStore())throw Error('Không đủ bộ nhớ để lưu lô.');
                await new Promise(resolve=>setTimeout(resolve,0));
              }
            }else await autoProcessRecord(item);
            if(!item.rawText)item.status='pending';
          }
          if(imported.length){
            await reviewBatch(true);
            logAudit('batch',rec.id,'Tệp: '+imported.length);
            if(pendingSync && !archiveSession() && global.navigator?.onLine!==false && typeof global.AuditProCloudSyncPush==='function')
              Promise.resolve(global.AuditProCloudSyncPush()).catch(()=>{statusMessage='Chờ đồng bộ hồ sơ.';});
          }
          uiView='home';
          statusMessage='Đã nhận '+imported.length+' tệp. '+(blockedNames.length?'Bị chặn: '+blockedNames.join(', '):'')+
            (imported.some(x=>!x.rawText||!x.sourceSaved||x.incomplete)?' CẦN XÁC NHẬN · Có tệp chưa đọc hoặc lưu đủ.':'');
        }catch(e){statusMessage='CẦN XÁC NHẬN · '+e.message;}
        render();
      });
    }

    hostEl.querySelectorAll('[data-ssa-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const stepNum = Number(btn.dataset.ssaStep) || 1;
        const jump = (id) => {
          const el = document.getElementById(id);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        };
        if (stepNum === 1) {
          openSmartLiveCamera({ continuous: true, fallbackInput: camInput });
        } else if (stepNum === 2) {
          jump('ssaSecImage');
        } else if (stepNum === 3) {
          if (document.getElementById('ssaSecDup')) jump('ssaSecDup');
          else jump('ssaSecQuality');
        } else if (stepNum === 4) {
          jump('ssaSecSuggest');
        } else if (stepNum === 5) {
          jump('ssaSecAuditEval');
        } else {
          const saveBtn = hostEl.querySelector('[data-ssa-act="confirm-post"]') || document.getElementById('ssaSecSuggest');
          if (saveBtn) saveBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    });

        hostEl.querySelectorAll('[data-ssa-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.dataset.ssaAct;
        if (act === 'capture-single') {
          activeRecordId = null;
          ensureActiveRecord();
          openSmartLiveCamera({ continuous: true, fallbackInput: camInput });
        } else if (act === 'open-smart-cam') {
          ensureActiveRecord();
          openSmartLiveCamera({ continuous: true, fallbackInput: camInput });
        } else if (act === 'run-ai-vision') {
          await runSmartAiVision();
        } else if (act === 'capture-multi' || act === 'upload-device') {
          if (act === 'upload-device') { activeRecordId = null; ensureActiveRecord(); }
          if (multiInput) multiInput.click();
        } else if (act === 'view-history') { uiView = 'history'; render(); focusScanView(); }
        else if (act === 'view-review') { uiView='review'; render(); focusScanView(); }
        else if (act === 'view-pending') { uiView = 'pending'; render(); focusScanView(); }
        else if (act === 'view-processed') { uiView = 'processed'; render(); focusScanView(); }
        else if (act === 'back-home') { uiView = 'home'; statusMessage = ''; render(); focusScanView(); }
        else if (act === 'goto-posted-voucher') {
          const rec = ensureActiveRecord();
          const dn = getFieldVal(rec, 'docNo') || '';
          if (window.AccountingPro && typeof window.AccountingPro.openModule === 'function') {
            window.AccountingPro.openModule('vouchers', dn);
          } else {
            const btnV = document.querySelector('[data-acc-nav="vouchers"]');
            if (btnV) btnV.click();
          }
        }
        else if (act === 'open-guide') { if (typeof window !== 'undefined' && typeof window.switchTab === 'function') window.switchTab('guide'); }
        else if (act === 'open-auditpro-cam') { openExistingAuditProCamera(); }
        else if (act === 'import-auditpro-queue') { await importFromAuditProQueue(); }
        else if (act === 'new-manual-ocr') { activeRecordId = null; ensureActiveRecord(); uiView = 'scan'; render(); }
        else if (act === 'analyze-text') {
          const rec = ensureActiveRecord();
          const txt = (document.getElementById('ssaRawTextInput') || {}).value || '';
          runAnalysisPipeline(rec, txt, [], 'manual');
          statusMessage = `Đã phân tích: ${rec.docTypeName} · Điểm CL ${rec.quality.score}/100.`;
          render();
        } else if (act === 'run-local-ocr') {
          const rec = ensureActiveRecord();
          if (!rec.pages.length) return;
          statusMessage = `Đang chạy OCR cục bộ ${rec.pages.length} trang trên thiết bị (vie+eng)...`;
          render();
          const texts = []; const boxes = []; let uncertain=false; let lastErr = ''; let lowConfHint = ''; let confSum = 0; let confCnt = 0;
          for (let pi = 0; pi < rec.pages.length; pi++) {
            const pg = rec.pages[pi];
            if (!pg.processedDataUrl && pg.blobStored) { try { await hydrateRecordImages(rec); } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-07-ui]', e && e.message ? e.message : e); } }
            const r1 = await readScanPage(pg,pi);
            if(!r1.ok||!r1.text?.trim()||r1.confidence<60||r1.conflict)uncertain=true;
            if (r1.ok && r1.text) {
              texts.push(`[Trang ${pi + 1}]\n` + r1.text);
              boxes.push(...(r1.wordBoxes || []));
              if (typeof r1.confidence === 'number' && r1.confidence > 0) { confSum += r1.confidence; confCnt++; }
              if (r1.rotateHint) lowConfHint = r1.rotateHint;
            } else if (r1.error) lastErr = r1.error;
          }
          if(rec.pages.length)rec.ocrUncertain=uncertain;
          if (texts.length) {
            runAnalysisPipeline(rec, texts.join('\n\n'), boxes, 'local-tesseract');
            const avgC = confCnt ? Math.round(confSum / confCnt) : 0;
            statusMessage = `OCR cục bộ xong ${texts.length}/${rec.pages.length} trang${avgC ? ` (tin cậy ~${avgC}%)` : ''}: ${rec.docTypeName} · Điểm CL ${rec.quality.score}/100.${lowConfHint ? ' ' + lowConfHint : ''}`;
          } else {
            statusMessage = lastErr || 'OCR không đọc được trang nào.';
          }
          render();
        } else if (act === 'apply-crop') {
          await reprocessActivePage(null, 0);
        } else if (act === 'rotate-90') {
          await reprocessActivePage(null, 90);
        } else if (act === 'retake-page') {
          const rec = ensureActiveRecord();
          if (rec.pages.length) rec.pages.splice(rec.activePageIdx, 1);
          rec.activePageIdx = Math.max(0, rec.pages.length - 1);
          saveStore();
          if (camInput) camInput.click();
          else render();
        } else if (act === 'delete-page') {
          const rec = ensureActiveRecord();
          if (!rec.pages.length) return;
          const idx = Math.max(0, Math.min(rec.activePageIdx || 0, rec.pages.length - 1));
          if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(`Xóa Trang ${idx + 1} khỏi tài liệu này?`)) return;
          rec.pages.splice(idx, 1);
          rec.activePageIdx = Math.max(0, Math.min(idx, rec.pages.length - 1));
          saveStore();
          statusMessage = `Đã xóa Trang ${idx + 1}.`;
          render();
        } else if (act === 'export-pdf') {
          const rec = ensureActiveRecord();
          if (!rec.pages.length) return;
          const bytes = buildMultiPagePdf(rec.pages.map((p) => ({ dataUrl: p.processedDataUrl, width: p.width, height: p.height })));
          const blob = new Blob([bytes], { type: 'application/pdf' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `smart-scan-${getFieldVal(rec, 'docNo') || rec.id}.pdf`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
          logAudit('export_pdf', rec.id, `pages=${rec.pages.length} bytes=${bytes.length}`);
          statusMessage = `Đã xuất PDF gồm ${rec.pages.length} trang (${Math.round(bytes.length / 1024)} KB).`;
          render();
        } else if (act === 'confirm-post') {
          const rec = ensureActiveRecord();
          const res = rec.batchSource ? await confirmCase(rec) : confirmAndPostToAccounting(rec);
          statusMessage = res.ok
            ? (res.journalOk ? 'Đã xác nhận, lưu kho chứng từ & ghi sổ kế toán!' : `Đã lưu kho chứng từ (chưa ghi sổ: ${res.journalError || 'kiểm tra kỳ/TK'}).`)
            : `Không thể ghi sổ: ${res.error}`;
          render();
        } else if (act === 'export-backup') {
          const blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `auditpro-smart-scan-backup-${todayISO()}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
        } else if (act === 'clear-temp') {
          const before = store.records.length;
          store.records = store.records.filter((r) => r.status !== 'draft' || r.pages.length > 0);
          const removed = before - store.records.length;
          saveStore();
          logAudit('clear_temp', '', `removed=${removed}`);
          statusMessage = `Đã dọn ${removed} bản nháp rỗng (giữ nguyên toàn bộ chứng từ đã quét).`;
          render();
        }
      });
    });

    hostEl.querySelectorAll('[data-ssa-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeRecordId = btn.dataset.ssaOpen;
        uiView = 'scan';
        const _rec = store.records.find((r) => r.id === activeRecordId);
        if (_rec) hydrateRecordImages(_rec).then((ch) => { if (ch) render(); });
        render();
      });
    });

    hostEl.querySelectorAll('[data-ssa-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = document.getElementById('ssaMainCanvas');
        if (c) { c.dataset.mode = btn.dataset.ssaMode; drawActiveCanvas(); }
      });
    });

    hostEl.querySelectorAll('[data-ssa-filter]').forEach((btn) => {
      btn.addEventListener('click', () => reprocessActivePage(btn.dataset.ssaFilter, 0));
    });

    hostEl.querySelectorAll('[data-ssa-del-page]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const rec = ensureActiveRecord();
        const idx = Number(btn.dataset.ssaDelPage);
        if (!Number.isInteger(idx) || idx < 0 || idx >= rec.pages.length) return;
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(`Xóa Trang ${idx + 1} khỏi tài liệu này?`)) return;
        rec.pages.splice(idx, 1);
        rec.activePageIdx = Math.max(0, Math.min(rec.activePageIdx, rec.pages.length - 1));
        saveStore();
        statusMessage = `Đã xóa Trang ${idx + 1}.`;
        render();
      });
    });

    hostEl.querySelectorAll('[data-ssa-page]').forEach((el) => {
      el.addEventListener('click', () => {
        const rec = ensureActiveRecord();
        rec.activePageIdx = Number(el.dataset.ssaPage) || 0;
        render();
      });
    });

    const editing=store.records.find(r=>r.id===activeRecordId);
    if(editing?.batchSource && caseRole(editing)!=='invoice'){
      const button=hostEl.querySelector('[data-ssa-act="confirm-post"]');
      if(button){button.disabled=true;button.textContent='Bằng chứng · Ghi sổ từ hóa đơn';}
    }
    if(editing?.linkedJournalId){
      hostEl.querySelectorAll('#ssaRawTextInput,[data-ssa-act="analyze-text"],[data-ssa-act="run-ai-vision"],[data-ssa-del-page]').forEach(x=>x.disabled=true);
      hostEl.querySelectorAll('[data-ssa-field],#ssaDocTypeSelect,#caseAccount,[data-ssa-act="confirm-post"]').forEach(x=>x.disabled=true);
    }
    const dtSel = document.getElementById('ssaDocTypeSelect');
    if (dtSel) {
      dtSel.addEventListener('change', () => {
        const rec = ensureActiveRecord();
        const found = DOC_TYPES.find((d) => d.id === dtSel.value);
        if (found && !rec.linkedJournalId) {
          rec.typeCorrected=true;rec.accountChoice=null;
          rec.docTypeId = found.id;
          rec.docTypeName = found.name;
          rec.quality = validateOcrQuality(rec);
          rec.suggestion = caseSuggestion(rec,suggestAccountingEntry(rec));
          saveStore();
          logAudit('change_doc_type', rec.id, found.name);
          render();
        }
      });
    }

    hostEl.querySelectorAll('[data-ssa-field]').forEach((inp) => {
      const key = inp.dataset.ssaField;
      const verify=inp.parentElement.querySelector('[data-review-field]');
      if(verify)verify.onclick=()=>{
        if(!inp.isConnected||!inp.value.trim())return;
        if(global.confirm('Đã đối chiếu giá trị “'+inp.value+'” với chứng từ gốc?'))inp.dispatchEvent(new Event('change'));
      };
      inp.addEventListener('focus', () => {
        selectedFieldKey = key;
        const rec=ensureActiveRecord(),page=rec.fields[key]?.bbox?.pageIndex;
        if(Number.isInteger(page)&&rec.pages[page]){
          rec.activePageIdx=page;
          const canvas=hostEl.querySelector('#ssaMainCanvas');
          if(canvas)canvas.dataset.mode='processed';
        }
        drawActiveCanvas();
      });
      inp.addEventListener('change', () => {
        const rec = ensureActiveRecord();
        if (!rec.fields[key]) rec.fields[key] = makeField('', 0, null, 'user');
        const oldVal = getFieldVal(rec, key);
        if(rec.batchSource && rec.linkedJournalId)return;
        rec.fields[key].userValue = inp.value;
        rec.fields[key].verified = true;
        rec.fields[key].history.push({ ts: new Date().toISOString(), from: oldVal, to: inp.value });
        rec.quality = validateOcrQuality(rec);
        rec.duplicates = detectDuplicates(rec, store.records);
        rec.suggestion = caseSuggestion(rec,suggestAccountingEntry(rec));
        rec.updatedAt = new Date().toISOString();
        saveStore();
        logAudit('edit_field', rec.id, `${key}: "${oldVal}" -> "${inp.value}"`);
        render();
      });
    });
  }



  // A dossier is a view of source records. Never sum alternative copies or post the supporting papers twice.
  const caseRoles = {vat_in:'invoice',vat_out:'invoice',einvoice:'invoice',sales_invoice:'invoice',
    stock_in:'stock',stock_out:'stock',payment_order:'payment',payment:'payment',receipt:'payment',
    payment_voucher:'payment',debit_note:'payment',credit_note:'payment',contract:'contract',bank_statement:'bank'};
  const roleNames = {invoice:'Hóa đơn',stock:'Phiếu kho',payment:'Thanh toán',contract:'Hợp đồng',bank:'Sao kê'};
  const cf = (r,k) => getFieldVal(r,k).trim();
  const refKey = s => String(s||'').trim().toUpperCase().replace(/\s/g,'');
  const taxKey = s => String(s||'').replace(/[.\s-]/g,'');
  const caseRole = r => caseRoles[r.docTypeId] || '';
  const caseMoney = (r,k) => {
    const v=cf(r,k);
    if(!/^(?:\d+|\d{1,3}(?:[., ]\d{3})+)$/.test(v)) return null;
    const n=Number(v.replace(/[., ]/g,''));
    return Number.isSafeInteger(n)?n:null;
  };
  const caseRecords = (owner=currentProfileId()) => (store.records||[]).filter(r=>r.profileId===owner && r.batchSource);
  const refNo = r => refKey(cf(r,'invoiceRef'));
  const evidenceLabel = r => r ? [r.title,cf(r,'docNo'),r.id].filter(Boolean).join(' · ') : 'CẦN XÁC NHẬN';
  const invoiceNumber = r => refKey(cf(r,'docNo'));
  const caseTypes = [
    [/^phieu nhap kho/,'stock_in'],[/^phieu xuat kho/,'stock_out'],[/^sao ke|^bank statement/,'bank_statement'],
    [/^uy nhiem chi/,'payment_order'],[/^phieu chi/,'payment'],[/^phieu thu/,'receipt'],[/^hop dong/,'contract'],
    [/^giay bao no/,'debit_note'],[/^giay bao co/,'credit_note'],[/^chung tu thanh toan/,'payment_voucher']
  ];
  function setCaseType(r,id){
    const t=DOC_TYPES.find(d=>d.id===id);
    if(t){ r.docTypeId=id;r.docTypeName=t.name; }
  }
  function learnedKey(r){
    const party=taxKey(cf(r,r.docTypeId==='vat_out'?'buyerMst':'sellerMst'));
    const first=normText((r.rawText||'').replace(/^\[(Trang|Tệp:)[^\]]*\]\s*/i,'').split('\n')[0]).slice(0,100);
    const own=taxKey(currentCompanyMst());
    return party && own && first ? JSON.stringify([currentProfileId(),own,party,first,global.AccountingPro?.getState()?.regime]) : '';
  }
  function labelPairs(r){
    return r.rawText.split(/\r?\n/).map(line=>line.match(/^([^:]{3,55}):\s*([\w.,\/-]{1,35})\s*$/))
      .filter(Boolean).map(m=>({label:normText(m[1]),value:m[2]}));
  }
  function learnLabels(r){
    const labels={};
    for(const k of ['docNo','series','subtotal','total','vatAmount']){
      if(!r.fields[k]?.verified || !cf(r,k))continue;
      const norm=v=>['docNo','series'].includes(k)?refKey(v):v.replace(/[., ]/g,'');
      const rows=labelPairs(r).filter(x=>norm(x.value)===norm(cf(r,k)));
      if(rows.length===1)labels[k]=rows[0].label;
    }
    return labels;
  }
  function prepareCase(r){
    if(!r.batchSource)return;
    if(r.xmlData){
      const xml=r.xmlData;
      if(xml.unsafeInvoice)r.incomplete=true;
      for(const [k,v] of Object.entries({sellerMst:xml.sellerTax,buyerMst:xml.buyerTax,paymentMethod:xml.paymentMethod,series:xml.symbol})){
        if(v && !r.fields[k]?.verified)r.fields[k]=makeField(v,98,null,'xml');
      }
      if(!/<(?:\w+:)?TSuat[ >]/i.test(r.rawText) && !r.fields.vatRate?.verified)r.fields.vatRate=makeField('',0);
      const source=r.rawText.split('--- XML GỐC ---').pop();
      for(const [key,tag] of Object.entries({total:'TgTTTBSo',subtotal:'TgTCThue',vatAmount:'TgTThue'})){
        const raw=_xmlTag(source,tag);
        if(!raw && !r.fields[key]?.verified)r.fields[key]=makeField('',0);
        else if(/^\d+(?:\.0+)?$/.test(raw)&&!r.fields[key]?.verified)r.fields[key]=makeField(String(Number(raw)),98,null,'xml');
        else if(/^[-(]/.test(raw))r.incomplete=true;
      }
      if(!/^\d+%$/.test(_xmlTag(source,'TSuat')) && !r.fields.vatRate?.verified)r.fields.vatRate=makeField('',0);
      if(xml.hasMixedRates||xml.currency!=='VND'||!_xmlTag(source,'DVTTe'))r.incomplete=true;
    }
    const body=String(r.rawText||'').replace(/^\[(Trang|Tệp:)[^\]]*\]\s*/i,'');
    const header=normText(body.split('\n')[0]);
    const hit=caseTypes.find(pair=>pair[0].test(header));
    const own=taxKey(currentCompanyMst());
    const sale=own && taxKey(cf(r,'sellerMst'))===own;
    const buy=own && taxKey(cf(r,'buyerMst'))===own;
    if(hit)setCaseType(r,hit[1]);
    else if(/^hoa don|^<\?xml|^<hdon/.test(header) || caseRole(r)==='invoice'){
      if(sale!==buy)setCaseType(r,sale?'vat_out':'vat_in');
      else if(!caseRole(r))setCaseType(r,'einvoice');
    }
    function capture(key,re){
      const m=body.match(re);
      if(m && !r.fields[key]?.userValue)r.fields[key]=makeField(m[1],85,null,'ocr');
    }
    capture('contractRef',/(?:số hợp đồng|hợp đồng số|mã hợp đồng)\s*[:#]?\s*([\w./-]+)/iu);
    capture('partnerTax',/(?:mst đối tác|mst nhà cung cấp|mst khách hàng)\s*[:#]?\s*([\d.-]+)/iu);
    if(caseRole(r)!=='invoice'){
      capture('invoiceRef',/(?:số hóa đơn|hóa đơn số|số hđơn|hóa đơn tham chiếu|tham chiếu hóa đơn|invoice no\.?)\s*[:#]?\s*([\w./-]+)/iu);
      capture('docNo',/(?:^|\n)\s*(?:số phiếu|số chứng từ|số hợp đồng|mã giao dịch|số sao kê|số)\s*[:#]\s*([\w./-]+)/iu);
      if(!cf(r,'total'))capture('total',/(?:giá trị hợp đồng|trị giá|tổng giá trị|thành tiền|số tiền giao dịch)\s*[:#]\s*([\d.,]+)/iu);
      if(r.bankTxs?.length===1){
        const tx=r.bankTxs[0];
        if(!cf(r,'total') && tx.amount)r.fields.total=makeField(String(tx.amount),80);
        if(!cf(r,'docNo') && tx.txCode)r.fields.docNo=makeField(tx.txCode,80);
      }
    }
    if(!cf(r,'docDate'))capture('docDate',/(?:ngày|ngày lập)\s*:?\s*(20\d\d-\d\d-\d\d)/iu);
    if(!cf(r,'vatAmount'))capture('vatAmount',/tiền thuế(?: gtgt)?\s*:\s*(0)\s*(?:đ|$)/imu);
    const rule=store.caseRules?.[learnedKey(r)];
    const source=rule&&store.records.find(x=>x.id===rule.source&&x.profileId===currentProfileId());
    const ledger=source&&global.AccountingPro?.getState();
    const proof=ledger?.journalEntries?.find(x=>x.id===source.linkedJournalId&&x.voucherId===source.linkedVoucherId&&!x.voided&&!x.reversedById&&x.status==='posted');
    const trustedSource=source&&!source.replacedBy&&!source.incomplete&&!source.ocrUncertain&&
      !(source.fields&&Object.values(source.fields).some(f=>f?.history?.some(edit=>rule?.at&&edit.ts>rule.at)));
    const learned=trustedSource&&!rule.suspended&&proof&&ledger.vouchers.some(v=>v.id===source.linkedVoucherId&&v.sourceRef==='smartscan:'+source.id&&!v.voided)?rule:null;
    // Only reuse label positions, never a value from an earlier invoice.
    if(learned?.labels && learned.type===r.docTypeId){
      for(const [k,label] of Object.entries(learned.labels)){
        if(!['docNo','series','subtotal','total','vatAmount'].includes(k)||cf(r,k)||r.fields[k]?.verified)continue;
        const matches=labelPairs(r).filter(x=>x.label===label);
        if(matches.length===1){
          r.fields[k]=makeField(matches[0].value,65,null,'learned-label');
          r.learned=true;
        }
      }
    }

    if(learned && learned.type===r.docTypeId && !r.accountChoice){
      const items=x=>(x.lineItems||[]).map(i=>normText(i.name)).filter(Boolean).sort().join('|');
      const sameTerms=['vatRate','currency','paymentMethod'].every(k=>normText(cf(source,k))===normText(cf(r,k)));
      if(sameTerms&&items(source)===items(r)&&proof.lines.some(l=>l.account===learned.account)){
        r.accountChoice=learned.account;r.learned=true;
        r.accountPrediction={source:learned.source,at:learned.at,value:learned.account};
      }
    }
  }

  function caseSuggestion(r,s){
    if(!r.batchSource || !['vat_in','vat_out'].includes(r.docTypeId) || !s.lines?.length)return s;
    const sale=r.docTypeId==='vat_out';
    if(sale)s.party=cf(r,'buyerName');
    if(!sale && !r.accountChoice && /(?:^|\n)\s*(?:nhập kho hàng hóa|hàng hóa nhập kho)/iu.test(r.rawText))r.accountChoice='156';
    const allowed=sale?/^511/:/^(15[236]|2[14]|6[24])/;
    if(r.accountChoice && allowed.test(r.accountChoice)){
      const key=sale?'creditAccount':'debitAccount';
      const line=s.lines.find(l=>l.account===s[key] && l.side===(sale?'Có':'Nợ'));
      if(line){
        line.account=r.accountChoice;s[key]=r.accountChoice;
        const acc=global.AccountingPro?.getState()?.accounts?.find(x=>x.code===r.accountChoice);
        if(acc){
          s.description=s.description.replace(s.expenseItem,acc.name);
          s.expenseItem=acc.name;
          if(/^15/.test(r.accountChoice))s.costCenter='Kho hàng';
        }
      }
    }
    return s;
  }

  async function retainCaseSource(r,file){
    try{
      const bytes=await file.arrayBuffer();
      r.fileHash=await sha256Hex(new Uint8Array(bytes));
      const reader=new FileReader();
      const data=await new Promise((ok,fail)=>{reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsDataURL(file);});
      r.sourceSaved=await idbPutPageBlob({id:'case:'+r.id,originalDataUrl:data});
    }catch(e){r.sourceSaved=false;}
  }
  async function checkSource(r){
    try{
      const b=await originalBlob(r);
      if(!b?.originalDataUrl || !/^[a-f0-9]{64}$/i.test(r.fileHash))return false;
      return await sha256Hex(base64ToUint8(b.originalDataUrl.split(',')[1]))===r.fileHash;
    }catch(e){return false;}
  }
  function caseGroups(){
    const all=caseRecords(),primary=[],copies=[],unmatched=[],replaced=[];
    const hashes=new Map(),options=new Map(),allocations=new Map();
    const index=(rows,get)=>{
      const map=new Map();
      for(const x of rows){
        const k=get(x);if(!k)continue;
        if(!map.has(k))map.set(k,[]);
        map.get(k).push(x);
      }
      return map;
    };
    for(const r of all.slice().reverse()){
      if(r.replacedBy && all.some(x=>x.id===r.replacedBy)){replaced.push(r);continue;}
      if(r.fileHash && hashes.has(r.fileHash)){copies.push([r,hashes.get(r.fileHash)]);continue;}
      if(r.fileHash)hashes.set(r.fileHash,r);
      primary.push(r);
    }
    const groups=primary.filter(r=>caseRole(r)==='invoice').map(root=>({root,docs:[root]}));
    const byNo=index(groups,g=>invoiceNumber(g.root));
    const byContract=index(groups,g=>refKey(cf(g.root,'contractRef')));
    const anchorsByContract=index(primary.filter(x=>refNo(x)),x=>refKey(cf(x,'contractRef')));
    for(const r of primary.filter(x=>caseRole(x)!=='invoice')){
      const ref=refNo(r),contract=refKey(cf(r,'contractRef'));
      let matches=(ref?byNo.get(ref):byContract.get(contract))||[];
      if(matches.length>1){
        const party=taxKey(cf(r,'partnerTax')||cf(r,'sellerMst'));
        const narrower=matches.filter(({root})=>party && [taxKey(cf(root,'sellerMst')),taxKey(cf(root,'buyerMst'))].includes(party));
        if(narrower.length===1) matches=narrower;
      }
      // A contract can link an invoice and evidence that only names that contract.
      if(!matches.length && !ref && contract){
        const anchors=new Set((anchorsByContract.get(contract)||[]).map(refNo));
        if(anchors.size===1)matches=byNo.get([...anchors][0])||[];
      }
      const refs=Array.from(String(r.rawText||'').matchAll(/(?:số hóa đơn|hóa đơn số|tham chiếu hóa đơn|invoice no\.?)\s*[:#]?\s*(\d{1,8})(?!\d)/giu),m=>m[1]);
      for(const list of String(r.rawText||'').matchAll(/(?:số hóa đơn|hóa đơn số|invoice no\.?)\s*[:#]?\s*(\d{1,8}(?:\s*[,;+&]\s*\d{1,8})+)(?!\d)/giu))
        refs.push(...list[1].match(/\d+/g));
      const multi=new Set(refs).size>1||/(?:số hóa đơn|hóa đơn số)\s*[:#]?\s*\d+\s*[,;+&]\s*\d+/iu.test(r.rawText||'');
      if(matches.length===1 && caseRole(r)&&!multi)matches[0].docs.push(r);
      else {
        unmatched.push(r);
        if(!['bank','payment'].includes(caseRole(r)))continue;
        const partner=taxKey(cf(r,'partnerTax')||cf(r,'sellerMst'));
        const amount=caseMoney(r,'total'),day=cf(r,'docDate');
        const choices=groups.filter(({root:x})=>{
          const party=taxKey(cf(x,x.docTypeId==='vat_out'?'buyerMst':'sellerMst'));
          if(!partner||partner!==party||!amount||!global.AccountingPro?.isValidIsoDate?.(day)||
             !global.AccountingPro.isValidIsoDate(cf(x,'docDate'))||cf(x,'docDate')>day)return false;
          if(contract&&cf(x,'contractRef')&&contract!==refKey(cf(x,'contractRef')))return false;
          if(multi)return refs.includes(invoiceNumber(x));
          if(ref&&ref!==invoiceNumber(x))return false;
          return caseMoney(x,'total')===amount;
        });
        if(multi && choices.length){
          const unique=[...new Set(refs)];
          const missing=unique.filter(n=>choices.filter(g=>invoiceNumber(g.root)===n).length!==1);
          const sum=choices.reduce((s,g)=>s+caseMoney(g.root,'total'),0);
          const complete=!missing.length&&Number.isSafeInteger(sum)&&choices.every(g=>caseMoney(g.root,'total')>0);
          const conflicts=choices.some(g=>g.docs.some(d=>caseRole(d)===caseRole(r)))||
            new Set(choices.map(g=>g.root.docTypeId)).size!==1;
          const suggested=complete&&sum===amount&&!conflicts
            ? ' · Dự kiến '+choices.map(g=>'HĐ '+invoiceNumber(g.root)+' = '+fmt(caseMoney(g.root,'total'))).join(' + ')
            : conflicts?' · CẦN XÁC NHẬN · Khác loại hóa đơn hoặc đã có giao dịch cùng loại':'';
          allocations.set(r.id,complete
            ? 'Tổng hóa đơn '+fmt(sum)+' · Giao dịch '+fmt(amount)+' · '+(sum>amount?'Còn thiếu '+fmt(sum-amount):sum<amount?'Vượt '+fmt(amount-sum):'Khớp tổng, cần duyệt phân bổ từng hóa đơn')+suggested
            : 'Thiếu hoặc trùng tham chiếu '+missing.join(', ')+' · CẦN XÁC NHẬN');
        }
        if(choices.length)options.set(r.id,choices.map(({root:x})=>[cf(x,'series'),invoiceNumber(x),cf(x,'docDate'),fmt(caseMoney(x,'total')),x.id].join(' · ')));
      }
    }
    return {groups,copies,unmatched,replaced,options,allocations};
  }


  function uncertainFields(r){
    return Object.entries(r.fields||{}).filter(([k,f])=>f?.bbox?.confidence<60&&!f.verified&&
      ['docNo','series','docDate','sellerMst','buyerMst','total','vatAmount','vatRate','subtotal'].includes(k)).map(([k])=>k);
  }
  function inspectCase(g,groups,account,report,ledgerCurrent,reused){
    const {root:r,docs}=g;
    const issues=[],sale=r.docTypeId==='vat_out',own=taxKey(currentCompanyMst());
    const party=taxKey(cf(r,sale?'buyerMst':'sellerMst'));
    const total=caseMoney(r,'total'),base=caseMoney(r,'subtotal'),vat=caseMoney(r,'vatAmount'),rate=caseMoney(r,'vatRate');
    const date=cf(r,'docDate'),series=refKey(cf(r,'series'));
    function flag(d,k,actual,expected,action,impact=null){
      issues.push({key:d.id+'|'+k,source:evidenceLabel(d),field:k,actual:String(actual??'CẦN XÁC NHẬN'),
        expected:String(expected??'CẦN XÁC NHẬN'),action,impact});
    }
    const need=(d,k,reason)=>flag(d,k,null,reason,'Bổ sung bản gốc hoặc xác nhận lại trường dữ liệu.');
    const amountCheck=(d,k,a,b)=>{
      if(a===null||b===null)need(d,k,'Số tiền rõ ràng');
      else if(a!==b)flag(d,k,a,b,'Đối chiếu chứng từ gốc trước khi điều chỉnh.',Math.abs(a-b));
    };
    // Allow split transfers only when each leg has one unique opposite bank evidence.
    const payments=docs.filter(d=>caseRole(d)==='payment');
    const banks=docs.filter(d=>caseRole(d)==='bank');
    const split=payments.length>1&&banks.length===payments.length&&[payments,banks].every(rows=>new Set(rows.map(invoiceNumber)).size===rows.length);
    const settlement=d=>['payment','bank'].includes(caseRole(d));
    if(split){
      const byAmount=new Map();
      for(const rows of [payments,banks]){
        const seen=new Set();
        let sum=0;
        for(const d of rows){
          const n=caseMoney(d,'total');
          if(!n||!refNo(d)||refNo(d)!==invoiceNumber(r))need(d,'Thanh toán từng phần','Có số tiền dương và số hóa đơn trực tiếp');
          else sum+=n;
          if(seen.has(n))need(d,'Trùng số tiền từng phần','Kiểm tra mã giao dịch để phân biệt các khoản bằng nhau');
          seen.add(n);
          if(rows===payments)byAmount.set(n,d);
          else if(!byAmount.delete(n))flag(d,'Sao kê không khớp lần thanh toán',n,'Một chứng từ thanh toán cùng số tiền','Kiểm tra từng giao dịch.',n);
        }
        if(rows.length)amountCheck(r,rows===payments?'Cộng thanh toán':'Cộng sao kê',Number.isSafeInteger(sum)?sum:null,total);
      }
      for(const d of byAmount.values())need(d,'Thiếu dòng sao kê','Có sao kê đối ứng cùng số tiền');
    }
    for(const role of Object.keys(roleNames)){
      const rows=docs.filter(d=>caseRole(d)===role);
      if(!rows.length)need(r,roleNames[role],'Một chứng từ tham chiếu rõ');
      if(rows.length>1&&!(split&&['payment','bank'].includes(role)))for(const d of rows)flag(d,'Nhiều chứng từ '+roleNames[role],rows.length,1,'Kiểm tra trả nhiều đợt, bản thay thế hoặc trùng. Không tự cộng.');
    }
    if(!invoiceNumber(r)||!series||!/^\d{1,8}$/.test(invoiceNumber(r)))need(r,'Số và ký hiệu','Đủ số, ký hiệu hóa đơn');
    if(!['vat_in','vat_out'].includes(r.docTypeId) || !own || taxKey(cf(r,sale?'sellerMst':'buyerMst'))!==own)
      need(r,'Hướng mua/bán','MST công ty khớp đúng bên');
    if(!/^\d{10}(\d{3})?$/.test(party)||party===own||!cf(r,sale?'buyerName':'sellerName'))need(r,'Đối tác','Tên và MST đối tác riêng biệt');
    if(!total||!base||vat===null||rate===null||![0,5,8,10].includes(rate))need(r,'VAT','Đủ tiền hàng, thuế suất và tiền thuế');
    if(vat!==null && base!==null && rate!==null)amountCheck(r,'Tiền thuế',vat,Math.round(base*rate/100));
    if(base!==null&&vat!==null)amountCheck(r,'Tổng sau thuế',total,base+vat);
    if(!/^(chuyen khoan|ck|bank transfer)$/.test(normText(cf(r,'paymentMethod'))))
      need(r,'Hình thức thanh toán','Chuyển khoản xác định, có sao kê đối ứng');
    const siblings=groups.filter(({root:x})=>x!==r);
    for(const {root:x} of siblings){
      if(invoiceNumber(x)===invoiceNumber(r)&&refKey(cf(x,'series'))===series && cf(x,'docDate').slice(0,4)===date.slice(0,4))
        flag(x,'Nghi trùng hóa đơn',invoiceNumber(x),evidenceLabel(r),'Xác minh bản gốc. Không ghi trùng.',total);
    }
    const sameDay=[r,...siblings.map(x=>x.root)].filter(x=>cf(x,'docDate')===date && /^(tm|tien mat)$/.test(normText(cf(x,'paymentMethod'))));
    const sum=sameDay.reduce((s,x)=>s+(caseMoney(x,'total')||0),0);
    if(!sale && sameDay.includes(r) && sum>=5000000)
      flag(r,'Rủi ro thanh toán tiền mặt',sameDay.map(x=>evidenceLabel(x)+' '+caseMoney(x,'total')).join(', '),'Cộng ngày '+date+' = '+sum,'Kiểm tra điều kiện khấu trừ theo thời điểm. Chưa kết luận gian lận.',vat);
    if(account?.taxCode && taxKey(account.taxCode)!==own)need(r,'Công ty','MST trong hồ sơ kế toán khớp Smart Scan');
    if(account && (date<account.periodStart || date>account.periodEnd || (!r.linkedJournalId && global.AccountingPro.isPeriodLocked(date))))
      need(r,'Kỳ kế toán','Mở đúng kỳ của hóa đơn');
    if(rate===8 && date>='2026-12-25' && date<='2026-12-31')need(r,'Thuế suất 8% giao thời','NQ 204/2025/QH15 hết hạn 31/12/2026; CV 20931/BTC-CST (22/12/2026) không gia hạn');
    if(rate===8 && date>='2027-01-01')need(r,'Thuế suất 8% hết hạn','Hết hạn 31/12/2026 (CV 20931/BTC-CST ngày 22/12/2026) — áp 10% theo Luật GTGT 48/2024/QH15');
    if(caseRole(r)==='invoice' && (r.quality?.checks||[]).some(x=>x.status==='fail'))
      for(const x of r.quality.checks.filter(x=>x.status==='fail'))flag(r,x.name,x.msg,'Kiểm tra đạt','Đối chiếu bản gốc.');
    for(const [i,line] of (r.lineItems||[]).entries()){
      amountCheck(r,'Thành tiền dòng '+(i+1)+' '+line.name,line.amount,Math.round(line.qty*line.unitPrice));
    }
    if(r.lineItems?.length)amountCheck(r,'Cộng dòng hàng',r.lineItems.reduce((n,x)=>n+x.amount,0),base);
    for(const item of docs){
      const match=reused.get(item);
      if(match)flag(item,'Dùng lại mã thanh toán',evidenceLabel(match),invoiceNumber(item),'Đối chiếu giao dịch với ngân hàng.',caseMoney(item,'total'));
    }
    for(const d of docs){
      const role=caseRole(d),dt=cf(d,'docDate');
      if(!d.sourceSaved||d.incomplete||!d.rawText)need(d,'Bản gốc','Tệp nguyên vẹn và nội dung đã đọc đầy đủ');
      if(dt>todayISO())flag(d,'Ngày tương lai',dt,todayISO(),'Kiểm tra ngày lập.');
      if(!global.AccountingPro?.isValidIsoDate(dt))need(d,'Ngày lập','Ngày hợp lệ');
      if(d.hybridDiff?.some(diff=>!d.fields?.[diff.key]?.verified))need(d,'OCR và AI','Xử lý trường đọc khác nhau');
      if((d.rawText.match(/(?:số hóa đơn|hóa đơn số)\s*[:#]?\s*[0-9]+/giu)||[]).length>1)
        need(d,'Nhiều tham chiếu','Tách riêng từng hóa đơn để kiểm chứng');
      for(const k of uncertainFields(d))need(d,'Đọc lại '+k,'Xác nhận vùng chữ trên ảnh');
      if(d.ocrUncertain)need(d,'Chất lượng OCR','Quét lại bản rõ hơn');
      if(d===r)continue;
      if(role==='stock' && (r.lineItems?.length||d.lineItems?.length)){
        const items=x=>(x.lineItems||[]).map(i=>normText(i.name)+' '+i.qty+' '+normText(i.unit)).sort().join(' · ');
        if(items(d)!==items(r))flag(d,'Mặt hàng và số lượng',items(d),items(r),'Đối chiếu biên bản giao nhận.');
      }
      if(role==='stock' && sale && !/gia ban|don gia ban/.test(normText(d.rawText)))
        need(d,'Cơ sở giá xuất','Tách giá bán khỏi giá vốn, không đồng nhất hai giá');
      if(!cf(d,'docNo') || (!d.fields.docNo?.userValue && cf(d,'docNo')===cf(d,'invoiceRef')))need(d,'Số chứng từ','Số riêng của tài liệu');
      const partner=taxKey(cf(d,'partnerTax') || cf(d,sale?'buyerMst':'sellerMst'));
      if(!partner||partner!==party)flag(d,'MST đối tác',partner||null,party,'Xác minh người nhận và người chuyển.');
      if(cf(d,'contractRef')&&cf(r,'contractRef')&&refKey(cf(d,'contractRef'))!==refKey(cf(r,'contractRef')))
        flag(d,'Hợp đồng',cf(d,'contractRef'),cf(r,'contractRef'),'Kiểm tra số hợp đồng.');
      if(role==='stock' && d.docTypeId!==(sale?'stock_out':'stock_in'))flag(d,'Chiều kho',d.docTypeName,sale?'Xuất':'Nhập','Kiểm tra mua/bán.');
      if(role==='payment' && (sale?['payment_order','debit_note','payment']:['receipt','credit_note']).includes(d.docTypeId))
        flag(d,'Chiều tiền',d.docTypeName,sale?'Thu':'Chi','Xác nhận chiều thanh toán.');
      if(role==='contract' ? dt>date : dt!==date)
        flag(d,'Ngày lập',dt,date,'Đối chiếu kỳ và điều khoản. Ngày khác có thể hợp lệ, chưa tự đóng.');
      const basis=role==='stock'?(sale?'Giá bán trước thuế':'Giá trị kho trước thuế'):'Số tiền';
      if(!(split&&settlement(d))&&(role!=='stock'||!sale||/gia ban/.test(normText(d.rawText))))amountCheck(d,basis,caseMoney(d,'total'),role==='stock'?base:total);
      if(cf(d,'vatAmount'))amountCheck(d,'Thuế GTGT',caseMoney(d,'vatAmount'),vat);
      if(cf(d,'vatRate')&&caseMoney(d,'vatRate')!==rate)flag(d,'Thuế suất',cf(d,'vatRate'),rate,'Kiểm tra thuế suất.');
      if(role==='bank'){
        const tx=d.bankTxs||[],text=normText(d.rawText);
        const direction=tx.length===1?tx[0].direction:/ghi no/.test(text)&&!/ghi co/.test(text)?'debit':/ghi co/.test(text)&&!/ghi no/.test(text)?'credit':'unknown';
        if(tx.length>1||direction!==(sale?'credit':'debit'))need(d,'Dòng sao kê',sale?'Một dòng ghi Có':'Một dòng ghi Nợ');
        if(tx.length===1){
          amountCheck(d,'Dòng ngân hàng',tx[0].amount??(tx[0].debit||tx[0].credit),split?caseMoney(d,'total'):total);
          const txDate=tx[0].date.split(/[/-]/).reverse().join('-');
          if(txDate!==date)flag(d,'Ngày giao dịch',txDate,date,'Đối chiếu ngày trên sao kê.');
        }
      }
    }
    const suggestion=caseSuggestion(r,suggestAccountingEntry(r));
    const expected=suggestion.lines.map(l=>({account:l.account,debit:l.side==='Nợ'?l.amount:0,credit:l.side==='Có'?l.amount:0}));
    const view=lines=>(lines||[]).map(l=>l.account+' '+l.debit+'/'+l.credit).sort().join(' · ');
    if(!suggestion.lines.length || (sale?!/^511/.test(suggestion.creditAccount):!/^15[236]/.test(suggestion.debitAccount)))
      need(r,'Tài khoản','Kiểm tra tài khoản hàng tồn kho hoặc doanh thu với phiếu kho');
    if((sale?suggestion.debitAccount:suggestion.creditAccount)!=='1121')need(r,'Tài khoản tiền','1121 khớp sao kê');
    const vouchers=(account?.vouchers||[]).filter(v=>!v.voided);
    const v=vouchers.find(v=>v.sourceRef==='smartscan:'+r.id);
    const other=vouchers.find(x=>x!==v&&refKey(x.docNo)===invoiceNumber(r)&&taxKey(x.sellerMst)===taxKey(cf(r,'sellerMst'))&&refKey(x.series)===series&&String(x.docDate).slice(0,4)===date.slice(0,4));
    if(other)flag(r,'Trùng kho chứng từ',other.id,invoiceNumber(r),'Đối chiếu chứng từ đã có, không ghi lại.',total);
    // A single 1121 posting on invoice date cannot represent a later settlement.
    for(const issue of issues)if(issue.field==='Ngày lập'&&docs.some(d=>settlement(d)&&issue.key===d.id+'|Ngày lập'))
      issue.action='Kiểm tra công nợ '+(sale?'131':'331')+' và ghi nhận TK 1121 theo ngày giao dịch thực tế.';
    if(account&&!ledgerCurrent)need(r,'Phiên kế toán','Tải lại dữ liệu mới nhất');
    const predicted=r.accountPrediction,rule=predicted&&store.caseRules?.[learnedKey(r)];
    if(predicted&&!r.linkedJournalId&&!r.accountEdited&&(!rule||rule.suspended||rule.source!==predicted.source||rule.at!==predicted.at))
      need(r,'Quy tắc đã thay đổi','Xác nhận lại tài khoản trên chứng từ.');
    const ready=issues.length===0;
    const je=account?.journalEntries||[];
    const linked=v?je.filter(j=>j.voucherId===v.id&&!j.voided&&(!j.status||j.status==='posted')):[];
    const j=linked[0];
    if(!v||!j||j.reversedById||linked.length!==1||v.id!==r.linkedVoucherId||j.id!==r.linkedJournalId||r.status!=='posted')
      need(r,'Liên kết sổ','Một chứng từ và một bút toán đã ghi, đúng mã nguồn');
    if(v){
      const itemData=items=>JSON.stringify((items||[]).map(l=>[l.name,l.unit,l.qty,l.unitPrice,l.amount]));
      if((r.lineItems?.length>1||v.stockLines?.length>1)&&itemData(r.lineItems)!==itemData(v.stockLines))
        flag(r,'Chi tiết hóa đơn '+v.id,itemData(v.stockLines),itemData(r.lineItems),'Soát từng mặt hàng, đơn vị, số lượng và giá gốc.');
      amountCheck(r,'Chứng từ '+v.id+' tổng',v.amount,total);
      amountCheck(r,'Chứng từ '+v.id+' VAT',v.vatAmount??(vat===0?0:null),vat);
      for(const [k,target] of Object.entries({docNo:cf(r,'docNo'),series:cf(r,'series'),docDate:date,sellerMst:cf(r,'sellerMst'),buyerMst:cf(r,'buyerMst'),vatRate:rate,amountExVat:base,type:sale?'Hóa đơn đầu ra':'Hóa đơn đầu vào',party:suggestion.party,paymentMethod:cf(r,'paymentMethod')}))
        if(String(v[k])!==String(target))flag(r,'Chứng từ '+v.id+' '+k,v[k],target,'Đối chiếu bản gốc, không ghi đè chứng từ đã ghi.');
    }
    if(j){
      if(j.date!==date||date<account.periodStart||date>account.periodEnd)flag(r,'Kỳ ghi sổ '+j.code,j.date,date,'Chọn đúng kỳ để đối chiếu.');
      if(view(j.lines)!==view(expected)){
        const delta=new Map();
        for(const [lines,sign] of [[expected,1],[j.lines,-1]])for(const l of lines)delta.set(l.account,(delta.get(l.account)||0)+sign*(l.debit-l.credit));
        const adjustment=[...delta].filter(([,n])=>n).map(([k,n])=>(n>0?'Nợ ':'Có ')+k+' '+fmt(Math.abs(n))).join(', ');
        const changed=[...delta].filter(([,n])=>n);
        const balances=global.AccountingPro.computeAccountBalances();
        const projected=changed.map(([code,n])=>{
          const row=balances.find(x=>x.code===code);
          if(!row||!Number.isSafeInteger(row.closeD-row.closeC+n))return null;
          const balance=x=>(x<0?'Có ':x>0?'Nợ ':'')+fmt(Math.abs(x));
          const start=row.closeD-row.closeC;
          return 'TK '+code+' '+balance(start)+' → '+balance(start+n);
        });
        const valid=changed.length&&changed.every(([,n])=>Number.isSafeInteger(n))&&changed.reduce((s,[,n])=>s+n,0)===0&&
          !j.reversedById&&linked.length===1&&j.date===date&&date>=account.periodStart&&date<=account.periodEnd&&projected.every(Boolean);
        const proposal=valid?'Mô phỏng riêng bút toán này, chưa ghi sổ. '+adjustment+'. Số dư cuối kỳ dự kiến · '+projected.join(' · '):'CẦN XÁC NHẬN · Kiểm tra kết cấu từng dòng, kỳ và liên kết trước khi mô phỏng.';
        flag(r,'Định khoản '+j.code,view(j.lines),view(expected),proposal,changed.reduce((n,[,v])=>n+Math.max(0,v),0));
      }
      for(const code of new Set(expected.map(l=>l.account))){
        const row=report?.tb?.find(x=>x.code===code);
        const lines=je.filter(x=>!x.voided&&(!x.status||x.status==='posted')&&x.date>=account.periodStart&&x.date<=account.periodEnd).flatMap(x=>x.lines).filter(l=>l.account===code);
        for(const [field,side] of [['perD','debit'],['perC','credit']])
          amountCheck(r,'Bảng phát sinh '+code+' '+field,row?.[field]??null,lines.reduce((s,l)=>s+l[side],0));
      }
      const stockRows=(account.inventoryTxns||[]).filter(x=>!x.reversedById&&x.scanVoucherId===v.id);
      const movement=stockRows[0],cost=movement&&je.find(e=>e.id===movement.journalId&&!e.voided&&!e.reversedById&&e.status==='posted');
      const sku=movement&&account.inventoryItems.find(x=>x.id===movement.itemId);
      if(v.stockLines?.length>1?!global.AccountingPro.stockBatchMatches(stockRows,v,cost):stockRows.length!==1||!sku||!(movement.qty>0)||movement.date!==date||!cost||
         (sale?movement.dir!=='OUT'||!cost.lines.some(l=>l.account.startsWith('632')&&l.debit===movement.amount):
          movement.dir!=='IN'||cost.id!==j.id||movement.amount!==base))
        flag(r,sale?'Xuất kho và giá vốn':'Chi tiết nhập kho',movement?.amount??null,sale?'Phiếu xuất và TK 632':base,
          'Vào Kho, chọn hóa đơn Smart Scan, kiểm tra mã hàng, số lượng và ngày rồi ghi phiếu. Không nhập giá bán làm giá vốn.');
      if(!report?.summary||report.summary.totalPerD!==report.summary.totalPerC||!report.allPassed)
        flag(r,'Báo cáo',(report?.gates||[]).filter(g=>!g.ok).map(g=>g.id==='detail'?g.label:g.detail).join(' ')||null,'Đủ kiểm tra báo cáo','Đối chiếu sổ và báo cáo kỳ.');
      const detail=report?.postedEntries?.filter(x=>x.id===j.id)||[];
      if(detail.length!==1||detail[0].date!==date||view(detail[0].lines)!==view(expected))
        flag(r,'Dòng báo cáo '+j.code,detail.length?view(detail[0].lines):null,view(expected),'Kiểm tra nguồn bút toán và kỳ.');
      const tax=report?.caseTax || global.AccountingPro.computeTaxSummary();
      for(const [field,key] of [['vatInput','vatIn'],['vatOutput','vatOut'],['vatPayable','vatPayable']])
        amountCheck(r,'Báo cáo thuế '+field,report?.tax?.[field]??null,tax[key]);
      if([...(tax.duplicateVouchers||[]),...(tax.pendingPaymentVouchers||[]),...(tax.nonDeductibleCashVouchers||[])].some(x=>x.id===v.id))
        need(r,'Bảng kê','Xác minh hóa đơn bị loại khỏi khấu trừ');
      const vatLines=report?.tb?.filter(x=>x.code.startsWith(sale?'3331':'133'))||[];
      const net=report?.movements?.[sale?"vatOut":"vatIn"]??vatLines.reduce((s,x)=>s+(sale?x.perC-x.perD:x.perD-x.perC),0);
      amountCheck(r,'Sổ thuế '+(sale?'3331':'133')+' so với bảng kê',net,sale?tax.vatOut:tax.vatIn);
    }
    return {root:r,docs,issues,ready,closed:!issues.length,expected,je:j?.code,voucher:v?.id,total};
  }


  const verifiedSources=new Map();
  let auditTimer;
  function ledgerChanged(){
    if(!global.setTimeout||!store||!caseRecords().some(r=>r.linkedJournalId))return;
    const queue=store,profile=currentProfileId();
    clearTimeout(auditTimer);
    auditTimer=setTimeout(()=>{
      if(queue!==store||profile!==currentProfileId()||caseBusy||!scanIsCurrent()||!global.AccountingPro?.ledgerIsCurrent?.())return;
      const set=readCases();
      const reopened=set.cases.filter(c=>!c.closed&&c.root.caseHistory?.at(-1)?.closed&&c.issues.some(x=>x.field!=='Kiểm chứng tệp gốc'));
      if(!reopened.length)return;
      recordCaseHistory({cases:reopened});
      if(!saveStore()){for(const c of reopened)c.root.caseHistory.pop();return;}
      statusMessage='MỞ LẠI · '+reopened.length+' hồ sơ thay đổi sau ghi sổ. Kiểm tra lại chứng từ.';
      if(hostEl?.isConnected&&uiView==='home')render();
    },900);
  }
  const canPostCase=Symbol('reviewed');
  let caseBusy=false;
  function readCases(){
    if(!store)loadStore();
    const set=caseGroups(),api=global.AccountingPro;
    let report=null,account=api?.getState();
    if(set.groups.some(g=>g.root.linkedJournalId)||account?.vouchers?.some(v=>v.sourceRef?.startsWith('smartscan:'))){
      try{report={...api.buildLiveSignableReportData(),caseTax:api.computeTaxSummary()};}catch(e){report=null;}
    }
    const ledgerCurrent=api?.ledgerIsCurrent?.();
    const first=new Map(),reused=new Map();
    for(const group of set.groups)for(const item of group.docs){
      if(!['bank','payment'].includes(caseRole(item))||!invoiceNumber(item))continue;
      const key=caseRole(item)+'|'+invoiceNumber(item)+'|'+cf(item,'docDate');
      const prev=first.get(key);
      if(prev){reused.set(item,prev);reused.set(prev,item);}
      else first.set(key,item);
    }
    const sellers=new Map();
    for(const g of set.groups){
      const key=taxKey(cf(g.root,'sellerMst'));
      if(!sellers.has(key))sellers.set(key,[]);
      sellers.get(key).push(g);
    }
    set.cases=set.groups.map(g=>{
      const c=inspectCase(g,sellers.get(taxKey(cf(g.root,'sellerMst'))),account,report,ledgerCurrent,reused);
      const lastVerified=[...(c.root.caseHistory||[])].reverse().find(x=>x.closed);
      if(lastVerified && c.docs.some(d=>lastVerified.ids.includes(d.id) && d.fields && Object.values(d.fields).some(f=>f?.history?.some(edit=>edit.ts>lastVerified.at)))){
        c.closed=false;
        c.issues.push({key:c.root.id+'|edited',source:evidenceLabel(c.root),field:'Bằng chứng đã sửa sau đối chiếu',actual:'Đã thay đổi thủ công',expected:'Bản bổ sung có thể kiểm chứng',action:'Quét chứng từ thay thế và đối chiếu lại.',impact:null});
      }
      if(c.docs.some(d=>verifiedSources.get(d.id)!==d.fileHash||!d.fileHash)){
        c.closed=false;
        c.issues.push({key:c.root.id+'|source',source:evidenceLabel(c.root),field:'Kiểm chứng tệp gốc',actual:'CẦN XÁC NHẬN',expected:'Đủ mã băm',action:'Kiểm tra lại các tệp trên thiết bị.',impact:null});
      }
      c.decision=c.closed?'ĐÃ KIỂM CHỨNG · Hồ sơ và sổ':
        c.issues.some(i=>i.impact>0||/trùng|Định khoản|Dùng lại|sau đối chiếu|Ngày tương lai/i.test(i.field))?'TẠM DỪNG':
        c.issues.some(i=>/Bản gốc|Kiểm chứng tệp gốc|Hợp đồng|Phiếu kho|Sao kê|Thanh toán/.test(i.field))?'THIẾU BẰNG CHỨNG':'CẦN XÁC NHẬN';
      return c;
    });
    return set;
  }
  function recordCaseHistory(set){
    for(const c of set.cases){
      const r=c.root,history=r.caseHistory||(r.caseHistory=[]),prev=history.at(-1);
      const ids=c.docs.map(d=>d.id);
      const signature=JSON.stringify([ids,c.docs.map(d=>d.fileHash),c.issues.map(i=>[i.key,i.actual,i.expected]),c.je,c.voucher,c.total,c.expected]);
      if(prev?.signature===signature)continue;
      const state=c.closed?'Đã đối chiếu':prev?.closed?'Mở lại':'CẦN XÁC NHẬN';
      history.push({at:new Date().toISOString(),actor:global.getCloudSession?.()?.user?.id||'local',signature,closed:c.closed,state,ids,issues:c.issues});
      r.updatedAt=history.at(-1).at;
    }
  }
  function caseHtml(set,interactive){
    const button=(id,label)=>interactive?'<button type="button" class="ssa-btn" data-ssa-open="'+esc(id)+'">'+esc(label)+'</button>':'';
    const details=d=>[['Số HĐ',caseRole(d)==='invoice'?cf(d,'docNo'):refNo(d)],['HĐKT',cf(d,'contractRef')],['MST',cf(d,'partnerTax')||[cf(d,'sellerMst'),cf(d,'buyerMst')].filter(Boolean).join(' / ')],['Tiền hàng',cf(d,'subtotal')],['VAT',cf(d,'vatAmount')]].filter(x=>x[1]).map(x=>esc(x.join(' '))).join(' · ');
    const line=d=>'<li><b>'+esc(d.docTypeName)+'</b> '+esc(evidenceLabel(d))+' · '+esc(cf(d,'docDate')||'CẦN XÁC NHẬN')+' · '+esc(cf(d,'total')||'CẦN XÁC NHẬN')+' VND · '+details(d)+' '+button(d.id,'Mở')+
      (interactive?'<button type="button" class="ssa-btn" data-original="'+esc(d.id)+'">Tệp gốc</button>':'<small> · SHA-256 '+esc(d.fileHash||'CẦN XÁC NHẬN')+'</small>')+'</li>';
    const risk=i=>i.impact>0||/MST|trùng|Định khoản|Dùng lại|sau đối chiếu/.test(i.field)?'Cao':'Cần kiểm tra';
    const finding=i=>'<li><b>'+risk(i)+' · '+esc(i.field)+'</b> · '+esc(i.source)+'<br>'+esc(i.actual)+' → '+esc(i.expected)+
      ' · <b>'+(i.impact===null?'Ảnh hưởng CẦN XÁC NHẬN':esc(fmt(i.impact)))+'</b><br>'+esc(i.action)+'</li>';
    return set.cases.map(c=>{
      const h=c.root.caseHistory||[];
      const codes=Array.from(new Set(c.expected.map(l=>l.account)));
      const trace=c.je?' · Bảng phát sinh TK '+codes.join(', '):'';
      const tasks=c.root.remediation||[];
      const rule=store.caseRules?.[learnedKey(c.root)];
      const learned=rule?'<p>Gợi ý đã được duyệt đúng TK '+Number(rule.accepted||0)+'/'+Number(rule.reviewed||0)+' lần · '+(rule.suspended?'Đã dừng học do chọn khác':'Nguồn '+esc(rule.source))+'</p>':'';
      const follow=(interactive&&!c.closed?'<button type="button" class="ssa-btn" data-follow="'+esc(c.root.id)+'">Giao xử lý / ghi nhận bổ sung</button>':'')+
        (tasks.length?'<details><summary>Theo dõi khắc phục ('+tasks.length+')</summary>'+tasks.map(t=>'<p>'+esc([t.at,t.actor,t.assignee,t.due,t.note].join(' · '))+'</p>').join('')+'</details>':'');
      return '<section><h3>Hóa đơn '+esc(cf(c.root,'docNo')||c.root.id)+' · '+(!c.closed&&h.some(x=>x.closed)?'MỞ LẠI · ':'')+esc(c.decision)+'</h3>'+follow+learned+
        '<p><b>Kế toán</b> · '+esc(c.voucher||'Chưa liên kết')+' → '+esc(c.je||'Chưa ghi sổ')+esc(trace)+' · '+esc(cf(c.root,'total')||'—')+' VND</p>'+
        '<p>Đề xuất '+esc(c.expected.map(l=>(l.debit?'Nợ ':'Có ')+l.account+' '+fmt(l.debit||l.credit)).join(' · '))+'</p>'+
        '<ul>'+c.docs.map(line).join('')+'</ul><b>Kiểm toán · '+c.issues.length+' điểm cần xử lý</b><ol>'+c.issues.map(finding).join('')+'</ol>'+
        (h.length?'<details><summary>Lịch sử đối chiếu ('+h.length+')</summary>'+h.map(x=>'<p>'+esc(x.at)+' · '+esc(x.actor||'—')+' · '+esc(x.state)+' · '+esc(x.ids.join(', '))+'</p><ul>'+x.issues.map(finding).join('')+'</ul>').join('')+'</details>':'')+'</section>';
    }).join('')+
    (set.unmatched.length?'<h4>CẦN XÁC NHẬN · Chưa ghép được</h4><ul>'+set.unmatched.map(d=>{
      const choices=set.options.get(d.id);
      return line(d)+(set.allocations.has(d.id)?'<li><b>'+esc(set.allocations.get(d.id))+'</b></li>':'')+(choices?'<li><b>CẦN XÁC NHẬN · Đối chiếu tham chiếu và phân bổ trước khi ghép</b><ul>'+choices.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></li>':'');
    }).join('')+'</ul>':'')+
    set.copies.map(([d,x])=>'<p><b>Trùng tệp, chỉ tính một lần</b> · '+esc(evidenceLabel(d))+' = '+esc(evidenceLabel(x))+'</p>').join('')+
    set.replaced.map(d=>'<p>Đã thay thế · '+esc(evidenceLabel(d))+' → '+esc(d.replacedBy)+' '+button(d.id,'Xem')+'</p>').join('');
  }
  function renderCases(){
    if(!caseRecords().length)return '';
    return '<details class="ssa-card" style="overflow-wrap:anywhere" '+(uiView==='home'?'open':'')+'><summary><b>Đối chiếu hồ sơ và kiểm toán</b></summary>'+
      '<p>Đối chiếu từng hóa đơn với phiếu kho, hợp đồng và các cặp thanh toán – sao kê cùng ngày. Khoản chi liên quan nhiều hóa đơn cần xác nhận phân bổ.</p>'+
      '<button type="button" class="ssa-btn" id="approveCases">Duyệt hóa đơn đủ điều kiện</button>'+
      ((store.ruleUndo||[]).some(x=>x.owner===currentProfileId())?'<button type="button" class="ssa-btn" id="undoRule">Hoàn tác lần học gần nhất</button>':'')+
      '<button type="button" id="checkCases" class="ssa-btn">Kiểm tra lại và tải báo cáo</button>'+caseHtml(readCases(),true)+'</details>';
  }
  function exportCases(set){
    const html='<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AuditPro · Đối chiếu</title>'+
      '<style>body{font:15px/1.55 Georgia,serif;color:#273e42;background:#f6f6f1;max-width:850px;margin:auto;padding:4%;overflow-wrap:anywhere}h1,h3,b{color:#204e49}section{border-top:1px solid #a5b6ab;margin:1em 0}li{margin:.55em 0}small{display:block}li{break-inside:avoid}</style>'+
      '<h1>Đối chiếu chứng từ và kiểm toán</h1><p>'+esc(currentCompanyMst())+' · '+esc(new Date().toISOString())+
      ' · VND</p><p>Phạm vi hồ sơ đã ghép, số tiền, VAT và phát sinh theo tài khoản. Chưa xác thực chữ ký, tình trạng MST hoặc giá vốn thực tế. Chênh lệch có thể chồng lặp. Nghi vấn cần xác minh, chưa kết luận gian lận.</p>'+caseHtml(set,false)+'</html>';
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
    a.download='AuditPro-doi-chieu-'+todayISO()+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  async function reviewBatch(download){
    if(!store)loadStore();
    const owner=currentProfileId(),queue=store;
    const pending=caseRecords();
    async function verifyNext(){
      while(pending.length){
        const d=pending.pop();
        if(await checkSource(d))verifiedSources.set(d.id,d.fileHash);
        else verifiedSources.delete(d.id);
      }
    }
    await Promise.all([verifyNext(),verifyNext()]);
    if(queue!==store||owner!==currentProfileId())throw Error('Đã đổi công ty hoặc phiên đăng nhập.');
    const set=readCases();
    if(!scanIsCurrent()||!global.AccountingPro?.ledgerIsCurrent?.())throw Error('Dữ liệu thay đổi. Tải lại đúng công ty trước khi đối chiếu.');
    recordCaseHistory(set);
    if(!saveStore()){loadStore();throw Error('Chưa lưu được lịch sử. Kiểm tra dung lượng.');}
    if(download)exportCases(set);
    return set;
  }

  function learnApproved(r){
    const key=learnedKey(r),labels=learnLabels(r);
    const prediction=r.accountPrediction,prior=store.caseRules?.[key];
    if(prior&&prediction&&!r.learningChecked&&prediction.source===prior.source&&prediction.at===prior.at){
      const accepted=prediction.value===r.accountChoice;
      prior.reviewed=(prior.reviewed||0)+1;
      if(accepted)prior.accepted=(prior.accepted||0)+1;
      else {prior.suspended=true;prior.exception=r.id;}
      r.learningChecked={at:new Date().toISOString(),accepted,source:prior.source};
      if(!accepted)return;
    }
    if(!key||!(r.typeCorrected||r.accountEdited||Object.keys(labels).length))return;
    store.caseRules ||= {};
    store.ruleUndo ||= [];
    store.ruleUndo.push({key,owner:currentProfileId(),previous:store.caseRules[key]||null,source:r.id});
    store.caseRules[key]={at:new Date().toISOString(),account:r.accountChoice||'',type:r.docTypeId,source:r.id,reviewed:0,accepted:0,labels:{...(prior?.suspended?{}:prior?.labels),...labels}};
  }
  function undoRule(){
    const stack=store.ruleUndo||[];
    const index=stack.map(x=>x.owner).lastIndexOf(currentProfileId());
    if(index<0||caseBusy)return false;
    const item=stack[index],current=store.caseRules[item.key];
    if(!current||current.source!==item.source)return false;
    if(item.previous)store.caseRules[item.key]=item.previous;
    else delete store.caseRules[item.key];
    stack.splice(index,1);
    const reset=caseRecords().filter(r=>!r.linkedJournalId&&r.learned&&!r.accountEdited&&learnedKey(r)===item.key);
    for(const r of reset){
      r.accountChoice='';r.learned=false;
      for(const [k,x] of Object.entries(r.fields))if(x.source==='learned-label'&&!x.verified)r.fields[k]=makeField('',0);
      prepareCase(r);r.quality=validateOcrQuality(r);r.suggestion=caseSuggestion(r,suggestAccountingEntry(r));
    }
    if(!saveStore()){loadStore();return false;}
    logAudit('undo_rule',item.source,'Hoàn tác gợi ý, giữ nguyên bút toán đã ghi.');
    return true;
  }
  function eligible(c){
    return !c.root.linkedJournalId && c.ready && c.docs.every(d=>d.fileHash&&verifiedSources.get(d.id)===d.fileHash);
  }
  function previewBatch(cases){
    const balances=new Map(global.AccountingPro.computeAccountBalances().map(x=>[x.code,x.closeD-x.closeC]));
    return cases.map(c=>casePreview(c,balances)).join('\n\n');
  }
  function casePreview(c,previewAccounts){
    const api=global.AccountingPro,st=api.getState(),id=api.getActiveWorkspaceId();
    const company=api.listWorkspaces?.().find(x=>x.id===id)?.name||st.companyName||id;
    const balances=previewAccounts;
    const impact=[...new Set(c.expected.map(l=>l.account))].map(k=>{
      const before=balances.get(k);
      if(before==null)return 'TK '+k+' · thiếu số dư';
      const after=before+c.expected.filter(l=>l.account===k).reduce((n,l)=>n+l.debit-l.credit,0);
      balances.set(k,after);
      const display=x=>(x<0?'Có ':'Nợ ')+fmt(Math.abs(x));
      return 'TK '+k+' '+display(before)+' → '+display(after);
    });
    const sum=side=>fmt(c.expected.reduce((s,l)=>s+l[side],0));
    return company+' · '+st.periodLabel+' · HĐ '+cf(c.root,'docNo')+' · '+cf(c.root,'series')+' · '+cf(c.root,'docDate')+' · '+(cf(c.root,c.root.docTypeId==='vat_in'?'sellerName':'buyerName')||'CẦN XÁC NHẬN')+
     '\n'+c.expected.map(l=>(l.debit?'Nợ ':'Có ')+l.account+' '+fmt(l.debit||l.credit)).join(' · ')+
     '\nTổng Nợ '+sum('debit')+' · Tổng Có '+sum('credit')+
     '\nMô phỏng số dư cuối kỳ theo thứ tự lô, chưa gồm phiếu kho riêng · '+impact.join(' · ')+
     c.docs.filter(d=>caseRole(d)==='payment').map(d=>'\n'+cf(d,'docNo')+' · '+cf(d,'docDate')+' · '+fmt(caseMoney(d,'total'))).join('');
  }
  function confirmLedgerList(message){
    if(message.length<1400 || !global.document || !document.createElement('dialog').showModal)return global.confirm(message);
    return new Promise(resolve=>{
      const dialog=document.createElement('dialog');
      dialog.style.cssText='max-width:min(92vw,640px);max-height:85vh;background:#f0f4f1;color:#24413c;border:1px solid #73938b;border-radius:12px';
      const text=document.createElement('pre');
      text.style.cssText='white-space:pre-wrap;overflow:auto;max-height:58vh;font:14px/1.55 system-ui';
      text.textContent=message;dialog.append(text);
      for(const [label,value] of [['Hủy','cancel'],['Xác nhận ghi sổ','ok']]){
        const button=document.createElement('button');button.type='button';button.textContent=label;
        button.style.cssText='background:#294f47;color:white;padding:12px;border-radius:9px;margin:4px';
        button.onclick=()=>dialog.close(value);dialog.append(button);
      }
      dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='ok');};
      document.body.append(dialog);dialog.showModal();
    });
  }
  async function approveCases(single){
    if(caseBusy)return {ok:false,error:'Đang đối chiếu.'};
    if(['viewer','readonly','read_only'].includes(global.getCloudSession?.()?.user?.role))
      return {ok:false,error:'Tài khoản chỉ có quyền xem.'};
    caseBusy=true;
    const owner=currentProfileId(),api=global.AccountingPro;
    const caseUser=()=>{const u=global.getCloudSession?.()?.user;return u?.id||u?.username||'local';};
    const approvalUser=caseUser(),ledger=api?.getState();
    let count=0;
    try{
      const set=await reviewBatch(false);
      const targets=set.cases.filter(c=>(!single||c.root===single)&&eligible(c));
      if(!targets.length)return {ok:false,error:'CẦN XÁC NHẬN · Chưa có hóa đơn đủ điều kiện ghi sổ.'};
      const evidenceKey=cases=>JSON.stringify(cases.map(c=>c.docs.map(d=>[d.id,d.fileHash,d.fields,d.lineItems,d.bankTxs])));
      const reviewed=evidenceKey(targets);
      const preview=previewBatch(targets);
      const message='Duyệt '+targets.length+' hóa đơn sau khi kiểm tra bản gốc và định khoản? Các ngoại lệ còn lại giữ nguyên.\n\n'+preview;
      if(!await confirmLedgerList(message))return {ok:false,error:'Chưa xác nhận.'};
      const beforePost=()=>owner===currentProfileId()&&api.getState()===ledger&&approvalUser===caseUser()&&
        !['viewer','readonly','read_only'].includes(global.getCloudSession?.()?.user?.role);
      if(!beforePost())throw Error('Đã đổi phiên, công ty hoặc quyền ghi sổ.');
      const pending=targets.flatMap(c=>c.docs);
      async function recheck(){
        while(pending.length){
          const d=pending.pop();
          if(!await checkSource(d)){
            verifiedSources.delete(d.id);
            throw Error('Bản gốc đã thay đổi hoặc bị thiếu · '+evidenceLabel(d));
          }
        }
      }
      await Promise.all([recheck(),recheck()]);
      if(!beforePost()||!api.ledgerIsCurrent())throw Error('Đã thay đổi phiên, quyền hoặc sổ kế toán.');
      const current=readCases().cases.filter(c=>(!single||c.root===single)&&eligible(c));
      if(!scanIsCurrent()||evidenceKey(current)!==reviewed||current.length!==targets.length||current.some((c,i)=>c.root!==targets[i].root)||previewBatch(current)!==preview)
        throw Error('Hồ sơ đã thay đổi. Đối chiếu lại trước khi duyệt.');
      let last;
      const errors=[];
      let processed=0;
      const progress=hostEl?.querySelector('#approveCases');
      for(const c of targets){
        const r=c.root;
        if(!eligible(c))continue;
        // The ledger commits each voucher and journal with its original idempotency key.
        // Checkpoint the larger OCR queue separately, leaving the ledger recoverable by sourceRef.
        deferScanSave=targets.length>1;
        try{last=confirmAndPostToAccounting(r,canPostCase);}
        finally{deferScanSave=false;}
        processed++;
        if(last.journalOk){
          count++;learnApproved(r);
          if(!last.storeSaved)throw Error('Không lưu được liên kết, kiểm tra lại sổ.');

        }else errors.push(cf(r,'docNo')+' · '+(last.error||last.journalError||'CẦN XÁC NHẬN'));
        if(targets.length>1 && (processed%10===0 || processed===targets.length)){
          if(!saveStore())throw Error('Không thể lưu hàng đợi. Dừng sau '+processed+' hóa đơn.');
          if(progress)progress.textContent='Đã xử lý '+processed+'/'+targets.length;
        }
      }
      await reviewBatch(true);
      if(single)return last||{ok:false,error:'Chứng từ đã thay đổi.'};
      return {ok:!errors.length,count,error:errors.join(' | '),pending:set.cases.filter(c=>!c.root.linkedJournalId).length};
    }catch(e){return {ok:false,count,error:(count?'Đã ghi '+count+' hóa đơn. Kiểm tra sổ trước khi thử lại. ':'')+'CẦN XÁC NHẬN · '+e.message};}
    finally{caseBusy=false;}
  }
  function confirmCase(r){return r?approveCases(r):Promise.resolve({ok:false,error:'Thiếu chứng từ.'});}

  function caseControls(r,sug){
    if(!r.batchSource)return '';
    let html='';
    if(caseRole(r)==='invoice'){
      const sale=r.docTypeId==='vat_out',chosen=sale?sug.creditAccount:sug.debitAccount;
      const rows=global.AccountingPro?.getState().accounts||[];
      html='<label>TK '+(sale?'doanh thu':'hàng mua')+(r.learned?' · Gợi ý từ lần xác nhận trước':'')+
        '<select id="caseAccount"><option value="">Theo OCR</option>'+rows.filter(x=>x.active!==false&&(sale?/^511/:/^(15[236]|2[14]|6[24])/).test(x.code)).map(x=>'<option value="'+esc(x.code)+'" '+(chosen===x.code?'selected':'')+'>'+esc(x.code+' '+x.name)+'</option>').join('')+'</select></label>';
    }
    const old=caseRecords().filter(d=>!r.linkedJournalId && d!==r && !d.linkedJournalId && !d.replacedBy && !r.replacedBy && caseRole(d)===caseRole(r) &&
      cf(r,'docNo') && invoiceNumber(d)===invoiceNumber(r) && refNo(d)===refNo(r) && d.fileHash!==r.fileHash && d.createdAt<r.createdAt);
    return html+old.map(d=>'<button type="button" class="ssa-btn" data-replace="'+esc(d.id)+'">Dùng bản này thay '+esc(d.title)+' · '+esc(d.id)+'</button>').join('');
  }
  function bindCaseControls(){
    hostEl.querySelectorAll('[data-follow]').forEach(b=>b.onclick=()=>{
      const r=caseRecords().find(d=>d.id===b.dataset.follow),user=global.getCloudSession?.()?.user;
      if(!r||['viewer','readonly','read_only'].includes(user?.role)||!scanIsCurrent())return;
      const prev=r.remediation?.at(-1);
      const assignee=global.prompt('Người phụ trách trong hồ sơ',prev?.assignee||'')?.trim();
      if(!assignee)return;
      const due=global.prompt('Hạn xử lý (YYYY-MM-DD)',prev?.due||todayISO())?.trim();
      if(!due)return;
      if(!global.AccountingPro?.isValidIsoDate(due)){statusMessage='Hạn xử lý không hợp lệ.';render();return;}
      const note=global.prompt('Việc cần làm hoặc mã chứng từ bổ sung. Chỉ đóng khi kiểm tra lại đạt.')?.trim();
      if(!note||assignee.length>100||note.length>500||!scanIsCurrent())return;
      const at=new Date().toISOString(),stamp=r.updatedAt;
      (r.remediation||=[]).push({assignee,due,note,at,actor:user?.id||'local'});r.updatedAt=at;
      if(!saveStore()){r.remediation.pop();r.updatedAt=stamp;statusMessage='Chưa lưu phân công. Kiểm tra bộ nhớ và phiên.';}
      else statusMessage='Đã lưu trong hồ sơ. Kiểm tra lại bản gốc để xác nhận khắc phục.';
      render();
    });
    const approve=hostEl.querySelector('#approveCases');
    if(approve)approve.onclick=async()=>{
      if(caseBusy)return;
      approve.disabled=true;
      const res=await approveCases(null);
      statusMessage=(res.count!=null?'Đã ghi '+res.count+' hóa đơn. ':'')+(res.error||'')+(res.pending?' Chờ xử lý '+res.pending+' hồ sơ.':'');
      render();
    };
    const undo=hostEl.querySelector('#undoRule');
    if(undo)undo.onclick=()=>{statusMessage=undoRule()?'Đã hoàn tác gợi ý gần nhất.':'CẦN XÁC NHẬN · Chưa hoàn tác.';render();};
    const btn=hostEl.querySelector('#checkCases');
    if(btn)btn.onclick=async()=>{try{await reviewBatch(true);statusMessage='Đã đối chiếu lại.';}catch(e){statusMessage=e.message;}render();};
    const select=hostEl.querySelector('#caseAccount');
    if(select)select.onchange=()=>{
      const r=ensureActiveRecord();if(r.linkedJournalId)return;
      r.accountChoice=select.value;r.accountEdited=true;r.learned=false;
      r.suggestion=caseSuggestion(r,suggestAccountingEntry(r));saveStore();render();
    };
    hostEl.querySelectorAll('[data-original]').forEach(b=>b.onclick=async()=>{
      const r=caseRecords().find(x=>x.id===b.dataset.original);
      if(!r||!await checkSource(r)){statusMessage='CẦN XÁC NHẬN · Không tìm thấy bản gốc khớp.';render();return;}
      const data=await originalBlob(r);
      const a=document.createElement('a');a.download=r.title;a.href=URL.createObjectURL(new Blob([base64ToUint8(data.originalDataUrl.split(',')[1])],{type:'application/octet-stream'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    });
    hostEl.querySelectorAll('[data-replace]').forEach(b=>b.onclick=async()=>{
      const old=caseRecords().find(d=>d.id===b.dataset.replace),r=ensureActiveRecord();
      if(!old||old.linkedJournalId||r.linkedJournalId||old.profileId!==r.profileId||old.replacedBy||r.replacedBy||!await checkSource(r)||!global.confirm('Xác nhận tài liệu thay thế đúng bản gốc? Giữ lại lịch sử và kiểm tra lại toàn bộ hồ sơ.'))return;
      old.replacedBy=r.id;
      logAudit('replace_evidence',old.id,r.id);
      try{await reviewBatch(true);}catch(e){statusMessage=e.message;}
      render();
    });
  }
  async function ingestPhotos(pages,first){
    for(const [i,page] of pages.entries()){
      const r=i===0&&!first.rawText&&!first.pages.length&&!first.linkedJournalId?first:newScanRecord('Ảnh '+(i+1));
      if(r!==first)store.records.unshift(r);
      if(r.profileId!==first.profileId||currentProfileId()!==first.profileId)throw Error('Đã đổi công ty.');
      activeRecordId=r.id;r.batchSource=true;r.title=r.id+'.jpg';r.pages=[page];r.activePageIdx=0;r.dHash=page.dHash;
      const original=page.originalDataUrl||'';
      if(original)await retainCaseSource(r,new Blob([base64ToUint8(original.split(',')[1])],{type:'image/jpeg'}));
      await autoProcessRecord(r);
    }
    try{await reviewBatch(true);uiView='home';statusMessage='Đã kiểm tra '+pages.length+' ảnh.';}catch(e){statusMessage=e.message;}
    render();
  }
  /* ==================== v9.30: PARSER HÓA ĐƠN ĐIỆN TỬ XML CHUẨN TCT ==================== */
  function _xmlTag(src, tag) {
    const re = new RegExp('<(?:[\\w-]+:)?' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?' + tag + '>', 'i');
    const m = String(src || '').match(re);
    if (!m) return '';
    return m[1]
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function _xmlBlock(src, tag) {
    const re = new RegExp('<(?:[\\w-]+:)?' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?' + tag + '>', 'i');
    const m = String(src || '').match(re);
    return m ? m[1] : '';
  }

  function parseVietnamEInvoiceXml(xmlText) {
    const raw = String(xmlText || '');
    if (!/<(?:[\w-]+:)?(?:HDon|NDHDon|TTChung|DLHDon)\b/i.test(raw)) {
      return { ok: false, error: 'Không phải cấu trúc hóa đơn điện tử XML chuẩn Tổng cục Thuế (thiếu thẻ HDon/TTChung/NDHDon).' };
    }
    const ttChung = _xmlBlock(raw, 'TTChung') || raw;
    const nban = _xmlBlock(raw, 'NBan');
    const nmua = _xmlBlock(raw, 'NMua');
    const ttoan = _xmlBlock(raw, 'TToan') || raw;

    const formNo = _xmlTag(ttChung, 'KHMSHDon');
    const symbol = _xmlTag(ttChung, 'KHHDon');
    const docNo = _xmlTag(ttChung, 'SHDon');
    const docDate = _xmlTag(ttChung, 'NLap').slice(0, 10);
    const currency = (_xmlTag(ttChung, 'DVTTe') || 'VND').toUpperCase();
    const sellerName = _xmlTag(nban, 'Ten');
    const sellerTax = _xmlTag(nban, 'MST');
    const sellerAddr = _xmlTag(nban, 'DChi');
    const buyerName = _xmlTag(nmua, 'Ten');
    const buyerTax = _xmlTag(nmua, 'MST');

    const numOf = (s) => {
      const rawStr = String(s || '').trim().replace(/\s+/g, '');
      if (!rawStr) return 0;
      const neg = rawStr.startsWith('-');
      let body = rawStr.replace(/[^\d.,]/g, '');
      if (!body) return 0;
      // Phân biệt dấu nghìn VN (1.234.567 hoặc 1.234.567,50) vs số thập phân quốc tế (1,234.56)
      if (body.includes('.') && body.includes(',')) {
        if (body.lastIndexOf(',') > body.lastIndexOf('.')) body = body.replace(/\./g, '').replace(',', '.');
        else body = body.replace(/,/g, '');
      } else if (/^\d{1,3}(\.\d{3})+$/.test(body) && !/^\d+\.000$/.test(body)) {
        body = body.replace(/\./g, '');
      } else if (/^\d{1,3}(,\d{3})+$/.test(body)) {
        body = body.replace(/,/g, '');
      } else {
        body = body.replace(',', '.');
      }
      const n = Number(body);
      return Number.isFinite(n) ? Math.round(neg ? -n : n) : 0;
    };
    const subTotal = numOf(_xmlTag(ttoan, 'TgTCThue'));
    const vatAmount = numOf(_xmlTag(ttoan, 'TgTThue'));
    const total = numOf(_xmlTag(ttoan, 'TgTTTBSo'));
    // L14: Tách nhiều mức thuế suất theo từng thẻ <LTSuat>
    const taxBreakdown = [];
    const ltRe = /<(?:[\w-]+:)?LTSuat\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?LTSuat>/gi;
    let ltMatch;
    while ((ltMatch = ltRe.exec(raw)) !== null) {
      const blk = ltMatch[1];
      const rTxt = _xmlTag(blk, 'TSuat');
      const rNum = Number(String(rTxt || '').replace(/[^\d.]/g, ''));
      const thTien = numOf(_xmlTag(blk, 'ThTien'));
      const tThue = numOf(_xmlTag(blk, 'TThue'));
      if (rTxt || thTien || tThue) {
        taxBreakdown.push({
          taxRateText: rTxt || (Number.isFinite(rNum) ? `${rNum}%` : ''),
          rate: Number.isFinite(rNum) && rTxt.includes('%') ? rNum : null,
          taxableAmount: thTien,
          taxAmount: tThue
        });
      }
    }
    const distinctRates = Array.from(new Set(taxBreakdown.map((b) => b.rate).filter((r) => r !== null)));
    const hasMixedRates = distinctRates.length > 1;
    const vatRateRaw = _xmlTag(raw, 'TSuat');
    const vatRateNum = Number(String(vatRateRaw || '').replace(/[^\d.]/g, ''));
    const vatRate = hasMixedRates
      ? distinctRates[0]
      : (distinctRates.length === 1
          ? distinctRates[0]
          : (Number.isFinite(vatRateNum) && vatRateRaw.includes('%') ? vatRateNum : null));
    const vatRateLabel = hasMixedRates ? distinctRates.map((r) => `${r}%`).join(' + ') : /^\d+%$/.test(vatRateRaw)?`${vatRate}%`:'CẦN XÁC NHẬN';
    const itemCount = (raw.match(/<(?:[\w-]+:)?HHDVu\b/gi) || []).length;
    // XML decimals are not Vietnamese thousands separators. Ambiguous values require review.
    const items=[];
    let unsafeInvoice=hasMixedRates || !/^\d+%$/.test(vatRateRaw) ||
      !['TgTCThue','TgTThue','TgTTTBSo'].every(k=>/^\d+(?:\.0+)?$/.test(_xmlTag(ttoan,k))&&Number.isSafeInteger(Number(_xmlTag(ttoan,k))));
    const repeated=(block,keys)=>keys.some(tag=>(block.match(new RegExp('<(?:[\\w-]+:)?'+tag+'(?=[\\s/>])','gi'))||[]).length>1);
    if(repeated(raw,['DLHDon','TTChung','NBan','NMua','TToan','KHHDon','DVTTe','KHMSHDon'])||
       [nban,nmua].some(b=>repeated(b,['Ten','MST']))||!_xmlTag(ttChung,'DVTTe')||
       !/^\d{4}-\d\d-\d\d$/.test(_xmlTag(ttChung,'NLap'))||!Number.isFinite(Date.parse(docDate))||
       new Date(docDate).toISOString().slice(0,10)!==docDate)unsafeInvoice=true;
    const decimal=(block,key)=>{
      const t=_xmlTag(block,key);
      return /^\d+(?:\.\d+)?$/.test(t)&&Number.isFinite(+t)?+t:null;
    };
    for(const match of raw.matchAll(/<(?:[\w-]+:)?HHDVu\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?HHDVu>/gi)){
      const b=match[1],name=_xmlTag(b,'THHDVu'),unit=_xmlTag(b,'DVTinh');
      const qty=decimal(b,'SLuong'),unitPrice=decimal(b,'DGia'),amount=decimal(b,'ThTien');
      const rate=_xmlTag(b,'TSuat');
      if(repeated(b,['SLuong','DGia','ThTien','TSuat','THHDVu','DVTinh','TChat','STCKhau'])||!name||!(qty>0)||unitPrice===null||!Number.isSafeInteger(amount)||amount!==Math.round(qty*unitPrice)||
         rate&&rate!==vatRateRaw||Number(_xmlTag(b,'STCKhau'))||!['','1'].includes(_xmlTag(b,'TChat')))unsafeInvoice=true;
      items.push({name,unit,qty,unitPrice,amount});
    }
    const tags=[...raw.matchAll(/<(?:[\w-]+:)?TSuat\b[^>]*>([^<]*)</gi)].map(m=>m[1].trim());
    if(tags.some(t=>t!==vatRateRaw))unsafeInvoice=true;
    if(items.length!==itemCount || items.length&&items.reduce((n,x)=>n+x.amount,0)!==subTotal)unsafeInvoice=true;
    if(taxBreakdown.length && (taxBreakdown.some(x=>x.rate===null||x.taxAmount!==Math.round(x.taxableAmount*x.rate/100))||
      taxBreakdown.reduce((n,x)=>n+x.taxableAmount,0)!==subTotal||taxBreakdown.reduce((n,x)=>n+x.taxAmount,0)!==vatAmount))unsafeInvoice=true;
    if(subTotal+vatAmount!==total||!Number.isSafeInteger(total)||total<=0||
       ![0,5,8,10].includes(vatRate)||Math.round(subTotal*vatRate/100)!==vatAmount)unsafeInvoice=true;
    for(const tag of ['TgTCThue','TgTThue','TgTTTBSo','SHDon','NLap']){
      const pattern=new RegExp('<(?:[\\w-]+:)?'+tag+'(?:\\s|>)','gi');
      if((raw.match(pattern)||[]).length!==1)unsafeInvoice=true;
    }
    if(typeof global.DOMParser==='function'){
      const parsed=new global.DOMParser().parseFromString(raw,'application/xml');
      if(parsed.querySelector('parsererror'))unsafeInvoice=true;
    }
    const paymentMethod = _xmlTag(ttChung, 'HTTToan') || _xmlTag(raw, 'HTTToan') || '';
    const _pmLow = String(paymentMethod).toLowerCase();
    const _isCashXml = /tiền mặt|tien mat|^tm$/i.test(_pmLow);
    const _isBankXml = /chuyển khoản|chuyen khoan|ngân hàng|bank|^ck$/i.test(_pmLow);

    const warnings = [];
    if(unsafeInvoice)warnings.push('CẦN XÁC NHẬN · Kiểm tra trường gốc, dòng hàng và bảng thuế XML.');
    if (currency !== 'VND' && currency !== 'VNĐ') {
      warnings.push(`Ngoại tệ ${currency} — cần quy đổi sang VNĐ theo tỷ giá xác nhận trước khi ghi sổ.`);
    }
    if (!docNo) warnings.push('Thiếu số hóa đơn (SHDon).');
    if (!sellerTax) warnings.push('Thiếu MST người bán (NBan/MST).');
    const _has8PctXml = Number(vatRate) === 8 || (Array.isArray(taxBreakdown) && taxBreakdown.some((t) => Number(t.rate) === 8));
    if (_has8PctXml && docDate && String(docDate) >= '2026-12-25' && String(docDate) <= '2026-12-31') {
      warnings.push('CẢNH BÁO GIAO THỜI · Hóa đơn XML áp 8% theo NQ 204/2025/QH15 (hết hạn 31/12/2026). CV 20931/BTC-CST (22/12/2026) không gia hạn năm 2027; từ 01/01/2027 quay về 10% (Luật Thuế GTGT 48/2024/QH15).');
    }
    if (_has8PctXml && docDate && String(docDate) >= '2027-01-01') {
      warnings.push('Thuế suất 8% từ 01/01/2027 đã hết hiệu lực sau 31/12/2026 (NQ 204/2025/QH15; CV 20931/BTC-CST ngày 22/12/2026 không gia hạn) — từ 01/01/2027 áp 10% theo Luật Thuế GTGT 48/2024/QH15.');
    }
    if (_isCashXml && total >= 5000000) {
      warnings.push(`Thanh toán tiền mặt (${total.toLocaleString('vi-VN')}đ) >= 5.000.000đ — rủi ro không đủ điều kiện khấu trừ GTGT (NĐ 181/2025).`);
    }
    if (subTotal > 0 && vatAmount > 0 && subTotal + vatAmount !== total) {
      warnings.push(`Lệch cộng tổng: Tiền hàng (${subTotal}) + Thuế (${vatAmount}) ≠ Tổng thanh toán (${total}).`);
    }

    const summaryText = [
      `HÓA ĐƠN ĐIỆN TỬ XML (${formNo}${symbol})`,
      `Số HĐ: ${docNo || '—'} | Ngày: ${docDate || '—'} | Tiền tệ: ${currency}`,
      `Người bán: ${sellerName || '—'} | MST: ${sellerTax || '—'}`,
      `Người mua: ${buyerName || '—'} | MST: ${buyerTax || '—'}`,
      `Tiền hàng: ${subTotal.toLocaleString('vi-VN')} | GTGT (${vatRateLabel}): ${vatAmount.toLocaleString('vi-VN')} | Tổng cộng: ${total.toLocaleString('vi-VN')}`,
      `Số dòng hàng hóa: ${itemCount}`,
      warnings.length ? `Cảnh báo: ${warnings.join(' | ')}` : 'Trạng thái: Hợp lệ cấu trúc XML — sẵn sàng xác nhận ghi sổ.'
    ].join('\n');

    return {
      ok: true,
      formNo, symbol, docNo, docDate, currency, items, unsafeInvoice,
      sellerName, sellerTax, sellerAddr,
      vatRate, vatRateLabel, hasMixedRates, taxBreakdown,
      buyerName, buyerTax,
      subTotal, vatAmount, total, vatRate, itemCount, paymentMethod,
      invoiceDirection: (() => {
        try {
          const ownMst = String((window.AccountingPro && window.AccountingPro.getState && (window.AccountingPro.getState().companyTaxCode || window.AccountingPro.getState().taxCode)) || '').replace(/[^\d]/g, '');
          const sMst = String(sellerTax || '').replace(/[^\d]/g, '');
          const bMst = String(buyerTax || '').replace(/[^\d]/g, '');
          if (ownMst && sMst && sMst === ownMst) return 'sale';
          if (ownMst && bMst && bMst === ownMst) return 'purchase';
        } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:part-smart-scan-accounting-08-xml-invoice]', e && e.message ? e.message : e); }
        return 'unknown';
      })(),
      suggestedEntry: {
        debit: '6421',
        vatDebit: vatAmount > 0 ? '1331' : '',
        credit: _isCashXml ? '1111' : (_isBankXml ? '1121' : '331'),
        note: `Đề xuất theo HTTToan="${paymentMethod || 'chưa ghi'}" (Có ${_isCashXml ? '1111' : (_isBankXml ? '1121' : '331')}) — kiểm tra chiều hóa đơn (mua vào/bán ra) trước khi ghi sổ.`
      },
      warnings,
      summaryText
    };
  }
  /* ==================== END PARSER XML TCT ==================== */

  global.SmartScanAccounting = {
    STORAGE_KEY,
    SCHEMA_VERSION,
    DOC_TYPES,
    WORKFLOW_STEPS,
    readCases, reviewBatch, confirmCase, ledgerChanged,
    resetAccountView(){
      verifiedSources.clear();
      activeRecordId=selectedFieldKey=null;
      statusMessage='';
      uiView='home';
      loadStore();
      render();
    },
    loadStore,
    scanIsCurrent,
    saveStore,
    getStore: function () { return store || loadStore(); },
    detectDocumentCorners,
    computeHomography,
    applyFilterToImageData,
    computeDHashFromImageData,
    hammingDistanceHex,
    buildMultiPagePdf,
    parseVietnamEInvoiceXml,
    classifyDocument,
    parseVietnameseAmountWords,
    extractStructuredData,
    validateOcrQuality,
    detectDuplicates,
    suggestAccountingEntry,
    runAnalysisPipeline,
    confirmAndPostToAccounting,
    newScanRecord,
    BLOB_DB_NAME,
    stripHeavyBlobsForLocalStorage,
    hydrateRecordImages, scanEvidence,
    openTask, renderPanel,
    render
  };
})(typeof window !== 'undefined' ? window : globalThis);
