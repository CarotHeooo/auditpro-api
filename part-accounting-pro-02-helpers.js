  // ==================== HELPERS ====================
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtNum(n) {
    const v = Math.round(Number(n) || 0);
    const sign = v < 0 ? '-' : '';
    return sign + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function fmt(n) {
    return fmtNum(n) + 'đ';
  }

  function uid(prefix) {
    let rnd = '';
    try {
      const buf = new Uint8Array(8);
      (global.crypto || crypto).getRandomValues(buf);
      rnd = Array.from(buf).map((b) => b.toString(36).padStart(2, '0')).join('');
    } catch (e) { rnd = Math.random().toString(36).slice(2, 12); }
    return prefix + '_' + Date.now().toString(36) + '_' + rnd;
  }

  function checksumString(str) {
    // cyrb53 — kiểm tra toàn vẹn sao lưu (không phải chữ ký mật mã)
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }

  function todayISO() {
    const d = new Date();
    const off = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - off).toISOString().slice(0, 10);
  }

  function notify(msg, type) {
    if (typeof global.toast === 'function') {
      global.toast(msg, type || 'info');
    } else if (global.console) {
      // Kept out of console.log to protect financial data.
    }
  }

  function addAccLog(action, detail) {
    if (!state) loadState();
    state.logs.unshift({
      id: uid('al'),
      at: new Date().toISOString(),
      action: String(action || ''),
      detail: String(detail || '').slice(0, 300)
    });
    if (state.logs.length > 500) state.logs.length = 500;
  }

  function quarantineCorrupt(raw) {
    try {
      const key = storageKeyForWorkspace(getActiveWorkspaceId()) + '_corrupt_' + new Date().toISOString().replace(/[:.]/g, '-');
      getStorage().setItem(key, raw);
      return key;
    } catch (e) { return ''; }
  }

  function migrateState(st) {
    if (!st.selfReview || typeof st.selfReview !== 'object' || Array.isArray(st.selfReview)) st.selfReview = {};
    if (typeof st.lastAutoBackupAt !== 'string') st.lastAutoBackupAt = '';
    if (!Array.isArray(st.workingPapers)) st.workingPapers = [];
    if (!Array.isArray(st.bankStatements)) st.bankStatements = [];
    // Bổ sung TK mặc định còn thiếu (không ghi đè TK/số dư người dùng đã tạo)
    try {
      const seed = seedAccountsForRegime(st.regime || 'TT99_2025');
      const have = new Set((st.accounts || []).map((a) => a && a.code));
      seed.forEach((a) => { if (!have.has(a.code)) st.accounts.push(a); });
      st.accounts.sort((a, b) => String(a.code).localeCompare(String(b.code)));
    } catch (e) {}
    // Cập nhật giảm trừ gia cảnh mặc định cũ (11tr/4,4tr) sang mức 2026 nếu người dùng chưa tự sửa
    const pp = st.payrollPolicy;
    if (pp && !(Number(pp.insCapBhxhBhyt) > 0)) pp.insCapBhxhBhyt = 50600000;
    if (pp && !(Number(pp.insCapBhtn) > 0)) pp.insCapBhtn = 106200000;
    if (pp && Number(pp.personalDeduction) === 11000000 && Number(pp.dependentDeduction) === 4400000) {
      pp.personalDeduction = 15500000;
      pp.dependentDeduction = 6200000;
      pp.effectiveDate = '2026-01-01';
      pp.note = 'Đã tự cập nhật giảm trừ gia cảnh 2026: 15,5tr bản thân, 6,2tr/người phụ thuộc (NQ 110/2025/UBTVQH15).';
    }
    return st;
  }

  // Compare the exact serialized snapshot, including writes from cloud restore/another tab.
  let ledgerKey, ledgerSnapshot, stagingScan=false;
  function loadState() {
    ledgerKey=storageKeyForWorkspace(getActiveWorkspaceId());
    ledgerSnapshot=undefined;
    let raw = null;
    try { const ls = getStorage(); raw = ls.getItem(ledgerKey); ledgerSnapshot=raw??null; } catch (e) {}
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.accounts)) {
          state = migrateState(Object.assign(defaultState(), parsed));
          return state;
        }
        throw new Error('bad-shape');
      } catch (e) {
        const key = quarantineCorrupt(raw);
        state = defaultState();
        state.recoveryNotice = 'Dữ liệu kế toán lưu trữ bị hỏng. Bản gốc đã được cách ly tại khóa ' + (key || '(không ghi được bản cách ly)') + ' — KHÔNG bị xóa. Hãy xuất/khôi phục từ bản sao lưu trước khi nhập mới.';
        return state;
      }
    }
    state = defaultState();
    return state;
  }

  function ledgerIsCurrent() {
    try {
      return ledgerKey===storageKeyForWorkspace(getActiveWorkspaceId()) &&
        ledgerSnapshot===(getStorage().getItem(ledgerKey)??null);
    } catch (_) { return false; }
  }

  function saveState() {
    if(stagingScan)return true;
    if(!ledgerIsCurrent() || state?.recoveryNotice){
      notify('Chưa lưu. Dữ liệu bị lỗi hoặc đã đổi ở cửa sổ khác. Tải lại đúng công ty và kiểm tra bản sao lưu.', 'error');
      return false;
    }
    const previous=state?.updatedAt;
    try {
      const ls = getStorage();
      if (!ls) { notify('Trình duyệt không hỗ trợ lưu trữ cục bộ — không thể lưu bền vững.', 'error'); return false; }
      if (state && typeof state === 'object') state.updatedAt = new Date().toISOString();
      const data=JSON.stringify(state);
      ls.setItem(ledgerKey,data);
      ledgerSnapshot=data;
      return true;
    } catch (e) {
      if(state)state.updatedAt=previous;
      notify('Không thể lưu dữ liệu kế toán (bộ nhớ đầy). Thao tác đã được hoàn tác.', 'error');
      return false;
    }
  }


