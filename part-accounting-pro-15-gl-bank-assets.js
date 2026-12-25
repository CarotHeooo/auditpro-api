  /* ==================== v9.73: GL CSV, SAO KÊ, MA TRẬN KIỂM TOÁN, SIGN-OFF, TSCĐ/CCDC ==================== */
  function revenueCostCheck() {
    if (!state) loadState();
    let revenue511 = 0, cogs632 = 0;
    (state.journalEntries || []).forEach((e) => {
      if (!isPostedJE(e) || e.isClosing) return;
      if (state.periodStart && state.periodEnd && e.date && (e.date < state.periodStart || e.date > state.periodEnd)) return;
      (e.lines || []).forEach((ln) => {
        const code = String(ln.account || '');
        if (code.startsWith('511')) revenue511 += (Number(ln.credit) || 0) - (Number(ln.debit) || 0);
        if (code.startsWith('632')) cogs632 += (Number(ln.debit) || 0) - (Number(ln.credit) || 0);
      });
    });
    return { revenue511: Math.round(revenue511), cogs632: Math.round(cogs632), ok: !(revenue511 > 0 && cogs632 <= 0) };
  }

  function _normHeader(h) {
    return String(h || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');
  }
  function _csvTable(text) {
    const raw = String(text || '').replace(/^\uFEFF/, '');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (!lines.length) return { headers: [], rows: [] };
    const head = lines[0];
    const delim = head.includes('\t') ? '\t' : ((head.split(';').length > head.split(',').length) ? ';' : ',');
    const headers = _splitDelimitedLine(head, delim).map(_normHeader);
    const rows = lines.slice(1).map((l) => _splitDelimitedLine(l, delim));
    return { headers, rows };
  }
  function _colIdx(headers, keys) {
    for (const k of keys) { const i = headers.indexOf(k); if (i >= 0) return i; }
    return headers.findIndex((h) => keys.some((k) => h.includes(k)));
  }

  function parseBulkJournalCsv(text) {
    const { headers, rows } = _csvTable(text);
    const iCode = _colIdx(headers, ['mabt', 'sobt', 'code', 'sochungtu', 'chungtu']);
    const iDate = _colIdx(headers, ['ngay', 'date', 'ngayhachtoan']);
    const iDesc = _colIdx(headers, ['diengiai', 'noidung', 'desc']);
    const iAcc = _colIdx(headers, ['tk', 'taikhoan', 'account', 'sotk']);
    const iDebitAcc = _colIdx(headers, ['tkno', 'taikhoanno', 'debitaccount', 'notk']);
    const iCreditAcc = _colIdx(headers, ['tkco', 'taikhoanco', 'creditaccount', 'cotk']);
    const iAmount = _colIdx(headers, ['sotien', 'amount', 'tien', 'giatri', 'tongtien']);
    const iDebit = _colIdx(headers, ['no', 'debit', 'psno', 'phatsinhno']);
    const iCredit = _colIdx(headers, ['co', 'credit', 'psco', 'phatsinhco']);
    const isSingleLineFormat = (iDebitAcc >= 0 && iCreditAcc >= 0 && iAmount >= 0);
    const groups = new Map();
    let skipped = 0;
    rows.forEach((r, idx) => {
      const code = (iCode >= 0 ? String(r[iCode] || '').trim() : '') || (isSingleLineFormat ? `GL-CSV-${idx + 1}` : '');
      const date = _normalizeImportDate(iDate >= 0 ? r[iDate] : '');
      if (isSingleLineFormat) {
        const dAcc = String(r[iDebitAcc] || '').trim();
        const cAcc = String(r[iCreditAcc] || '').trim();
        const amt = parseMoneyVN(r[iAmount]);
        if (!code || !isValidIsoDate(date) || !dAcc || !cAcc || dAcc === cAcc || !Number.isFinite(amt) || amt <= 0) { skipped++; return; }
        const key = code + '|' + date;
        if (!groups.has(key)) groups.set(key, { code, date, desc: iDesc >= 0 ? String(r[iDesc] || '').trim() : '', lines: [] });
        const g = groups.get(key);
        if (!g.desc && iDesc >= 0) g.desc = String(r[iDesc] || '').trim();
        g.lines.push({ account: dAcc, debit: amt, credit: 0 });
        g.lines.push({ account: cAcc, debit: 0, credit: amt });
        return;
      }
      const acc = iAcc >= 0 ? String(r[iAcc] || '').trim() : '';
      const rawDebit = iDebit >= 0 ? String(r[iDebit] ?? '').trim() : '';
      const rawCredit = iCredit >= 0 ? String(r[iCredit] ?? '').trim() : '';
      const debit = rawDebit === '' ? 0 : parseMoneyVN(rawDebit);
      const credit = rawCredit === '' ? 0 : parseMoneyVN(rawCredit);
      if (rawDebit !== '' && !Number.isFinite(debit)) { skipped++; return; }
      if (rawCredit !== '' && !Number.isFinite(credit)) { skipped++; return; }
      if (!code || !isValidIsoDate(date) || !acc || (debit === 0 && credit === 0)) { skipped++; return; }
      const key = code + '|' + date;
      if (!groups.has(key)) groups.set(key, { code, date, desc: iDesc >= 0 ? String(r[iDesc] || '').trim() : '', lines: [] });
      const g = groups.get(key);
      if (!g.desc && iDesc >= 0) g.desc = String(r[iDesc] || '').trim();
      g.lines.push({ account: acc, debit: Number.isFinite(debit) ? debit : 0, credit: Number.isFinite(credit) ? credit : 0 });
    });
    return { entries: Array.from(groups.values()), skipped };
  }

  function importBulkJournalCsv(text) {
    if (!state) loadState();
    const parsed = parseBulkJournalCsv(text);
    let added = 0;
    const errors = [];
    parsed.entries.forEach((e) => {
      const res = postJournalEntry({ code: e.code, date: e.date, desc: e.desc || ('Nhập GL ' + e.code), lines: e.lines });
      if (res.ok) added++;
      else errors.push({ code: e.code, errors: res.errors || [res.error || 'Lỗi ghi sổ'] });
    });
    if (added) { saveState(); render(); }
    notify(`Nhập GL: ghi sổ ${added} bút toán, lỗi ${errors.length}, bỏ qua ${parsed.skipped} dòng.`, errors.length ? 'warn' : 'success');
    return { added, failed: errors.length, skipped: parsed.skipped, errors };
  }
  function importBulkJournalFile(inputEl) {
    const file = inputEl && inputEl.files && inputEl.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { try { importBulkJournalCsv(String(reader.result || '')); } finally { inputEl.value = ''; } };
    reader.onerror = () => { notify('Không đọc được file đã chọn.', 'error'); inputEl.value = ''; };
    reader.readAsText(file, 'utf-8');
  }

  const CSV_TEMPLATES = {
    invoices: 'code,docDate,type,partner,amount,vatRate,paymentMethod,desc\nHD-001,2026-12-01,Hóa đơn đầu vào,Công ty ABC,110000000,10,Chuyển khoản,Mua hàng hóa\nHD-002,2026-12-02,Hóa đơn đầu ra,Khách hàng XYZ,220000000,10,Chuyển khoản,Bán hàng hóa\n',
    journal: 'MaBT,Ngay,DienGiai,TK,No,Co\nBT-001,2026-12-01,Bán hàng thu chuyển khoản,1121,110000000,0\nBT-001,2026-12-01,Bán hàng thu chuyển khoản,511,0,100000000\nBT-001,2026-12-01,Bán hàng thu chuyển khoản,3331,0,10000000\nBT-002,2026-12-01,Giá vốn hàng bán,632,70000000,0\nBT-002,2026-12-01,Giá vốn hàng bán,156,0,70000000\n',
    bank: 'Ngay,DienGiai,No,Co,SoDu,ThamChieu\n2026-12-01,Khach hang XYZ chuyen khoan,0,110000000,500000000,FT26120001\n2026-12-02,Phi dich vu ngan hang,110000,0,499890000,FT26120002\n'
  };
  function downloadCsvTemplate(kind) {
    const k = CSV_TEMPLATES[kind] ? kind : 'invoices';
    const blob = new Blob(['\uFEFF' + CSV_TEMPLATES[k]], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Mau_' + k + '_AuditPro.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return k;
  }

  function parseBankStatementCsv(text) {
    const { headers, rows } = _csvTable(text);
    const iDate = _colIdx(headers, ['ngay', 'date', 'ngaygiaodich', 'transactiondate']);
    const iDesc = _colIdx(headers, ['diengiai', 'noidung', 'desc', 'description', 'chiTiet'.toLowerCase()]);
    const iDebit = _colIdx(headers, ['no', 'debit', 'ghiNo'.toLowerCase(), 'sotienchi', 'chi']);
    const iCredit = _colIdx(headers, ['co', 'credit', 'ghiCo'.toLowerCase(), 'sotienthu', 'thu']);
    const iAmt = _colIdx(headers, ['sotien', 'amount', 'phatsinh']);
    const iRef = _colIdx(headers, ['thamchieu', 'ref', 'reference', 'sogiaodich', 'magiaodich']);
    const out = [];
    let skipped = 0;
    rows.forEach((r) => {
      const date = _normalizeImportDate(iDate >= 0 ? r[iDate] : '');
      let amount = NaN;
      const d = iDebit >= 0 ? parseMoneyVN(r[iDebit]) : NaN;
      const c = iCredit >= 0 ? parseMoneyVN(r[iCredit]) : NaN;
      if (Number.isFinite(d) || Number.isFinite(c)) amount = (Number.isFinite(c) ? Math.abs(c) : 0) - (Number.isFinite(d) ? Math.abs(d) : 0);
      else if (iAmt >= 0) amount = parseMoneyVN(r[iAmt]);
      if (!isValidIsoDate(date) || !Number.isFinite(amount) || amount === 0) { skipped++; return; }
      out.push({ date, amount: Math.round(amount), desc: iDesc >= 0 ? String(r[iDesc] || '').trim() : '', ref: iRef >= 0 ? String(r[iRef] || '').trim() : '' });
    });
    return { rows: out, skipped };
  }

  function importBankStatementCsv(text) {
    if (!state) loadState();
    const parsed = parseBankStatementCsv(text);
    if (!Array.isArray(state.bankStatements)) state.bankStatements = [];
    const seen = new Set(state.bankStatements.map((x) => `${x.date}|${Math.round(x.amount)}|${String(x.desc || '').toLowerCase()}|${x.ref || ''}`));
    let added = 0, dupSkipped = 0;
    parsed.rows.forEach((r) => {
      const sig = `${r.date}|${Math.round(r.amount)}|${String(r.desc || '').toLowerCase()}|${r.ref || ''}`;
      if (seen.has(sig)) { dupSkipped++; return; }
      seen.add(sig);
      state.bankStatements.push({ id: uid('bank'), date: r.date, amount: r.amount, desc: r.desc, ref: r.ref, matched: false, reconciled: false, matchedJeCode: '', matchKind: '' });
      added++;
    });
    const res = reconcileBank(state.bankStatements);
    const hitByBank = new Map();
    res.exact.forEach((x) => hitByBank.set(x.bank, { kind: 'exact', code: x.ledger.code }));
    res.partial.forEach((x) => hitByBank.set(x.bank, { kind: 'partial', code: x.ledger.code }));
    state.bankStatements.forEach((row) => {
      const hit = hitByBank.get(row);
      row.matched = !!hit;
      row.reconciled = !!hit;
      row.matchKind = hit ? hit.kind : '';
      row.matchedJeCode = hit ? hit.code : '';
    });
    saveState();
    render();
    const summary = { added, dupSkipped, skipped: parsed.skipped, exact: res.exact.length, partial: res.partial.length, bankOnly: res.bankOnly.length, ledgerOnly: res.ledgerOnly.length, total: state.bankStatements.length };
    notify(`Sao kê: nhập ${added} dòng mới • khớp ${summary.exact + summary.partial} • NH chưa ghi sổ ${summary.bankOnly} • sổ chưa có sao kê ${summary.ledgerOnly}.`, summary.bankOnly ? 'warn' : 'success');
    return summary;
  }
  function importBankStatementFile(inputEl) {
    const file = inputEl && inputEl.files && inputEl.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { try { importBankStatementCsv(String(reader.result || '')); } finally { inputEl.value = ''; } };
    reader.onerror = () => { notify('Không đọc được file đã chọn.', 'error'); inputEl.value = ''; };
    reader.readAsText(file, 'utf-8');
  }

  const AUDIT_AREAS = [
    { id: 'cash', name: 'Tiền & ngân hàng', accounts: ['111', '112'], assertions: ['Hiện hữu (Existence)', 'Đầy đủ (Completeness)', 'Quyền (Rights)', 'Trình bày (Presentation)'] },
    { id: 'receivables', name: 'Phải thu', accounts: ['131', '136', '138'], assertions: ['Hiện hữu', 'Đầy đủ', 'Đánh giá/dự phòng (Valuation)', 'Cắt kỳ (Cut-off)'] },
    { id: 'inventory', name: 'Hàng tồn kho', accounts: ['152', '153', '154', '155', '156'], assertions: ['Hiện hữu', 'Đầy đủ', 'Quyền', 'Đánh giá (NRV/giá gốc)'] },
    { id: 'fixedassets', name: 'TSCĐ & chi phí trả trước 242', accounts: ['211', '213', '214', '242'], assertions: ['Hiện hữu', 'Quyền', 'Đánh giá/khấu hao', 'Đầy đủ'] },
    { id: 'payables', name: 'Phải trả & vay', accounts: ['331', '334', '338', '341'], assertions: ['Đầy đủ', 'Hiện hữu/Nghĩa vụ', 'Đánh giá', 'Cắt kỳ'] },
    { id: 'equity', name: 'Vốn chủ sở hữu', accounts: ['411', '421'], assertions: ['Hiện hữu', 'Quyền/Nghĩa vụ', 'Trình bày & công bố'] },
    { id: 'revenue', name: 'Doanh thu', accounts: ['511', '515', '711'], assertions: ['Phát sinh (Occurrence)', 'Đầy đủ', 'Chính xác (Accuracy)', 'Cắt kỳ'] },
    { id: 'cogs', name: 'Giá vốn & chi phí', accounts: ['632', '641', '642'], assertions: ['Phát sinh', 'Đầy đủ', 'Phân loại (Classification)', 'Cắt kỳ'] },
    { id: 'tax', name: 'Thuế', accounts: ['133', '333'], assertions: ['Chính xác', 'Đầy đủ', 'Đánh giá', 'Trình bày'] },
    { id: 'payroll', name: 'Lương & phải trả NLĐ', accounts: ['334', '338'], assertions: ['Phát sinh', 'Đầy đủ', 'Chính xác', 'Cắt kỳ'] }
  ];

  function computeAuditMatrix(opts) {
    if (!state) loadState();
    const o = opts || {};
    const mat = computeMateriality(o.benchmark, o.overallPct, o.pmPct);
    const pm = Math.max(0, Number(o.performanceMateriality) || mat.performance || 0);
    const ria = Number(o.riskOfIncorrectAcceptance) || 0.05;
    const rf = ria <= 0.05 ? 3.0 : (ria <= 0.10 ? 2.31 : 1.9);
    const expected = Math.max(0, Number(o.expectedMisstatement) || 0);
    const tb = computeAccountBalances();
    const rc = revenueCostCheck();
    const tax = computeTaxSummary();
    const areas = AUDIT_AREAS.map((area) => {
      const rows = tb.filter((r) => area.accounts.some((p) => String(r.code).startsWith(p)));
      const bookValue = Math.round(rows.reduce((a, r) => a + Math.abs((r.closeD || 0) - (r.closeC || 0)), 0));
      const flags = [];
      if (area.id === 'revenue' && rc.revenue511 > 0 && rc.cogs632 <= 0) flags.push('511 không có 632');
      if (area.id === 'tax' && tax.duplicateCount > 0) flags.push(tax.duplicateCount + ' HĐ nghi trùng VAT');
      if (area.id === 'cash' && (state.bankStatements || []).some((x) => x && !x.matched)) flags.push('Sao kê chưa khớp');
      let risk = 'Thấp';
      if (pm > 0 && bookValue >= pm) risk = 'Cao';
      else if (pm > 0 && bookValue >= pm * 0.3) risk = 'Trung bình';
      if (flags.length && risk === 'Thấp') risk = 'Trung bình';
      if (flags.length && bookValue >= pm && pm > 0) risk = 'Cao';
      const denom = pm - expected * 1.6;
      const musN = (bookValue > 0 && denom > 0) ? Math.max(1, Math.ceil((bookValue * rf) / denom)) : 0;
      const interval = musN > 0 ? Math.floor(bookValue / musN) : 0;
      const randomN = bookValue > 0 ? (risk === 'Cao' ? 59 : (risk === 'Trung bình' ? 36 : 25)) : 0;
      return {
        id: area.id, name: area.name, accounts: area.accounts.slice(), assertions: area.assertions.slice(),
        bookValue, risk, flags,
        rationale: flags.length ? flags.join('; ') : (pm > 0 ? `Giá trị sổ ${fmt(bookValue)} so với PM ${fmt(pm)}` : 'Chưa tính được PM (thiếu benchmark)'),
        mus: { sampleSize: musN, interval, reliabilityFactor: rf },
        random: { sampleSize: randomN, confidence: 'Tham chiếu ước tính (~95%, 0 sai lệch kỳ vọng)', tolerableDeviation: risk === 'Cao' ? '5%' : (risk === 'Trung bình' ? '8%' : '11%') }
      };
    });
    return {
      materiality: { benchmark: mat.benchmark, baseLabel: mat.baseLabel, base: mat.base, overall: mat.overall, performance: pm, trivial: mat.trivial },
      areas,
      note: 'MUS: n = BV x RF / (PM - sai sót dự kiến x 1,6); RF=3,0 ở rủi ro chấp nhận sai 5%. Cỡ mẫu ngẫu nhiên 59/36/25 chỉ là mức tham chiếu ước tính (giả định tổng thể lớn, 0 sai lệch kỳ vọng) — chưa thay thế tính toán thống kê theo quy mô tổng thể thực tế. KTV phải hiệu chỉnh theo đánh giá rủi ro (VSA 320/530).'
    };
  }

  function projectMisstatement(sampleError, sampleValue, populationValue) {
    const se = Math.abs(Number(sampleError) || 0);
    const sv = Math.abs(Number(sampleValue) || 0);
    const pv = Math.abs(Number(populationValue) || 0);
    if (!(sv > 0) || !(pv > 0)) return { ok: false, projected: 0, error: 'Giá trị mẫu và tổng thể phải > 0.' };
    return { ok: true, projected: Math.round((se / sv) * pv), sampleError: se, sampleValue: sv, populationValue: pv };
  }

  function classifyMisstatements(opts) {
    if (!state) loadState();
    const p = runProactiveAuditPipeline();
    const items = p.exceptions.map((e) => ({
      type: e.misstatementType || 'judgmental',
      label: e.misstatementLabel || 'Nghi vấn cần xác minh (judgmental)',
      code: e.code, title: e.title, amount: e.amount || 0, action: e.action
    }));
    const o = opts || {};
    if (o.sampleError !== undefined) {
      const proj = projectMisstatement(o.sampleError, o.sampleValue, o.populationValue);
      if (proj.ok) items.push({ type: 'projected', label: 'Sai sót dự phóng từ mẫu (projected)', code: 'PROJECTED', title: `Dự phóng ${fmt(proj.projected)} từ sai sót mẫu ${fmt(proj.sampleError)}/${fmt(proj.sampleValue)} trên tổng thể ${fmt(proj.populationValue)}`, amount: proj.projected, action: 'So với PM; nếu vượt PM phải mở rộng mẫu/yêu cầu điều chỉnh.' });
    }
    const sum = (t) => items.filter((x) => x.type === t).reduce((a, x) => a + (x.amount || 0), 0);
    return { items, factualTotal: sum('factual'), judgmentalTotal: sum('judgmental'), projectedTotal: sum('projected') };
  }

  function createWorkingPaper(input) {
    if (!state) loadState();
    const inp = input || {};
    const title = String(inp.title || '').trim();
    const preparer = String(inp.preparer || '').trim();
    if (!title || !preparer) return { ok: false, error: 'Cần tiêu đề giấy tờ làm việc và tên người lập (Preparer).' };
    if (!Array.isArray(state.workingPapers)) state.workingPapers = [];
    const wp = {
      id: uid('wp'), area: String(inp.area || '').trim(), title, status: 'prepared',
      preparer, preparedAt: new Date().toISOString(),
      reviewer: '', reviewedAt: '', partner: '', partnerAt: '', note: String(inp.note || '').trim()
    };
    const _prevLogs = Array.isArray(state.logs) ? state.logs.slice() : null;
    state.workingPapers.unshift(wp);
    addAccLog('Lập giấy tờ làm việc', `${title} — Preparer: ${preparer}`);
    if (!saveState()) {
      const idx = state.workingPapers.indexOf(wp);
      if (idx !== -1) state.workingPapers.splice(idx, 1);
      if (_prevLogs) state.logs = _prevLogs;
      return { ok: false, error: 'Không thể lưu giấy tờ làm việc (bộ nhớ đầy). Đã hoàn tác.' };
    }
    return { ok: true, workingPaper: wp };
  }

  function signWorkingPaper(id, role, name) {
    if (!state) loadState();
    const wp = (state.workingPapers || []).find((x) => x && x.id === id);
    if (!wp) return { ok: false, error: 'Không tìm thấy giấy tờ làm việc.' };
    const who = String(name || '').trim();
    if (!who) return { ok: false, error: 'Cần tên người ký soát xét.' };
    const _wpSnap = { status: wp.status, reviewer: wp.reviewer, reviewedAt: wp.reviewedAt, partner: wp.partner, partnerAt: wp.partnerAt };
    const _prevLogs = Array.isArray(state.logs) ? state.logs.slice() : null;
    const r = String(role || '').toLowerCase();
    if (r === 'reviewer') {
      if (wp.status !== 'prepared') return { ok: false, error: `Chỉ Reviewer ký được khi trạng thái là prepared (hiện: ${wp.status}).` };
      if (who.toLowerCase() === String(wp.preparer).toLowerCase()) return { ok: false, error: 'Reviewer phải KHÁC Preparer (phân quyền soát xét).' };
      wp.reviewer = who; wp.reviewedAt = new Date().toISOString(); wp.status = 'reviewed';
    } else if (r === 'partner') {
      if (wp.status !== 'reviewed') return { ok: false, error: `Partner chỉ ký sau Reviewer (hiện: ${wp.status}).` };
      if (who.toLowerCase() === String(wp.reviewer).toLowerCase() || who.toLowerCase() === String(wp.preparer).toLowerCase()) return { ok: false, error: 'Partner phải KHÁC Preparer và Reviewer.' };
      wp.partner = who; wp.partnerAt = new Date().toISOString(); wp.status = 'partner_signed';
    } else {
      return { ok: false, error: 'Vai trò ký phải là reviewer hoặc partner.' };
    }
    addAccLog('Ký soát xét giấy tờ làm việc', `${wp.title} — ${r}: ${who} (${wp.status})`);
    if (!saveState()) {
      wp.status = _wpSnap.status; wp.reviewer = _wpSnap.reviewer; wp.reviewedAt = _wpSnap.reviewedAt;
      wp.partner = _wpSnap.partner; wp.partnerAt = _wpSnap.partnerAt;
      if (_prevLogs) state.logs = _prevLogs;
      return { ok: false, error: 'Không thể lưu chữ ký soát xét (bộ nhớ đầy). Đã hoàn tác.' };
    }
    return { ok: true, workingPaper: wp };
  }

  function adjustFixedAssetCost(assetId, deltaCost, reason, dateStr) {
    if (!state) loadState();
    const _adjDt = isValidIsoDate(dateStr) ? dateStr : (state.periodEnd || todayISO());
    if (isPeriodLocked(_adjDt)) return { ok: false, error: `Kỳ ${_adjDt.slice(0, 7)} ĐÃ KHÓA — không thể điều chỉnh nguyên giá TSCĐ.` };
    const a = (state.fixedAssets || []).find((x) => x && (x.id === assetId || x.code === assetId));
    if (!a) return { ok: false, error: 'Không tìm thấy TSCĐ.' };
    const delta = Math.round(Number(deltaCost) || 0);
    if (!delta) return { ok: false, error: 'Số điều chỉnh nguyên giá phải khác 0.' };
    if (!String(reason || '').trim()) return { ok: false, error: 'Bắt buộc ghi lý do điều chỉnh nguyên giá (nâng cấp/tháo dỡ bộ phận...).' };
    const oldCost = Math.round(Number(a.cost) || 0);
    const accum = Math.round(Number(a.accumulated || a.accumDep) || 0);
    const newCost = oldCost + delta;
    if (newCost <= 0) return { ok: false, error: 'Nguyên giá sau điều chỉnh phải > 0.' };
    if (newCost < accum) return { ok: false, error: `Nguyên giá mới ${fmt(newCost)} thấp hơn hao mòn lũy kế ${fmt(accum)} — không hợp lệ.` };
    const _hadAdjArr = Array.isArray(a.costAdjustments);
    const _adjLen = _hadAdjArr ? a.costAdjustments.length : 0;
    const _prevLogs = Array.isArray(state.logs) ? state.logs.slice() : null;
    a.cost = newCost;
    if (!_hadAdjArr) a.costAdjustments = [];
    a.costAdjustments.push({ at: new Date().toISOString(), oldCost, delta, newCost, reason: String(reason).trim() });
    addAccLog('Điều chỉnh nguyên giá TSCĐ', `${a.code || a.id}: ${fmt(oldCost)} -> ${fmt(newCost)} (${String(reason).trim()})`);
    if (!saveState()) {
      a.cost = oldCost;
      if (_hadAdjArr) a.costAdjustments.length = _adjLen; else delete a.costAdjustments;
      if (_prevLogs) state.logs = _prevLogs;
      return { ok: false, error: 'Không thể lưu điều chỉnh nguyên giá TSCĐ (bộ nhớ đầy). Đã hoàn tác.' };
    }
    return { ok: true, asset: a, oldCost, newCost, nbv: newCost - accum };
  }

  function disposeFixedAsset(assetId, opts) {
    if (!state) loadState();
    const a = (state.fixedAssets || []).find((x) => x && (x.id === assetId || x.code === assetId));
    if (!a) return { ok: false, error: 'Không tìm thấy TSCĐ.' };
    const st = String(a.status || '').toLowerCase();
    if (['disposed', 'liquidated', 'sold', 'thanh lý', 'đã thanh lý'].includes(st)) return { ok: false, error: 'TSCĐ đã thanh lý trước đó.' };
    const o = opts || {};
    const _dispDt = isValidIsoDate(o.date) ? o.date : todayISO();
    if (isPeriodLocked(_dispDt)) return { ok: false, error: `Kỳ ${_dispDt.slice(0, 7)} ĐÃ KHÓA — không thể thanh lý TSCĐ.` };
    const proceeds = Math.round(Number(o.proceeds) || 0);
    const disposalCost = Math.round(Number(o.disposalCost) || 0);
    if (proceeds < 0 || disposalCost < 0) return { ok: false, error: 'Thu thanh lý/chi phí thanh lý không được âm.' };
    const cost = Math.round(Number(a.cost) || 0);
    const accum = Math.round(Number(a.accumulated || a.accumDep) || 0);
    const nbv = cost - accum;
    const vatRate = Math.max(0, Math.min(100, Number(o.vatRate) || 0));
    const vatAmount = (o.vatAmount !== undefined && o.vatAmount !== null && o.vatAmount !== '')
      ? Math.max(0, Math.round(Number(o.vatAmount) || 0))
      : (vatRate > 0 ? Math.round((proceeds * vatRate) / 100) : 0);
    const totalReceipt = proceeds + vatAmount;
    const gainLoss = proceeds - disposalCost - nbv;
    const acc211 = pickLeafAccount(['2111', '211']);
    const acc214 = pickLeafAccount(['2141', '214']);
    const acc111 = pickLeafAccount([String(o.cashAccount || '').startsWith('112') ? '1121' : '1111', String(o.cashAccount || '').startsWith('112') ? '112' : '111']);
    const acc711 = pickLeafAccount(['711', '5111']);
    const acc811 = pickLeafAccount(['811', '6421']);
    const acc3331 = pickLeafAccount(['33311', '3331', '333']);
    const lines = [];
    // Bút toán ghi nhận riêng thu nhập (711), thuế GTGT đầu ra (33311) và chi phí (811) theo TT 200/TT 133 (T1)
    if (accum > 0) lines.push({ account: acc214, debit: accum, credit: 0, note: 'Xóa hao mòn lũy kế' });
    if (nbv > 0) lines.push({ account: acc811, debit: nbv, credit: 0, note: 'Giá trị còn lại TSCĐ thanh lý' });
    lines.push({ account: acc211, debit: 0, credit: cost, note: 'Xóa nguyên giá TSCĐ' });
    if (totalReceipt > 0) lines.push({ account: acc111, debit: totalReceipt, credit: 0, note: 'Thu thanh lý TSCĐ (gồm VAT nếu có)' });
    if (proceeds > 0) lines.push({ account: acc711, debit: 0, credit: proceeds, note: 'Thu nhập khác thanh lý TSCĐ' });
    if (vatAmount > 0) lines.push({ account: acc3331, debit: 0, credit: vatAmount, note: `Thuế GTGT đầu ra thanh lý TSCĐ (${vatRate}%)` });
    if (disposalCost > 0) {
      lines.push({ account: acc811, debit: disposalCost, credit: 0, note: 'Chi phí thanh lý TSCĐ' });
      lines.push({ account: acc111, debit: 0, credit: disposalCost, note: 'Chi tiền chi phí thanh lý' });
    }
    let journal = null;
    if (o.post !== false) {
      const dt = isValidIsoDate(o.date) ? o.date : todayISO();
      const jr = postJournalEntry({ date: dt, desc: `Thanh lý TSCĐ ${a.code || a.id} ${a.name || ''}`.trim(), lines });
      if (!jr.ok) return { ok: false, error: 'Chưa thanh lý vì bút toán lỗi: ' + (jr.errors || []).join(' '), lines, nbv, gainLoss };
      journal = jr.entry;
    }
    const _hadStatus = Object.prototype.hasOwnProperty.call(a, 'status');
    const _prevStatus = a.status;
    const _hadDisposedAt = Object.prototype.hasOwnProperty.call(a, 'disposedAt');
    const _prevDisposedAt = a.disposedAt;
    const _hadDisposal = Object.prototype.hasOwnProperty.call(a, 'disposal');
    const _prevDisposal = a.disposal;
    const _prevLogs = Array.isArray(state.logs) ? state.logs.slice() : null;
    a.status = 'disposed';
    a.disposedAt = new Date().toISOString();
    a.disposal = { proceeds, disposalCost, nbv, gainLoss };
    addAccLog('Thanh lý TSCĐ', `${a.code || a.id}: NBV ${fmt(nbv)}, lãi/lỗ ${fmt(gainLoss)}`);
    if (!saveState()) {
      if (_hadStatus) a.status = _prevStatus; else delete a.status;
      if (_hadDisposedAt) a.disposedAt = _prevDisposedAt; else delete a.disposedAt;
      if (_hadDisposal) a.disposal = _prevDisposal; else delete a.disposal;
      if (journal && Array.isArray(state.journalEntries)) {
        const jIdx = state.journalEntries.findIndex((j) => j && j.id === journal.id);
        if (jIdx !== -1) state.journalEntries.splice(jIdx, 1);
      }
      if (_prevLogs) state.logs = _prevLogs;
      return { ok: false, error: 'Không thể lưu thanh lý TSCĐ (bộ nhớ đầy). Đã hoàn tác.' };
    }
    return { ok: true, asset: a, cost, accum, nbv, proceeds, disposalCost, gainLoss, lines, journal };
  }

  function allocatePrepaid242(amount, months, startYm) {
    const total = Math.round(Number(amount) || 0);
    const n = Math.floor(Number(months) || 0);
    const ym = String(startYm || (state && state.periodLabel) || todayISO().slice(0, 7)).slice(0, 7);
    if (!(total > 0) || !(n >= 1) || !/^\d{4}-\d{2}$/.test(ym)) return { ok: false, error: 'Cần số tiền > 0, số tháng >= 1 và kỳ bắt đầu YYYY-MM.', rows: [] };
    const base = Math.floor(total / n);
    const rows = [];
    let allocated = 0;
    const y0 = Number(ym.slice(0, 4)), m0 = Number(ym.slice(5, 7));
    for (let i = 0; i < n; i++) {
      const amt = i === n - 1 ? total - allocated : base;
      allocated += amt;
      const idx = (m0 - 1) + i;
      const y = y0 + Math.floor(idx / 12);
      const m = (idx % 12) + 1;
      rows.push({ ym: y + '-' + String(m).padStart(2, '0'), amount: amt, remain: total - allocated });
    }
    return { ok: true, total, months: n, monthly: base, rows };
  }


  function openAccountingGuideModal() {
    let ov = document.getElementById('apGuideOverlay');
    if (ov) { ov.style.display = 'flex'; return; }
    ov = document.createElement('div');
    ov.id = 'apGuideOverlay';
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.72);display:flex;align-items:center;justify-content:center;padding:14px;';
    ov.onclick = (e) => { if (e.target === ov) ov.style.display = 'none'; };
    ov.innerHTML = `
      <div style="background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,0.35);border-radius:16px;max-width:540px;width:100%;max-height:86vh;overflow-y:auto;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,0.45);font-size:13.5px;line-height:1.55;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;">
          <div style="font-size:16px;font-weight:800;color:#fff;">📖 Cách dùng tab Kế Toán</div>
          <button type="button" id="apGuideCloseBtn" style="background:rgba(148,163,184,0.2);color:#fff;border:none;border-radius:999px;width:30px;height:30px;cursor:pointer;font-size:16px;font-weight:700;">×</button>
        </div>
        <div style="display:grid;gap:10px;">
          <div style="background:rgba(37,99,235,0.12);border:1px solid rgba(96,165,250,0.3);border-radius:12px;padding:10px 12px;">
            <b>1. Thiết lập hồ sơ công ty & kỳ kế toán</b><br/>
            Chọn công ty ở ô <i>Hồ sơ mặc định</i> hoặc bấm <b>+ Công ty</b> để tách riêng sổ sách. Chọn chế độ <b>TT 99/2025</b> và kiểm tra kỳ hiện tại trước khi nhập liệu.
          </div>
          <div style="background:rgba(30,41,59,0.9);border:1px solid rgba(148,163,184,0.25);border-radius:12px;padding:10px 12px;">
            <b>2. Nhập chứng từ & sổ sách</b><br/>
            • <b>Smart Scan</b>: chụp/tải hóa đơn để AI đọc và đưa vào hàng đợi kiểm duyệt.<br/>
            • <b>Chứng từ / Hạch toán</b>: nhập thủ công hoặc nhập CSV hàng loạt.<br/>
            • <b>Nhập CSV NKC/GL</b>: hỗ trợ cả 2 kiểu cột: <code>Mã BT, Ngày, TK, Nợ, Có, Diễn giải</code> hoặc 1 dòng <code>Mã BT, Ngày, TK Nợ, TK Có, Số tiền, Diễn giải</code>.
          </div>
          <div style="background:rgba(30,41,59,0.9);border:1px solid rgba(148,163,184,0.25);border-radius:12px;padding:10px 12px;">
            <b>3. AI Kế toán & tự tìm lỗi 6 bước</b><br/>
            Bấm <b>AI Kế toán</b> để xem quy trình tự soát lỗi 6 bước (0 token, chạy ngay trên máy): lọc trùng hóa đơn, HĐ đầu vào ≥ 5.000.000đ trả tiền mặt (NĐ 181/2025), lệch CĐPS và chi phí nhạy cảm TNDN. Có thể hỏi tiếp bằng Cloud AI.
          </div>
          <div style="background:rgba(30,41,59,0.9);border:1px solid rgba(148,163,184,0.25);border-radius:12px;padding:10px 12px;">
            <b>4. Thuế GTGT, BCTC & Khóa sổ</b><br/>
            • Bảng kê thuế tự tạm loại hóa đơn nghi trùng và tách rõ <b>VAT tạm loại</b>.<br/>
            • Đối chiếu <b>Bảng CĐPS</b>, <b>KQKD</b>, <b>CĐKT</b> và chạy checklist trước khi khóa sổ kỳ.
          </div>
          <div style="background:rgba(16,185,129,0.12);border:1px solid rgba(52,211,153,0.3);border-radius:12px;padding:10px 12px;">
            <b>5. Đồng bộ Cloud & Bot Telegram</b><br/>
            Bấm <b>Admin ▾ → Lưu Cloud</b> để đẩy dữ liệu kế toán lên Cloudflare. Sau đó mở bot Telegram và dùng nút <b>📒 Kế toán</b> hoặc gõ <code>/ketoan</code>, <code>/thue</code>, <code>/soatloi</code>, <code>/ai câu hỏi</code>.
          </div>
        </div>
        <div style="margin-top:12px;display:flex;justify-content:flex-end;">
          <button type="button" id="apGuideDoneBtn" style="background:#2563eb;color:#fff;border:none;border-radius:10px;padding:8px 16px;font-weight:700;cursor:pointer;">Đã hiểu</button>
        </div>
      </div>
    `;
    document.body.appendChild(ov);
    const close = () => { ov.style.display = 'none'; };
    ov.querySelector('#apGuideCloseBtn').onclick = close;
    ov.querySelector('#apGuideDoneBtn').onclick = close;
  }

  global.AccountingPro = {
    STORAGE_KEY,
    SCHEMA_VERSION,
    VOUCHER_TYPES,
    REGIMES,
    loadState,
    saveState,
    getState: function () { return state || loadState(); },
    resetState: function (regimeId) { const original=state||loadState(); if (state) createAutoBackup('Trước khi đặt lại dữ liệu kế toán'); state = defaultState(); if (regimeId && REGIMES[regimeId]) { state.regime = regimeId; state.accounts = seedAccountsForRegime(regimeId); } if(!saveState())state=original; return state; },
    seedAccountsForRegime,
    computeAccountBalances,
    validateJournalEntry,
    postJournalEntry,
    addVoucher,
    postScanVoucher,
    ledgerIsCurrent,
    updateVoucher,
    reconcileBank,
    parseMoneyVN,
    computeAging,
    computeInventorySummary,
    computeMonthlyDepreciation,
    computePayroll,
    computeTaxSummary,
    computeCosting,
    postCostingTransfer,
    computeFinancialStatements,
    computeBreakEven,
    lastDayOfMonth,
    isValidIsoDate,
    isSafeMoneyAmount,
    toMinor,
    fromMinor,
    isPeriodLocked,
    lockPeriod,
    unlockPeriod,
    reverseJournalEntry,
    runFourLayerReview,
    runProactiveAuditPipeline,
    parseBulkInvoicesCsv,
    importBulkInvoicesCsv,
    importBulkInvoicesFile,
    exportExceptionsCsv,
    runDiagnostics,
    computeTaxCompliance,
    buildVatScheduleRows,
    exportVatScheduleCsv,
    fmt,
    crossCheckSubledgers,
    createAutoBackup,
    listAutoBackups,
    restoreAutoBackup,
    computeClosingChecklist,
    markSelfReviewed,
    checksumString,
    syncAccountingToR2,
    restoreAccountingFromR2,
    listWorkspaces,
    getActiveWorkspaceId,
    switchWorkspace,
    createWorkspace,
    deleteWorkspace,
    getDeletedWorkspaces,
    buildClosingEntries,
    postClosingEntries,
    computeMateriality,
    computeCashFlowStatement,
    computeFinancialNotes,
    FCT_RATES,
    computeFct,
    buildLiveSignableReportData,
    buildLiveSignableReportHtml,
    exportLiveSignableReport,
    computeCashFlowIndirect,
    computeVsa530SampleSize,
    buildManagementLetterHtml,
    exportManagementLetter,
    exportLiveReportXlsx,
    exportLiveReportPdf,
    revenueCostCheck,
    parseBulkJournalCsv,
    openGuide: openAccountingGuideModal,
    importBulkJournalCsv,
    importBulkJournalFile,
    downloadCsvTemplate,
    CSV_TEMPLATES,
    parseBankStatementCsv,
    importBankStatementCsv,
    importBankStatementFile,
    AUDIT_AREAS,
    computeAuditMatrix,
    projectMisstatement,
    classifyMisstatements,
    createWorkingPaper,
    signWorkingPaper,
    adjustFixedAssetCost,
    disposeFixedAsset,
    allocatePrepaid242,
    setActivePeriod,
    autoBackupKeyForWorkspace,
    r2KeyForWorkspace,
    importJsonBackup,
    buildSaleJournalLines,
    buildPurchaseJournalLines,
    recordInventoryTxn,
    postMonthlyDepreciation,
    postPayrollEntry,
    updateArApPayment,
    deleteArApItem,
    queryAiLocal: answerAccountingQueryLocal,
    askAi: sendAccountingAiChat,
    getAiChatHistory: function () { return aiChatHistory.slice(); },
    clearAiChat: function () { aiChatHistory = []; aiChatBusy = false; render(); },
    openModule,
    getActiveModule: function () { return activeModule; },
    render
  };
})(typeof window !== 'undefined' ? window : globalThis);
