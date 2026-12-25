  /* ==================== v9.30: KẾT CHUYỂN CUỐI KỲ 911→421 & MỨC TRỌNG YẾU ==================== */
  let closingPreviewEntries = null;

  function pickLeafAccount(preferredCodes) {
    if (!state) loadState();
    for (const c of preferredCodes) {
      const a = findAccount(c);
      if (!a || a.active === false) continue;
      const hasChild = state.accounts.some((x) => x && x.code !== c && String(x.code).startsWith(c));
      if (!hasChild) return c;
    }
    return preferredCodes[preferredCodes.length - 1];
  }

  function buildClosingEntries(closingDate) {
    if (!state) loadState();
    const dt = isValidIsoDate(closingDate) ? closingDate : (state.periodEnd || lastDayOfMonth(state.periodLabel));
    const bal = computeAccountBalances();
    const leafBal = bal.filter((a) => {
      if (!a || (!a.closeD && !a.closeC)) return false;
      return !state.accounts.some((x) => x && x.code !== a.code && String(x.code).startsWith(a.code));
    });
    const acc911 = pickLeafAccount(['911']);
    const acc421 = pickLeafAccount(['4212', '421']);
    const revLines = [];
    const expLines = [];
    let totalRev = 0;
    let totalExp = 0;
    let existing911Credit = 0;

    leafBal.forEach((a) => {
      const code = String(a.code);
      if (code === acc911) {
        existing911Credit += Math.round((Number(a.closeC) || 0) - (Number(a.closeD) || 0));
      } else if (/^(511|512|515|531|532|711)/.test(code)) {
        if (a.closeC > 0) {
          revLines.push({ account: code, debit: Math.round(a.closeC), credit: 0 });
          totalRev += Math.round(a.closeC);
        } else if (a.closeD > 0) {
          expLines.push({ account: code, debit: 0, credit: Math.round(a.closeD) });
          totalExp += Math.round(a.closeD);
        }
      } else if (/^(521|632|635|641|642|811|821)/.test(code)) {
        if (a.closeD > 0) {
          expLines.push({ account: code, debit: 0, credit: Math.round(a.closeD) });
          totalExp += Math.round(a.closeD);
        } else if (a.closeC > 0) {
          revLines.push({ account: code, debit: Math.round(a.closeC), credit: 0 });
          totalRev += Math.round(a.closeC);
        }
      }
    });

    const entries = [];
    if (totalRev > 0) {
      entries.push({
        date: dt,
        isClosing: true,
        desc: `Kết chuyển doanh thu & thu nhập kỳ ${state.periodLabel} sang TK ${acc911}`,
        lines: [...revLines, { account: acc911, debit: 0, credit: totalRev }]
      });
    }
    if (totalExp > 0) {
      entries.push({
        date: dt,
        isClosing: true,
        desc: `Kết chuyển chi phí & thuế TNDN kỳ ${state.periodLabel} sang TK ${acc911}`,
        lines: [{ account: acc911, debit: totalExp, credit: 0 }, ...expLines]
      });
    }
    const net911 = totalRev - totalExp + existing911Credit;
    if (net911 > 0) {
      entries.push({
        date: dt,
        isClosing: true,
        desc: `Kết chuyển LÃI sau thuế kỳ ${state.periodLabel} từ TK ${acc911} sang TK ${acc421}`,
        lines: [{ account: acc911, debit: net911, credit: 0 }, { account: acc421, debit: 0, credit: net911 }]
      });
    } else if (net911 < 0) {
      const loss = Math.abs(net911);
      entries.push({
        date: dt,
        isClosing: true,
        desc: `Kết chuyển LỖ kỳ ${state.periodLabel} từ TK ${acc911} sang TK ${acc421}`,
        lines: [{ account: acc421, debit: loss, credit: 0 }, { account: acc911, debit: 0, credit: loss }]
      });
    }
    return { date: dt, period: state.periodLabel, totalRev, totalExp, existing911Credit, netProfit: net911, acc911, acc421, entries };
  }

  function postClosingEntries(closingDate) {
    if (!state) loadState();
    const preview = buildClosingEntries(closingDate);
    if (!preview.entries.length) return { ok: false, error: 'Không có số dư doanh thu/chi phí nào cần kết chuyển.' };
    if (isPeriodLocked(preview.date)) return { ok: false, error: `Kỳ ${preview.date.slice(0, 7)} ĐÃ KHÓA — không thể ghi bút toán kết chuyển.` };
    createAutoBackup(`Trước khi kết chuyển kỳ ${state.periodLabel}`);
    const prevJournalEntries = JSON.parse(JSON.stringify(state.journalEntries || []));
    const prevLogs = JSON.parse(JSON.stringify(state.logs || []));
    let posted = 0;
    const errors = [];
    for (const e of preview.entries) {
      let r;
      try {
        r = postJournalEntry(e);
      } catch (err) {
        r = { ok: false, error: (err && err.message) || 'Lỗi ngoại lệ khi ghi bút toán kết chuyển' };
      }
      if (r && r.ok) {
        posted++;
      } else {
        errors.push((r && r.errors && r.errors.join('; ')) || (r && r.error) || 'Lỗi ghi bút toán kết chuyển');
        break;
      }
    }
    if (errors.length > 0 || posted !== preview.entries.length) {
      state.journalEntries = prevJournalEntries;
      state.logs = prevLogs;
      saveState();
      closingPreviewEntries = null;
      return { ok: false, rolledBack: true, posted: 0, errors, netProfit: preview.netProfit };
    }
    closingPreviewEntries = null;
    return { ok: true, rolledBack: false, posted, errors: [], netProfit: preview.netProfit };
  }

  function computeMateriality(benchmarkType, overallPct, pmPct) {
    const fs = computeFinancialStatements();
    const bm = benchmarkType || 'revenue';
    let base = 0, baseLabel = 'Doanh thu kỳ', defaultPct = 1;
    let warning = '';
    if (bm === 'assets') { base = Math.abs(Number(fs.assets) || 0); baseLabel = 'Tổng Tài sản'; defaultPct = 1; }
    else if (bm === 'profit') {
      const _cit821 = (state.journalEntries || []).filter((e) => isPostedJE(e) && !(e.isClosing === true || (Array.isArray(e.lines) && e.lines.some((ln) => String(ln.account || '').startsWith('911')))) && (!state.periodStart || !e.date || (e.date >= state.periodStart && e.date <= state.periodEnd))).reduce((s, e) => s + (e.lines || []).filter((ln) => String(ln.account || '').startsWith('821')).reduce((a, ln) => a + (Number(ln.debit) || 0) - (Number(ln.credit) || 0), 0), 0);
      const pbt = Math.round((Number(fs.revenue) || 0) - ((Number(fs.expenses) || 0) - _cit821));
      base = Math.abs(pbt);
      baseLabel = 'Lợi nhuận trước thuế (LNTT)';
      defaultPct = 5;
      if (pbt < 0) warning = 'Doanh nghiệp đang lỗ (LNTT < 0) — cân nhắc chọn cơ sở Doanh thu hoặc Tổng tài sản.';
    }
    else { base = Math.abs(Number(fs.revenue) || 0); baseLabel = 'Doanh thu kỳ'; defaultPct = 1; }
    const pct = (Number(overallPct) > 0 && Number(overallPct) <= 20) ? Number(overallPct) : defaultPct;
    const pmRatio = (Number(pmPct) >= 30 && Number(pmPct) <= 90) ? Number(pmPct) : 75;
    const overall = Math.round(base * (pct / 100));
    const performance = Math.round(overall * (pmRatio / 100));
    const trivial = Math.round(overall * 0.05);
    return { benchmark: bm, baseLabel, base, pct, pmRatio, overall, performance, trivial, warning };
  }
  /* ==================== END KẾT CHUYỂN & TRỌNG YẾU ==================== */


  /* ==================== B03 (LCTT) / B09 (THUYẾT MINH) / FCT (TT 103/2014) ==================== */
  function computeCashFlowStatement() {
    if (!state) loadState();
    const bal = computeAccountBalances();
    const isCashAcc = (code) => {
      const c = String(code || '').trim();
      return c.startsWith('111') || c.startsWith('112');
    };
    let openingCash = 0, closingCash = 0;
    (Array.isArray(bal) ? bal : Object.values((bal && bal.map) || {})).forEach((r) => {
      if (isCashAcc(r.code)) {
        openingCash += (Number(r.openD) || 0) - (Number(r.openC) || 0);
        closingCash += (Number(r.closeD) || 0) - (Number(r.closeC) || 0);
      }
    });
    const buckets = {
      cfo_in_sales: { code: '01', group: 'CFO', label: 'Tiền thu từ bán hàng, cung cấp dịch vụ và DT khác', amount: 0 },
      cfo_out_supplier: { code: '02', group: 'CFO', label: 'Tiền chi trả cho người cung cấp hàng hóa và dịch vụ', amount: 0 },
      cfo_out_labor: { code: '03', group: 'CFO', label: 'Tiền chi trả cho người lao động & BHXH', amount: 0 },
      cfo_out_interest: { code: '04', group: 'CFO', label: 'Tiền lãi vay đã trả', amount: 0 },
      cfo_out_tax: { code: '05', group: 'CFO', label: 'Thuế TNDN và các khoản thuế đã nộp', amount: 0 },
      cfo_other_in: { code: '06', group: 'CFO', label: 'Tiền thu khác từ hoạt động kinh doanh', amount: 0 },
      cfo_other_out: { code: '07', group: 'CFO', label: 'Tiền chi khác cho hoạt động kinh doanh', amount: 0 },
      cfi_out_capex: { code: '21', group: 'CFI', label: 'Tiền chi mua sắm, xây dựng TSCĐ và TS dài hạn', amount: 0 },
      cfi_in_dispose: { code: '22', group: 'CFI', label: 'Tiền thu từ thanh lý, nhượng bán TSCĐ và đầu tư', amount: 0 },
      cfi_in_interest: { code: '27', group: 'CFI', label: 'Tiền thu lãi cho vay, cổ tức và lợi nhuận được chia', amount: 0 },
      cff_in_equity: { code: '31', group: 'CFF', label: 'Tiền thu từ phát hành cổ phiếu, nhận vốn góp CSH', amount: 0 },
      cff_in_loan: { code: '33', group: 'CFF', label: 'Tiền thu từ đi vay', amount: 0 },
      cff_out_loan: { code: '34', group: 'CFF', label: 'Tiền trả nợ gốc vay', amount: 0 },
      cff_out_div: { code: '36', group: 'CFF', label: 'Cổ tức, lợi nhuận đã trả cho chủ sở hữu', amount: 0 },
    };
    const posted = (state.journalEntries || []).filter((e) =>
      isPostedJE(e) && (!state.periodStart || !e.date || (e.date >= state.periodStart && e.date <= state.periodEnd))
    );
    const classifyContra = (acc, delta) => {
      const a = String(acc || '').trim();
      if (a.startsWith('411') || a.startsWith('412')) return delta >= 0 ? 'cff_in_equity' : 'cff_out_div';
      if (a.startsWith('421')) return 'cff_out_div';
      if (a.startsWith('341') || a.startsWith('343')) return delta >= 0 ? 'cff_in_loan' : 'cff_out_loan';
      if (a.startsWith('211') || a.startsWith('212') || a.startsWith('213') || a.startsWith('217') || a.startsWith('241') || a.startsWith('22') || a.startsWith('121') || a.startsWith('128')) {
        return delta >= 0 ? 'cfi_in_dispose' : 'cfi_out_capex';
      }
      if (a.startsWith('515')) return 'cfi_in_interest';
      if (a.startsWith('511') || a.startsWith('131')) return delta >= 0 ? 'cfo_in_sales' : 'cfo_other_out';
      if (a.startsWith('334') || a.startsWith('338')) return delta < 0 ? 'cfo_out_labor' : 'cfo_other_in';
      if (a.startsWith('635')) return delta < 0 ? 'cfo_out_interest' : 'cfo_other_in';
      if (a.startsWith('333') || a.startsWith('821')) return delta < 0 ? 'cfo_out_tax' : 'cfo_other_in';
      if (a.startsWith('331') || a.startsWith('632') || a.startsWith('641') || a.startsWith('642') || a.startsWith('62') || a.startsWith('15') || a.startsWith('133') || a.startsWith('242')) {
        return delta < 0 ? 'cfo_out_supplier' : 'cfo_other_in';
      }
      return delta >= 0 ? 'cfo_other_in' : 'cfo_other_out';
    };
    posted.forEach((je) => {
      const lines = Array.isArray(je.lines) ? je.lines : [];
      let cashDelta = 0;
      const nonCash = [];
      lines.forEach((ln) => {
        const d = Number(ln.debit) || 0;
        const c = Number(ln.credit) || 0;
        if (isCashAcc(ln.account)) cashDelta += (d - c);
        else if (d || c) nonCash.push({ account: ln.account, weight: Math.abs(d - c) || (d + c), sign: (c - d) });
      });
      if (Math.abs(cashDelta) < 0.01) return;
      if (!nonCash.length) {
        const bk = cashDelta >= 0 ? 'cfo_other_in' : 'cfo_other_out';
        buckets[bk].amount += Math.round(cashDelta);
        return;
      }
      const totalW = nonCash.reduce((s, x) => s + x.weight, 0) || 1;
      let allocated = 0;
      nonCash.forEach((x, idx) => {
        const part = (idx === nonCash.length - 1)
          ? (Math.round(cashDelta) - allocated)
          : Math.round(cashDelta * (x.weight / totalW));
        allocated += part;
        const bk = classifyContra(x.account, part);
        buckets[bk].amount += part;
      });
    });
    const items = Object.values(buckets);
    const cfo = items.filter((x) => x.group === 'CFO').reduce((s, x) => s + x.amount, 0);
    const cfi = items.filter((x) => x.group === 'CFI').reduce((s, x) => s + x.amount, 0);
    const cff = items.filter((x) => x.group === 'CFF').reduce((s, x) => s + x.amount, 0);
    const netCashFlow = cfo + cfi + cff;
    const expectedClosing = Math.round(openingCash + netCashFlow);
    const roundedClosing = Math.round(closingCash);
    const diff = roundedClosing - expectedClosing;
    return {
      method: 'direct',
      openingCash: Math.round(openingCash),
      closingCash: roundedClosing,
      expectedClosing,
      cfo, cfi, cff, netCashFlow,
      diff,
      reconciled: Math.abs(diff) <= 1,
      items
    };
  }

  function computeFinancialNotes() {
    if (!state) loadState();
    const fs = computeFinancialStatements();
    const tc = computeTaxCompliance();
    const cf = computeCashFlowStatement();
    const bal = computeAccountBalances();
    const sumPrefix = (prefix, mode) => (Array.isArray(bal) ? bal : Object.values((bal && bal.map) || {}))
      .filter((r) => String(r.code || '').startsWith(prefix))
      .reduce((s, r) => s + (mode === 'credit'
        ? ((Number(r.closeC) || 0) - (Number(r.closeD) || 0))
        : ((Number(r.closeD) || 0) - (Number(r.closeC) || 0))), 0);
    const cash111 = Math.round(sumPrefix('111', 'debit'));
    const bank112 = Math.round(sumPrefix('112', 'debit'));
    const ar131 = Math.round(sumPrefix('131', 'debit'));
    const ap331 = Math.round(sumPrefix('331', 'credit'));
    const invTotal = Math.round(sumPrefix('15', 'debit'));
    const faCost = Math.round(sumPrefix('211', 'debit') + sumPrefix('213', 'debit'));
    const faAccum = Math.round(sumPrefix('214', 'credit'));
    const faNbv = faCost - faAccum;
    const vatDed133 = Math.round(sumPrefix('133', 'debit'));
    const tax3331 = Math.round(sumPrefix('3331', 'credit'));
    const tax3334 = Math.round(sumPrefix('3334', 'credit'));
    const tax3335 = Math.round(sumPrefix('3335', 'credit'));
    const _cit821 = (state.journalEntries || [])
      .filter((e) => isPostedJE(e) && !(e.isClosing === true || (Array.isArray(e.lines) && e.lines.some((ln) => String(ln.account || '').startsWith('911')))) && (!state.periodStart || !e.date || (e.date >= state.periodStart && e.date <= state.periodEnd)))
      .reduce((s, e) => s + (e.lines || []).filter((ln) => String(ln.account || '').startsWith('821')).reduce((a, ln) => a + (Number(ln.debit) || 0) - (Number(ln.credit) || 0), 0), 0);
    const profitBeforeTax = Math.round((Number(fs.revenue) || 0) - ((Number(fs.expenses) || 0) - _cit821));
    const sections = [
      { id: 'I', title: 'Thông tin chung & chế độ kế toán', details: `Chế độ: ${state.regime || 'TT99_2025'} | Kỳ: ${state.periodStart || '—'} → ${state.periodEnd || '—'} | Bút toán ghi sổ: ${(state.journalEntries || []).filter(isPostedJE).length}` },
      { id: 'II', title: 'Tiền và tương đương tiền (TK 111, 112)', value: cash111 + bank112, details: `Tiền mặt (111): ${fmt(cash111)} | Tiền gửi NH (112): ${fmt(bank112)} | LCTT cuối kỳ: ${fmt(cf.closingCash)}` },
      { id: 'III', title: 'Công nợ phải thu (131) / phải trả (331)', value: ar131 - ap331, details: `Phải thu KH (131): ${fmt(ar131)} | Phải trả NCC (331): ${fmt(ap331)}` },
      { id: 'IV', title: 'Hàng tồn kho (TK 15x)', value: invTotal, details: `Số dư cuối kỳ nhóm 15x: ${fmt(invTotal)}` },
      { id: 'V', title: 'Tài sản cố định (TK 211/213/214)', value: faNbv, details: `Nguyên giá: ${fmt(faCost)} | Hao mòn lũy kế (214): ${fmt(faAccum)} | GTCL: ${fmt(faNbv)}` },
      { id: 'VI', title: 'Kết quả kinh doanh (DT / CP / LNTT / LNST)', value: profitBeforeTax, details: `DT: ${fmt(fs.revenue)} | CP (gồm 821): ${fmt(fs.expenses)} | LNTT: ${fmt(profitBeforeTax)} | LNST: ${fmt(fs.netProfit)}` },
      { id: 'VII', title: 'Thuế & các khoản phải nộp NN (TK 333 / 133)', value: tax3331 + tax3334 + tax3335, details: `GTGT khấu trừ (133): ${fmt(vatDed133)} | GTGT phải nộp (3331): ${fmt(tax3331)} | TNDN (3334): ${fmt(tax3334)} | TNCN (3335): ${fmt(tax3335)} | Bậc TNDN: ${tc.cit.citRatePct}%` },
    ];
    return { periodStart: state.periodStart || '', periodEnd: state.periodEnd || '', regime: state.regime || 'TT99_2025', sections, cash111, bank112, ar131, ap331, invTotal, faCost, faAccum, faNbv, vatDed133, tax3331, tax3334, tax3335, profitBeforeTax, netProfit: Math.round(Number(fs.netProfit) || 0) };
  }

  const FCT_RATES = {
    goods: { label: 'Thương mại / Phân phối hàng hóa', vatPct: 0, citPct: 1 },
    goods_service: { label: 'Cung cấp hàng hóa kèm dịch vụ', vatPct: 1, citPct: 1 },
    service_saas: { label: 'Dịch vụ chung / Phần mềm / SaaS', vatPct: 5, citPct: 5 },
    construction_no_mat: { label: 'Xây dựng, lắp đặt không bao thầu NVL', vatPct: 5, citPct: 2 },
    construction_mat: { label: 'Xây dựng, lắp đặt có bao thầu NVL', vatPct: 3, citPct: 2 },
    transport_lease: { label: 'Vận tải, cho thuê máy móc thiết bị', vatPct: 3, citPct: 2 },
    royalty: { label: 'Tiền bản quyền (Royalty)', vatPct: 0, citPct: 10 },
    interest: { label: 'Lãi tiền vay nước ngoài', vatPct: 0, citPct: 5 },
    securities: { label: 'Chuyển nhượng chứng khoán', vatPct: 0, citPct: 0.1 },
    mgmt_hospitality: { label: 'Quản lý nhà hàng, khách sạn, casino', vatPct: 5, citPct: 10 },
  };

  function computeFct(input) {
    const inp = input || {};
    const catKey = FCT_RATES[inp.category] ? inp.category : 'service_saas';
    const cat = FCT_RATES[catKey];
    const priceMode = String(inp.priceMode || 'net').toLowerCase() === 'gross' ? 'gross' : 'net';
    const amt = Math.max(0, Number(inp.amount) || 0);
    const vatPct = inp.vatPct !== undefined && inp.vatPct !== '' && Number.isFinite(Number(inp.vatPct)) ? Number(inp.vatPct) : cat.vatPct;
    const citPct = inp.citPct !== undefined && inp.citPct !== '' && Number.isFinite(Number(inp.citPct)) ? Number(inp.citPct) : cat.citPct;
    const vr = vatPct / 100;
    const cr = citPct / 100;
    let vatBase = 0, vatTax = 0, citBase = 0, citTax = 0, netToVendor = 0, grossCost = 0;
    if (priceMode === 'gross') {
      vatBase = amt;
      vatTax = Math.round(amt * vr);
      citBase = Math.max(0, amt - vatTax);
      citTax = Math.round(citBase * cr);
      netToVendor = Math.round(amt - vatTax - citTax);
      grossCost = Math.round(amt);
    } else {
      // Gross-up chuẩn TT 103/2014/TT-BTC Điều 12 & 13
      citBase = cr < 1 ? (amt / (1 - cr)) : amt;
      citTax = Math.round(citBase * cr);
      const afterCit = amt + citTax;
      vatBase = vr > 0 && vr < 1 ? (afterCit / (1 - vr)) : 0;
      vatTax = vr > 0 ? Math.round(vatBase * vr) : 0;
      vatBase = Math.round(vatBase);
      citBase = Math.round(citBase);
      netToVendor = Math.round(amt);
      grossCost = Math.round(amt + citTax + vatTax);
    }
    return {
      category: catKey,
      categoryLabel: cat.label,
      priceMode,
      contractAmount: Math.round(amt),
      vatPct, citPct,
      vatBase, vatTax,
      citBase, citTax,
      totalFct: vatTax + citTax,
      netToVendor,
      grossCost,
      basis: 'Thông tư 103/2014/TT-BTC (Điều 12 & 13) — kiểm tra hiệp định tránh đánh thuế hai lần (DTA) nếu có.'
    };
  }

  /* ==================== LIVE SIGNABLE REPORT (HTML + SHA-256 + CANVAS) ==================== */
  function buildLiveSignableReportData() {
    if (!state) loadState();
    const fs = computeFinancialStatements();
    const cf = computeCashFlowStatement();
    const b09 = computeFinancialNotes();
    const tc = computeTaxCompliance();
    const tbActive = (fs.tb || []).filter((r) => r.openD || r.openC || r.perD || r.perC || r.closeD || r.closeC);
    const totalPerD = Math.round(tbActive.reduce((s, r) => s + (Number(r.perD) || 0), 0));
    const totalPerC = Math.round(tbActive.reduce((s, r) => s + (Number(r.perC) || 0), 0));
    const totalCloseD = Math.round(tbActive.reduce((s, r) => s + (Number(r.closeD) || 0), 0));
    const totalCloseC = Math.round(tbActive.reduce((s, r) => s + (Number(r.closeC) || 0), 0));
    const unbalanced = fs.unbalancedEntries || [];
    const draftCount = (state.journalEntries || []).filter((e) => !isPostedJE(e) && e.status !== 'reversed').length;
    const postedEntries = (state.journalEntries || [])
      .filter((e) => isPostedJE(e) && (!state.periodStart || !e.date || (e.date >= state.periodStart && e.date <= state.periodEnd)))
      .map((e) => ({
        id: String(e.id || ''),
        code: String(e.code || e.id || ''),
        date: String(e.date || ''),
        desc: String(e.desc || ''),
        lines: (e.lines || []).map((ln) => ({
          account: String(ln.account || ''),
          debit: Math.round(Number(ln.debit) || 0),
          credit: Math.round(Number(ln.credit) || 0),
        })),
      }));
    const hasData = tbActive.length > 0;
    const _gateState = (id, ok) => {
      if (id === 'data') {
        return ok
          ? { status: 'ok', statusLabel: 'ĐẠT', statusCode: 'DAT' }
          : { status: 'no_data', statusLabel: 'CHƯA CÓ DL', statusCode: 'CHUA_CO_DL' };
      }
      if (!hasData) return { status: 'no_data', statusLabel: 'CHỜ DL', statusCode: 'CHO_DL' };
      return ok
        ? { status: 'ok', statusLabel: 'ĐẠT', statusCode: 'DAT' }
        : { status: 'fail', statusLabel: 'LỆCH', statusCode: 'LECH' };
    };
    const gates = [
      Object.assign({ id: 'tb', label: 'Bảng CĐPS cân đối (Nợ = Có)', ok: hasData && !!fs.balancedTB && totalPerD === totalPerC && totalCloseD === totalCloseC, detail: `PS: ${totalPerD.toLocaleString('vi-VN')} / ${totalPerC.toLocaleString('vi-VN')} • CK: ${totalCloseD.toLocaleString('vi-VN')} / ${totalCloseC.toLocaleString('vi-VN')}` }, _gateState('tb', !!fs.balancedTB && totalPerD === totalPerC && totalCloseD === totalCloseC)),
      Object.assign({ id: 'bs', label: 'Bảng CĐKT cân đối (TS = Nợ + VCSH + LN)', ok: hasData && !!fs.balancedBS, detail: `TS: ${Math.round(Number(fs.assets) || 0).toLocaleString('vi-VN')} • Nợ: ${Math.round(Number(fs.liabilities) || 0).toLocaleString('vi-VN')} • VCSH: ${Math.round(Number(fs.equity) || 0).toLocaleString('vi-VN')}` }, _gateState('bs', !!fs.balancedBS)),
      Object.assign({ id: 'b03', label: 'LCTT (B03) khớp quỹ đầu/cuối kỳ', ok: hasData && !!cf.reconciled, detail: `Chênh lệch: ${Math.round(Number(cf.diff) || 0).toLocaleString('vi-VN')} đ` }, _gateState('b03', !!cf.reconciled)),
      Object.assign({ id: 'je', label: 'Không còn bút toán lệch Nợ/Có', ok: hasData && unbalanced.length === 0, detail: unbalanced.length ? `${unbalanced.length} bút toán lệch: ${unbalanced.map((x) => x.code).join(', ')}` : '0 bút toán lệch' }, _gateState('je', unbalanced.length === 0)),
      Object.assign({ id: 'data', label: 'Có dữ liệu phát sinh hoặc số dư kỳ báo cáo', ok: hasData, detail: `${tbActive.length} tài khoản có số dư • ${postedEntries.length} BT ghi sổ • ${draftCount} BT nháp` }, _gateState('data', hasData)),
    ];
    const allPassed = gates.every((g) => g.ok);
    return {
      version: 'AuditPro Live Report v10.70',
      generatedAt: new Date().toISOString(),
      meta: {
        companyName: String(state.companyName || ''),
        taxCode: String(state.taxCode || ''),
        address: String(state.address || ''),
        regime: String(state.regime || 'TT99_2025'),
        periodStart: String(state.periodStart || ''),
        periodEnd: String(state.periodEnd || ''),
        periodLabel: String(state.periodLabel || ''),
      },
      allPassed,
      draftCount,
      gates,
      summary: {
        assets: Math.round(Number(fs.assets) || 0),
        liabilities: Math.round(Number(fs.liabilities) || 0),
        equity: Math.round(Number(fs.equity) || 0),
        revenue: Math.round(Number(fs.revenue) || 0),
        expenses: Math.round(Number(fs.expenses) || 0),
        netProfit: Math.round(Number(fs.netProfit) || 0),
        totalPerD, totalPerC, totalCloseD, totalCloseC,
      },
      tb: tbActive.map((r) => ({
        code: String(r.code || ''),
        name: String(r.name || ''),
        openD: Math.round(Number(r.openD) || 0),
        openC: Math.round(Number(r.openC) || 0),
        perD: Math.round(Number(r.perD) || 0),
        perC: Math.round(Number(r.perC) || 0),
        closeD: Math.round(Number(r.closeD) || 0),
        closeC: Math.round(Number(r.closeC) || 0),
      })),
      b03: cf,
      b09,
      tax: {
        vatOutput: Math.round(Number(tc.tax && tc.tax.vatOut) || 0),
        vatInput: Math.round(Number(tc.tax && tc.tax.vatIn) || 0),
        vatPayable: Math.round(Number(tc.tax && tc.tax.vatPayable) || 0),
        citRatePct: Number(tc.cit && tc.cit.citRatePct) || 20,
        citPayable: Math.round(Number(tc.cit && tc.cit.estimatedCit) || 0),
        pitPayable: Math.round(Number(tc.pit && tc.pit.totalPit) || 0),
      },
      postedEntries,
    };
  }

  function buildLiveSignableReportHtml(customMeta) {
    const data = buildLiveSignableReportData();
    if (customMeta && typeof customMeta === 'object') {
      if (customMeta.companyName !== undefined) data.meta.companyName = String(customMeta.companyName || '');
      if (customMeta.taxCode !== undefined) data.meta.taxCode = String(customMeta.taxCode || '');
      if (customMeta.address !== undefined) data.meta.address = String(customMeta.address || '');
    }
    const safeJson = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
    const titleText = `AuditPro — Báo cáo sống ${data.meta.periodLabel || data.meta.periodEnd || ''}`.trim();
    const escHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const fmtVnd = (n) => Math.round(Number(n) || 0).toLocaleString('vi-VN');
    const fmtDateVn = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : (s || '—'); };
    const nowVn = new Date();
    const signDateLine = `Ngày ${String(nowVn.getDate()).padStart(2,'0')} tháng ${String(nowVn.getMonth()+1).padStart(2,'0')} năm ${nowVn.getFullYear()}`;
    const statusBadge = data.allPassed
      ? '<span class="badge ok">ĐỦ ĐIỀU KIỆN KÝ NỘP (5/5 CỔNG ĐẠT)</span>'
      : '<span class="badge warn">BẢN NHÁP — CHƯA ĐỦ ĐIỀU KIỆN KÝ NỘP</span>';

    return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
<title>${escHtml(titleText)}</title>
<style>
  :root {
    --bg: #e2e8f0;
    --panel: #ffffff;
    --card: #f8fafc;
    --border: #cbd5e1;
    --text: #0f172a;
    --muted: #475569;
    --accent: #1e3a8a;
    --err: #3730a3;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.45; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 16px; }
  .head { background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 16px; margin-bottom: 14px; }
  .head-top { display: flex; flex-wrap: wrap; gap: 10px; justify-content: space-between; align-items: center; }
  h1 { margin: 0; font-size: 20px; color: var(--text); }
  h2 { margin: 0 0 10px; font-size: 16px; color: var(--accent); }
  .sub { color: var(--muted); font-size: 13px; margin-top: 4px; }
  .badge { display: inline-block; padding: 5px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; border: 1px solid var(--border); }
  .badge.ok { background: #eff6ff; color: #1e3a8a; border-color: #93c5fd; }
  .badge.warn { background: #eef2ff; color: #3730a3; border-color: #a5b4fc; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 14px; margin-bottom: 14px; }
  .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-top: 12px; }
  label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
  input[type="text"], input[type="search"] { width: 100%; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 9px 11px; font-size: 16px; }
  input:disabled { opacity: 0.72; }
  .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
  .kpi { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 10px; }
  .kpi-lbl { font-size: 12px; color: var(--muted); }
  .kpi-val { font-size: 16px; font-weight: 700; margin-top: 3px; font-variant-numeric: tabular-nums; }
  .gates { display: grid; gap: 8px; }
  .gate { display: flex; justify-content: space-between; gap: 10px; align-items: center; background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 9px 12px; font-size: 13px; }
  .gate .st { font-weight: 700; white-space: nowrap; }
  .gate.ok .st { color: var(--accent); }
  .gate.fail .st { color: var(--err); }
  .gate.no_data .st { color: #64748b; }
  .tbl-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 7px 8px; border-bottom: 1px solid #e2e8f0; text-align: left; vertical-align: top; }
  th { color: var(--muted); font-weight: 600; background: var(--card); }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .sig-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; }
  .sig-box { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 10px; }
  .sig-role { font-size: 13px; font-weight: 700; color: var(--accent); margin-bottom: 6px; }
  canvas.sig-pad { width: 100%; height: 110px; background: #ffffff; border: 1px dashed #94a3b8; border-radius: 8px; touch-action: none; display: block; cursor: crosshair; }
  .sig-actions { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-top: 6px; font-size: 12px; color: var(--muted); }
  .btn-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  button { border: 1px solid var(--border); background: var(--card); color: var(--text); border-radius: 10px; padding: 9px 14px; font-size: 14px; font-weight: 600; cursor: pointer; }
  button.primary { background: #1e3a8a; border-color: #1e3a8a; color: #ffffff; }
  button.sm { padding: 4px 10px; font-size: 12px; border-radius: 7px; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  .seal-box { background: var(--card); border: 1px solid rgba(147,197,253,0.45); border-radius: 10px; padding: 12px; margin-top: 12px; font-size: 12px; word-break: break-all; }
  .note { color: var(--muted); font-size: 12px; margin-top: 8px; }
  .hash-ok { color: var(--accent); font-weight: 700; }
  .hash-fail { color: var(--err); font-weight: 700; }
  .doc-header { display: grid; grid-template-columns: 1.25fr 1fr; gap: 16px; align-items: start; border-bottom: 1.5px solid #0f172a; padding-bottom: 12px; margin-bottom: 14px; }
  .doc-form-no { text-align: center; font-size: 12.5px; line-height: 1.45; color: #0f172a; }
  .doc-form-no strong { font-size: 13px; display: block; }
  .doc-title-block { text-align: center; margin: 10px 0 14px; }
  .doc-title-block h1 { font-size: 20px; letter-spacing: 0.4px; margin: 0 0 4px; color: #0f172a; text-transform: uppercase; }
  .doc-title-block .doc-period { font-size: 13px; font-style: italic; color: #334155; }
  .doc-unit { text-align: right; font-size: 12px; font-style: italic; color: #334155; margin-bottom: 6px; }
  .sig-date-line { text-align: right; font-size: 12.5px; font-style: italic; color: #0f172a; margin: 6px 0 10px; }
  .sig-sub { font-size: 11px; font-style: italic; color: #475569; margin-bottom: 6px; text-align: center; }
  .sig-box { text-align: center; }
  .live-toolbar { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 12px; margin-bottom: 12px; }
  .live-toolbar-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
  .live-toolbar-title { font-size: 13.5px; font-weight: 700; color: var(--text); }
  .live-jump { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; color: var(--accent); text-decoration: none; padding: 5px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--bg); }
  .live-primary-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 8px; }
  .live-export-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
  .live-toolbar button { width: 100%; min-height: 40px; padding: 8px 10px; font-size: 13px; border-radius: 9px; display: inline-flex; align-items: center; justify-content: center; text-align: center; line-height: 1.2; }
  .live-export-grid button { font-size: 12px; font-weight: 600; min-height: 36px; padding: 6px 8px; }
  .seal-btn-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
  .seal-btn-grid button { width: 100%; min-height: 44px; padding: 9px 12px; font-size: 13.5px; }
  @media (max-width: 720px) {
    .live-toolbar button { min-height: 44px; }
    .live-export-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .live-export-grid button:last-child { grid-column: 1 / -1; }
  }
  @media (max-width: 480px) {
    .live-primary-grid, .seal-btn-grid { grid-template-columns: 1fr; }
  }
  @media (max-width: 600px) { .doc-header { grid-template-columns: 1fr; } }
  @page { size: A4 portrait; margin: 15mm 12mm 15mm 18mm; }
  @media print {
    body { background: #fff; color: #000; font-family: "Times New Roman", Times, Arial, serif; font-size: 10.5pt; }
    .head, .card { background: #fff; color: #000; border: none; border-radius: 0; padding: 0; margin: 0 0 10px; box-shadow: none; }
    .kpi, .sig-box, .seal-box { background: #fff; color: #000; border: 1px solid #94a3b8; border-radius: 0; break-inside: avoid; }
    .sig-box { border: none; padding: 4px 6px; }
    .sig-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
    h1, h2, .sig-role { color: #000; }
    h2 { font-size: 11.5pt; margin: 10px 0 6px; border-bottom: 1px solid #334155; padding-bottom: 2px; }
    .sub, .kpi-lbl, label, .note { color: #334155; }
    table { font-size: 9.5pt; }
    th, td { border: 1px solid #475569; padding: 4px 6px; }
    th { background: #f1f5f9 !important; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    input[type="text"] { border: none !important; background: transparent !important; padding: 0 !important; color: #000 !important; font-family: inherit; }
    input[type="text"]::placeholder { color: transparent !important; }
    .no-print { display: none !important; }
    canvas.sig-pad { background: #fff; border: none; height: 26mm; }
    .wrap { max-width: 100%; padding: 0; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    body.blank-pen-sign canvas.sig-pad { visibility: hidden; height: 32mm; }
    body.blank-pen-sign .sig-box { min-height: 44mm; border: none; }
    body.blank-pen-sign .sig-ts { visibility: hidden; }
  }
</style>
</head>
<body>
<div class="wrap">
  <div class="live-toolbar no-print" role="region" aria-label="Công cụ in và xuất báo cáo">
    <div class="live-toolbar-head">
      <div>
        <div class="live-toolbar-title">In &amp; Xuất báo cáo</div>
        <div class="sub">A4 Trắng • Nét đen chuẩn nộp • Hỗ trợ ký tay hoặc ký live</div>
      </div>
      <a href="#btnSeal" class="live-jump">↓ Ký &amp; Niêm phong</a>
    </div>
    <div class="live-primary-grid">
      <button type="button" id="btnPrint" class="primary">In / Lưu PDF A4</button>
      <button type="button" id="btnPrintBlank">In bản ký tay trống (A4)</button>
    </div>
    <div class="live-export-grid">
      <button type="button" id="btnExportWord">Word (.doc)</button>
      <button type="button" id="btnExportExcel">Excel (5 sheet)</button>
      <button type="button" id="btnExportCsv">CSV (UTF-8)</button>
      <button type="button" id="btnDownloadSigned">Bản sống (.html)</button>
      <button type="button" id="btnExportJson">JSON kiểm chứng</button>
    </div>
  </div>
  <div class="card no-print">
    <div class="head-top" style="margin-bottom:8px;">
      <strong style="font-size:13.5px;color:#0f172a;">Kiểm soát độ chính xác trước khi in / ký nộp (ẩn khi in giấy)</strong>
      <div id="topStatusBadge">${statusBadge}</div>
    </div>
    <div class="gates">
      ${data.gates.map((g) => `<div class="gate ${g.status || (g.ok ? 'ok' : 'fail')}"><div><strong>${escHtml(g.label)}</strong><div class="sub">${escHtml(g.detail)}</div></div><div class="st">${escHtml(g.statusLabel || (g.statusLabel || (g.ok ? 'ĐẠT' : 'LỆCH')))}</div></div>`).join('')}
    </div>
    <div class="note">${data.allPassed ? 'Tất cả 5/5 cổng đều đạt. Có thể in ký tay hoặc ký live và niêm phong SHA-256.' : 'Còn cổng chưa đạt (thường do kỳ chưa có phát sinh). Nút niêm phong đang khóa để tránh ký nhầm báo cáo rỗng.'}</div>
  </div>

  <div class="head">
    <div class="doc-header">
      <div>
        <div><label for="metaCompany">Đơn vị báo cáo</label><input type="text" id="metaCompany" value="${escHtml(data.meta.companyName)}" placeholder="Nhập tên công ty..." style="font-weight:700;" /></div>
        <div style="margin-top:4px;"><label for="metaAddr">Địa chỉ trụ sở</label><input type="text" id="metaAddr" value="${escHtml(data.meta.address)}" placeholder="Nhập địa chỉ..." /></div>
        <div style="margin-top:4px;"><label for="metaTax">Mã số thuế</label><input type="text" id="metaTax" value="${escHtml(data.meta.taxCode)}" placeholder="Nhập MST..." /></div>
      </div>
      <div class="doc-form-no">
        <strong>Mẫu số B01 / B02 / B03 / B09</strong>
        <div>(Ban hành theo ${escHtml(data.meta.regime === 'TT133_2016' ? 'Thông tư số 133/2016/TT-BTC' : 'Thông tư số 99/2025/TT-BTC')})</div>
        <div>của Bộ trưởng Bộ Tài chính</div>
      </div>
    </div>
    <div class="doc-title-block">
      <h1>BÁO CÁO TÀI CHÍNH</h1>
      <div class="doc-period">Kỳ báo cáo: Từ ngày <strong>${escHtml(fmtDateVn(data.meta.periodStart))}</strong> đến ngày <strong>${escHtml(fmtDateVn(data.meta.periodEnd))}</strong></div>
    </div>
    <div class="doc-unit">Đơn vị tính: Đồng Việt Nam (VND)</div>
  </div>

  <div class="card">
    <h2>2. Tổng hợp B01 (CĐKT) &amp; B02 (KQKD)</h2>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-lbl">Tổng Tài sản</div><div class="kpi-val">${fmtVnd(data.summary.assets)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Nợ phải trả</div><div class="kpi-val">${fmtVnd(data.summary.liabilities)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Vốn chủ sở hữu</div><div class="kpi-val">${fmtVnd(data.summary.equity)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Doanh thu</div><div class="kpi-val">${fmtVnd(data.summary.revenue)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Chi phí</div><div class="kpi-val">${fmtVnd(data.summary.expenses)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Lợi nhuận sau thuế</div><div class="kpi-val">${fmtVnd(data.summary.netProfit)}</div></div>
    </div>
  </div>

  <div class="card">
    <h2>3. Bảng cân đối phát sinh (CĐPS)</h2>
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>TK</th><th>Tên tài khoản</th><th class="num">PS Nợ</th><th class="num">PS Có</th><th class="num">CK Nợ</th><th class="num">CK Có</th></tr></thead>
        <tbody>
          ${data.tb.map((r) => `<tr><td><strong>${escHtml(r.code)}</strong></td><td>${escHtml(r.name)}</td><td class="num">${fmtVnd(r.perD)}</td><td class="num">${fmtVnd(r.perC)}</td><td class="num">${fmtVnd(r.closeD)}</td><td class="num">${fmtVnd(r.closeC)}</td></tr>`).join('') || '<tr><td colspan="6">Chưa có số liệu.</td></tr>'}
        </tbody>
        <tfoot>
          <tr><th colspan="2">TỔNG CỘNG</th><th class="num">${fmtVnd(data.summary.totalPerD)}</th><th class="num">${fmtVnd(data.summary.totalPerC)}</th><th class="num">${fmtVnd(data.summary.totalCloseD)}</th><th class="num">${fmtVnd(data.summary.totalCloseC)}</th></tr>
        </tfoot>
      </table>
    </div>
  </div>

  <div class="card">
    <h2>4. Báo cáo Lưu chuyển tiền tệ (B03 — Phương pháp trực tiếp)</h2>
    <div class="kpi-grid" style="margin-bottom:10px;">
      <div class="kpi"><div class="kpi-lbl">Tiền đầu kỳ</div><div class="kpi-val">${fmtVnd(data.b03.openingCash)}</div></div>
      <div class="kpi"><div class="kpi-lbl">CFO (Kinh doanh)</div><div class="kpi-val">${fmtVnd(data.b03.cfo)}</div></div>
      <div class="kpi"><div class="kpi-lbl">CFI (Đầu tư)</div><div class="kpi-val">${fmtVnd(data.b03.cfi)}</div></div>
      <div class="kpi"><div class="kpi-lbl">CFF (Tài chính)</div><div class="kpi-val">${fmtVnd(data.b03.cff)}</div></div>
      <div class="kpi"><div class="kpi-lbl">Tiền cuối kỳ</div><div class="kpi-val">${fmtVnd(data.b03.closingCash)}</div></div>
    </div>
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>Mã</th><th>Chỉ tiêu B03</th><th class="num">Số tiền</th></tr></thead>
        <tbody>
          ${(data.b03.items || []).filter((x) => x.amount !== 0).map((x) => `<tr><td>${escHtml(x.code)}</td><td>${escHtml(x.label)}</td><td class="num">${fmtVnd(x.amount)}</td></tr>`).join('') || '<tr><td colspan="3">Không có phát sinh tiền trong kỳ.</td></tr>'}
        </tbody>
      </table>
    </div>
  </div>

  <div class="card">
    <h2>5. Thuyết minh BCTC (B09) &amp; Tóm tắt Thuế</h2>
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>Mục</th><th>Nội dung</th><th>Chi tiết từ sổ cái</th></tr></thead>
        <tbody>
          ${(data.b09.sections || []).map((s) => `<tr><td><strong>${escHtml(s.id)}</strong></td><td>${escHtml(s.title)}</td><td>${escHtml(s.details)}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="sub" style="margin-top:10px;">Thuế GTGT đầu ra: <strong>${fmtVnd(data.tax.vatOutput)}</strong> • Đầu vào: <strong>${fmtVnd(data.tax.vatInput)}</strong> • Phải nộp: <strong>${fmtVnd(data.tax.vatPayable)}</strong> • TNDN tạm tính (${data.tax.citRatePct}%): <strong>${fmtVnd(data.tax.citPayable)}</strong> • TNCN: <strong>${fmtVnd(data.tax.pitPayable)}</strong></div>
  </div>

  <div class="card">
    <h2>6. Truy vết bút toán ghi sổ (${data.postedEntries.length} bút toán)</h2>
    <div class="no-print" style="margin-bottom:8px;">
      <input type="search" id="jeFilter" placeholder="Lọc theo ngày, số chứng từ, tài khoản hoặc diễn giải..." />
    </div>
    <div class="tbl-wrap">
      <table id="jeTable">
        <thead><tr><th>Ngày</th><th>Mã BT</th><th>Diễn giải</th><th>Định khoản</th><th class="num">Số tiền</th></tr></thead>
        <tbody id="jeBody"></tbody>
      </table>
    </div>
  </div>

  <div class="card">
    <h2 class="no-print">7. Chữ ký &amp; Niêm phong toàn vẹn SHA-256</h2>
    <div class="sig-date-line">${signDateLine}</div>
    <div class="sig-grid">
      <div class="sig-box" data-role="preparer">
        <div class="sig-role">Người lập biểu</div>
        <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
        <input type="text" class="sig-name" placeholder="Họ tên người lập..." />
        <canvas class="sig-pad" width="460" height="220"></canvas>
        <div class="sig-actions"><span class="sig-ts">Chưa ký</span><button type="button" class="sm sig-clear no-print">Xóa</button></div>
      </div>
      <div class="sig-box" data-role="chief">
        <div class="sig-role">Kế toán trưởng</div>
        <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
        <input type="text" class="sig-name" placeholder="Họ tên KTT..." />
        <canvas class="sig-pad" width="460" height="220"></canvas>
        <div class="sig-actions"><span class="sig-ts">Chưa ký</span><button type="button" class="sm sig-clear no-print">Xóa</button></div>
      </div>
      <div class="sig-box" data-role="auditor">
        <div class="sig-role">Kiểm toán viên soát xét</div>
        <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
        <input type="text" class="sig-name" placeholder="Họ tên KTV..." />
        <canvas class="sig-pad" width="460" height="220"></canvas>
        <div class="sig-actions"><span class="sig-ts">Chưa ký</span><button type="button" class="sm sig-clear no-print">Xóa</button></div>
      </div>
      <div class="sig-box" data-role="director">
        <div class="sig-role">Giám đốc / Người đại diện</div>
        <div class="sig-sub">(Ký, ghi rõ họ tên, đóng dấu)</div>
        <input type="text" class="sig-name" placeholder="Họ tên Giám đốc..." />
        <canvas class="sig-pad" width="460" height="220"></canvas>
        <div class="sig-actions"><span class="sig-ts">Chưa ký</span><button type="button" class="sm sig-clear no-print">Xóa</button></div>
      </div>
    </div>
    <div class="seal-btn-grid no-print">
      <button type="button" id="btnSeal" class="primary" ${data.allPassed ? '' : 'disabled'}>Xác nhận &amp; Niêm phong SHA-256</button>
      <button type="button" id="btnVerify">Kiểm tra toàn vẹn SHA-256</button>
    </div>
    <div id="sealOut" class="seal-box" style="display:none;"></div>
    <div class="note"><strong>Lưu ý pháp lý:</strong> Chữ ký vẽ tay trên màn hình kèm mã SHA-256 dùng để <strong>ký nháy nội bộ, phê duyệt soát xét và chống sửa đổi số liệu</strong>. Khi nộp chính thức cho cơ quan thuế/kiểm toán, hãy bấm <strong>In / Lưu PDF A4</strong> rồi ký số bằng chứng thư số hợp pháp (USB Token / Remote Signing theo Luật Giao dịch điện tử 2023) hoặc nộp XML qua HTKK/eTax.</div>
  </div>
</div>

<script type="application/json" id="apReportData">${safeJson}</script>
<script type="application/json" id="apSealData">null</script>
<script id="apLiveScript">
(function () {
  var dataEl = document.getElementById('apReportData');
  var sealEl = document.getElementById('apSealData');
  var data = JSON.parse(dataEl.textContent || '{}');
  function fmtVnDateTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 16).replace('T', ' ');
    var vn = new Date(d.getTime() + 7 * 3600000);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return p(vn.getUTCDate()) + '/' + p(vn.getUTCMonth() + 1) + '/' + vn.getUTCFullYear() + ' ' + p(vn.getUTCHours()) + ':' + p(vn.getUTCMinutes()) + ' (GMT+7)';
  }
  var seal = null;
  try { seal = JSON.parse(sealEl.textContent || 'null'); } catch (e) { seal = null; }

  var jeBody = document.getElementById('jeBody');
  var jeFilter = document.getElementById('jeFilter');
  function esc(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function fmt(n) { return Math.round(Number(n) || 0).toLocaleString('vi-VN'); }
  function renderJe(q) {
    var needle = String(q || '').trim().toLowerCase();
    var rows = (data.postedEntries || []).filter(function (e) {
      if (!needle) return true;
      var txt = (e.date + ' ' + e.code + ' ' + e.desc + ' ' + (e.lines || []).map(function (l) { return l.account; }).join(' ')).toLowerCase();
      return txt.indexOf(needle) !== -1;
    });
    jeBody.innerHTML = rows.map(function (e) {
      var drs = (e.lines || []).filter(function (l) { return l.debit > 0; }).map(function (l) { return 'Nợ ' + l.account; }).join(', ');
      var crs = (e.lines || []).filter(function (l) { return l.credit > 0; }).map(function (l) { return 'Có ' + l.account; }).join(', ');
      var amt = (e.lines || []).reduce(function (s, l) { return s + (Number(l.debit) || 0); }, 0);
      return '<tr><td>' + esc(e.date) + '</td><td><strong>' + esc(e.code) + '</strong></td><td>' + esc(e.desc) + '</td><td>' + esc(drs + ' / ' + crs) + '</td><td class="num">' + fmt(amt) + '</td></tr>';
    }).join('') || '<tr><td colspan="5">Không có bút toán khớp điều kiện lọc.</td></tr>';
  }
  renderJe('');
  if (jeFilter) jeFilter.addEventListener('input', function () { renderJe(jeFilter.value); });

  var pads = {};
  document.querySelectorAll('.sig-box').forEach(function (box) {
    var role = box.getAttribute('data-role');
    var canvas = box.querySelector('canvas.sig-pad');
    var nameInput = box.querySelector('.sig-name');
    var tsEl = box.querySelector('.sig-ts');
    var clearBtn = box.querySelector('.sig-clear');
    var ctx = canvas.getContext('2d');
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    var drawing = false, hasInk = false, signedAt = '';
    function pt(ev) {
      var r = canvas.getBoundingClientRect();
      return { x: (ev.clientX - r.left) * (canvas.width / r.width), y: (ev.clientY - r.top) * (canvas.height / r.height) };
    }
    canvas.addEventListener('pointerdown', function (ev) {
      if (seal) return;
      drawing = true;
      canvas.setPointerCapture(ev.pointerId);
      var p = pt(ev);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (!drawing || seal) return;
      var p = pt(ev);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      if (!hasInk) {
        hasInk = true;
        signedAt = new Date().toISOString();
        tsEl.textContent = 'Đã ký ' + fmtVnDateTime(signedAt);
      }
    });
    canvas.addEventListener('pointerup', function () { drawing = false; });
    canvas.addEventListener('pointercancel', function () { drawing = false; });
    clearBtn.addEventListener('click', function () {
      if (seal) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      hasInk = false;
      signedAt = '';
      tsEl.textContent = 'Chưa ký';
    });
    pads[role] = { box: box, canvas: canvas, ctx: ctx, nameInput: nameInput, tsEl: tsEl, clearBtn: clearBtn, getHasInk: function () { return hasInk; }, getSignedAt: function () { return signedAt; }, setSigned: function (imgData, name, ts) {
      nameInput.value = name || '';
      if (ts) { signedAt = ts; tsEl.textContent = 'Đã ký ' + fmtVnDateTime(ts); }
      if (imgData) {
        hasInk = true;
        var img = new Image();
        img.onload = function () { ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height); };
        img.src = imgData;
      }
    }};
  });

  async function sha256Hex(str) {
    if (!window.crypto || !window.crypto.subtle) return 'NO_WEBCRYPTO';
    var buf = new TextEncoder().encode(str);
    var digest = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.prototype.map.call(new Uint8Array(digest), function (b) { return ('00' + b.toString(16)).slice(-2); }).join('');
  }

  function showSeal(msgHtml) {
    var out = document.getElementById('sealOut');
    out.style.display = 'block';
    out.innerHTML = msgHtml;
  }

  function applyLockedUi(s) {
    document.getElementById('metaCompany').disabled = true;
    document.getElementById('metaTax').disabled = true;
    document.getElementById('metaAddr').disabled = true;
    document.getElementById('btnSeal').disabled = true;
    Object.keys(pads).forEach(function (r) {
      pads[r].nameInput.disabled = true;
      pads[r].clearBtn.disabled = true;
    });
    document.getElementById('topStatusBadge').innerHTML = '<span class="badge ok">ĐÃ KÝ &amp; NIÊM PHONG SHA-256</span>';
    showSeal('<div><span class="hash-ok">ĐÃ NIÊM PHONG TOÀN VẸN</span> lúc ' + esc(fmtVnDateTime(s.sealedAt)) + '</div><div><strong>SHA-256:</strong> <code>' + esc(s.sha256) + '</code></div>');
  }

  if (seal && seal.sha256) {
    Object.keys(seal.signatures || {}).forEach(function (r) {
      if (pads[r]) pads[r].setSigned(seal.signatures[r].image, seal.signatures[r].name, seal.signatures[r].signedAt);
    });
    applyLockedUi(seal);
  }

  document.getElementById('btnSeal').addEventListener('click', async function () {
    if (!data.allPassed) { alert('Chưa đủ điều kiện ký nộp vì còn cổng kiểm soát bị lệch.'); return; }
    if (seal) return;
    var sigs = {};
    var signedCount = 0;
    Object.keys(pads).forEach(function (r) {
      var p = pads[r];
      var nm = (p.nameInput.value || '').trim();
      if (p.getHasInk() && nm) {
        signedCount++;
        sigs[r] = { name: nm, signedAt: p.getSignedAt() || new Date().toISOString(), image: p.canvas.toDataURL('image/png') };
      }
    });
    if (signedCount === 0) {
      alert('Vui lòng nhập họ tên và ký live ít nhất 1 vai trò trước khi niêm phong.');
      return;
    }
    data.meta.companyName = (document.getElementById('metaCompany').value || '').trim();
    data.meta.taxCode = (document.getElementById('metaTax').value || '').trim();
    data.meta.address = (document.getElementById('metaAddr').value || '').trim();
    var payload = JSON.stringify({ data: data, signatures: sigs });
    var hash = await sha256Hex(payload);
    if (hash === 'NO_WEBCRYPTO') {
      alert('Trình duyệt không hỗ trợ Web Crypto SHA-256 trong ngữ cảnh hiện tại.');
      return;
    }
    seal = { sealedAt: new Date().toISOString(), sha256: hash, signatures: sigs };
    dataEl.textContent = JSON.stringify(data);
    sealEl.textContent = JSON.stringify(seal);
    applyLockedUi(seal);
  });

  document.getElementById('btnVerify').addEventListener('click', async function () {
    if (!seal || !seal.sha256) {
      showSeal('<div class="hash-fail">Báo cáo chưa được niêm phong SHA-256.</div>');
      return;
    }
    var cur = await sha256Hex(JSON.stringify({ data: data, signatures: seal.signatures || {} }));
    if (cur === seal.sha256) {
      showSeal('<div><span class="hash-ok">TOÀN VẸN 100%:</span> Số liệu và chữ ký khớp chính xác mã SHA-256.</div><div><code>' + esc(cur) + '</code></div>');
    } else {
      showSeal('<div><span class="hash-fail">CẢNH BÁO: Dữ liệu hoặc chữ ký đã bị chỉnh sửa sau khi niêm phong!</span></div><div>Gốc: <code>' + esc(seal.sha256) + '</code><br/>Hiện tại: <code>' + esc(cur) + '</code></div>');
    }
  });

  document.getElementById('btnDownloadSigned').addEventListener('click', async function () {
    data.meta.companyName = (document.getElementById('metaCompany').value || '').trim();
    data.meta.taxCode = (document.getElementById('metaTax').value || '').trim();
    data.meta.address = (document.getElementById('metaAddr').value || '').trim();
    dataEl.textContent = JSON.stringify(data).replace(/</g, '\\\\u003c');
    sealEl.textContent = JSON.stringify(seal).replace(/</g, '\\\\u003c');
    var clone = document.documentElement.cloneNode(true);
    var clonedScript = clone.querySelector('#apLiveScript');
    if (clonedScript && clonedScript.getAttribute('src')) {
      var inlineCode = (typeof window.__AP_LIVE_REPORT_SCRIPT__ === 'string' && window.__AP_LIVE_REPORT_SCRIPT__) ? window.__AP_LIVE_REPORT_SCRIPT__ : '';
      if (!inlineCode) {
        try {
          var resp = await fetch(clonedScript.getAttribute('src'));
          if (resp.ok) inlineCode = await resp.text();
        } catch (err) {}
      }
      if (inlineCode) {
        clonedScript.removeAttribute('src');
        clonedScript.textContent = inlineCode;
      }
    }
    var html = '<!doctype html>\\n' + clone.outerHTML;
    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'auditpro-bao-cao-song-' + (data.meta.periodLabel || data.meta.periodEnd || 'ky') + (seal ? '-da-ky' : '-nhap') + '.html';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  });

  function syncMetaFromInputs() {
    data.meta.companyName = (document.getElementById('metaCompany').value || '').trim();
    data.meta.taxCode = (document.getElementById('metaTax').value || '').trim();
    data.meta.address = (document.getElementById('metaAddr').value || '').trim();
  }
  function triggerBlobDownload(content, mime, filename) {
    var blob = new Blob([content], { type: mime });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function fileBase() {
    return 'auditpro-bao-cao-' + (data.meta.periodLabel || data.meta.periodEnd || 'ky') + (seal ? '-da-ky' : '-nhap');
  }
  function xmlEsc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/[",\\n\\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  document.getElementById('btnExportWord').addEventListener('click', function () {
    syncMetaFromInputs();
    var sigHtml = ['preparer','chief','auditor','director'].map(function (r) {
      var label = { preparer: 'Người lập biểu', chief: 'Kế toán trưởng', auditor: 'Kiểm toán viên', director: 'Giám đốc' }[r];
      var s = seal && seal.signatures && seal.signatures[r];
      var nm = s ? s.name : (pads[r].nameInput.value || '').trim();
      var img = s && s.image ? '<img src="' + s.image + '" style="width:160px;height:75px;border:1px solid #cbd5e1;background:#ffffff;" />' : '<div style="height:65px;"></div>';
      return '<td style="width:25%;text-align:center;vertical-align:top;padding:8px;border:1px solid #cbd5e1;"><strong>' + esc(label) + '</strong><br/>' + img + '<br/><span>' + esc(nm || '(Chưa ký)') + '</span>' + (s ? '<br/><small>' + esc(fmtVnDateTime(s.signedAt)) + '</small>' : '') + '</td>';
    }).join('');
    var wordDoc = '<!doctype html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="vi"><head><meta charset="utf-8" />'
      + '<title>AuditPro Báo cáo</title>'
      + '<style>@page { size: A4; margin: 18mm; } body{font-family:Arial,sans-serif;font-size:11pt;color:#111;} table{width:100%;border-collapse:collapse;margin:10px 0;} th,td{border:1px solid #cbd5e1;padding:5px 7px;font-size:10pt;} th{background:#f1f5f9;} .num{text-align:right;} h1{font-size:16pt;margin:0 0 6px;} h2{font-size:12pt;margin:14px 0 6px;}</style></head><body>'
      + '<h1>BÁO CÁO TÀI CHÍNH — ' + esc(data.meta.companyName || 'ĐƠN VỊ') + '</h1>'
      + '<div>MST: <strong>' + esc(data.meta.taxCode || '—') + '</strong> • Địa chỉ: ' + esc(data.meta.address || '—') + '</div>'
      + '<div>Chế độ: <strong>' + esc(data.meta.regime) + '</strong> • Kỳ: <strong>' + esc(data.meta.periodStart) + ' → ' + esc(data.meta.periodEnd) + '</strong> • Trạng thái: <strong>' + (seal ? 'ĐÃ KÝ &amp; NIÊM PHONG SHA-256' : (data.allPassed ? 'ĐỦ ĐIỀU KIỆN KÝ' : 'BẢN NHÁP')) + '</strong></div>'
      + '<h2>1. Cổng kiểm soát độ chính xác</h2><table><tr><th>Kiểm tra</th><th>Chi tiết</th><th>Kết quả</th></tr>'
      + data.gates.map(function (g) { return '<tr><td>' + esc(g.label) + '</td><td>' + esc(g.detail) + '</td><td><strong>' + (g.ok ? 'ĐẠT' : 'LỆCH') + '</strong></td></tr>'; }).join('') + '</table>'
      + '<h2>2. Tổng hợp B01 / B02</h2><table><tr><th>Tổng Tài sản</th><th>Nợ phải trả</th><th>Vốn CSH</th><th>Doanh thu</th><th>Chi phí</th><th>Lợi nhuận sau thuế</th></tr>'
      + '<tr><td class="num">' + fmt(data.summary.assets) + '</td><td class="num">' + fmt(data.summary.liabilities) + '</td><td class="num">' + fmt(data.summary.equity) + '</td><td class="num">' + fmt(data.summary.revenue) + '</td><td class="num">' + fmt(data.summary.expenses) + '</td><td class="num">' + fmt(data.summary.netProfit) + '</td></tr></table>'
      + '<h2>3. Bảng cân đối phát sinh (CĐPS)</h2><table><tr><th>TK</th><th>Tên tài khoản</th><th class="num">PS Nợ</th><th class="num">PS Có</th><th class="num">CK Nợ</th><th class="num">CK Có</th></tr>'
      + data.tb.map(function (r) { return '<tr><td>' + esc(r.code) + '</td><td>' + esc(r.name) + '</td><td class="num">' + fmt(r.perD) + '</td><td class="num">' + fmt(r.perC) + '</td><td class="num">' + fmt(r.closeD) + '</td><td class="num">' + fmt(r.closeC) + '</td></tr>'; }).join('')
      + '<tr><th colspan="2">TỔNG CỘNG</th><th class="num">' + fmt(data.summary.totalPerD) + '</th><th class="num">' + fmt(data.summary.totalPerC) + '</th><th class="num">' + fmt(data.summary.totalCloseD) + '</th><th class="num">' + fmt(data.summary.totalCloseC) + '</th></tr></table>'
      + '<h2>4. Lưu chuyển tiền tệ (B03 — Trực tiếp)</h2><table><tr><th>Mã</th><th>Chỉ tiêu</th><th class="num">Số tiền</th></tr>'
      + (data.b03.items || []).filter(function (x) { return x.amount !== 0; }).map(function (x) { return '<tr><td>' + esc(x.code) + '</td><td>' + esc(x.label) + '</td><td class="num">' + fmt(x.amount) + '</td></tr>'; }).join('')
      + '<tr><th colspan="2">Tiền đầu kỳ / CFO / CFI / CFF / Cuối kỳ</th><th class="num">' + fmt(data.b03.openingCash) + ' / ' + fmt(data.b03.cfo) + ' / ' + fmt(data.b03.cfi) + ' / ' + fmt(data.b03.cff) + ' / ' + fmt(data.b03.closingCash) + '</th></tr></table>'
      + '<h2>5. Thuyết minh BCTC (B09)</h2><table><tr><th>Mục</th><th>Nội dung</th><th>Chi tiết</th></tr>'
      + (data.b09.sections || []).map(function (s) { return '<tr><td>' + esc(s.id) + '</td><td>' + esc(s.title) + '</td><td>' + esc(s.details) + '</td></tr>'; }).join('') + '</table>'
      + '<h2>6. Xác nhận &amp; Chữ ký</h2><table><tr>' + sigHtml + '</tr></table>'
      + (seal ? '<p style="font-size:9pt;word-break:break-all;"><strong>SHA-256:</strong> ' + esc(seal.sha256) + ' (niêm phong lúc ' + esc(fmtVnDateTime(seal.sealedAt)) + ')</p>' : '')
      + '</body></html>';
    triggerBlobDownload('\\uFEFF' + wordDoc, 'application/msword;charset=utf-8', fileBase() + '.doc');
  });

  document.getElementById('btnExportExcel').addEventListener('click', function () {
    syncMetaFromInputs();
    function rowXml(cells, isHeader) {
      return '<Row>' + cells.map(function (c) {
        if (typeof c === 'number' && isFinite(c)) return '<Cell><Data ss:Type="Number">' + c + '</Data></Cell>';
        return '<Cell' + (isHeader ? ' ss:StyleID="hdr"' : '') + '><Data ss:Type="String">' + xmlEsc(c) + '</Data></Cell>';
      }).join('') + '</Row>';
    }
    var s1 = '<Worksheet ss:Name="TongHop_Gates"><Table>'
      + rowXml(['Chỉ tiêu', 'Giá trị'], true)
      + rowXml(['Đơn vị', data.meta.companyName || ''])
      + rowXml(['Mã số thuế', data.meta.taxCode || ''])
      + rowXml(['Chế độ kế toán', data.meta.regime])
      + rowXml(['Kỳ báo cáo', data.meta.periodStart + ' -> ' + data.meta.periodEnd])
      + rowXml(['Tổng Tài sản', data.summary.assets])
      + rowXml(['Nợ phải trả', data.summary.liabilities])
      + rowXml(['Vốn CSH', data.summary.equity])
      + rowXml(['Doanh thu', data.summary.revenue])
      + rowXml(['Chi phí', data.summary.expenses])
      + rowXml(['Lợi nhuận sau thuế', data.summary.netProfit])
      + rowXml(['SHA-256', seal ? seal.sha256 : 'CHUA_NIEM_PHONG'])
      + rowXml(['Cổng kiểm soát', 'Chi tiết', 'Kết quả'], true)
      + data.gates.map(function (g) { return rowXml([g.label, g.detail, g.statusCode || (g.ok ? 'DAT' : 'LECH')]); }).join('')
      + '</Table></Worksheet>';
    var s2 = '<Worksheet ss:Name="CDPS"><Table>'
      + rowXml(['TK', 'Tên tài khoản', 'ĐK Nợ', 'ĐK Có', 'PS Nợ', 'PS Có', 'CK Nợ', 'CK Có'], true)
      + data.tb.map(function (r) { return rowXml([r.code, r.name, r.openD, r.openC, r.perD, r.perC, r.closeD, r.closeC]); }).join('')
      + rowXml(['TONG', 'Tổng cộng', '', '', data.summary.totalPerD, data.summary.totalPerC, data.summary.totalCloseD, data.summary.totalCloseC])
      + '</Table></Worksheet>';
    var s3 = '<Worksheet ss:Name="B03_LCTT"><Table>'
      + rowXml(['Mã', 'Chỉ tiêu B03', 'Số tiền'], true)
      + rowXml(['00', 'Tiền đầu kỳ', data.b03.openingCash])
      + (data.b03.items || []).filter(function (x) { return x.amount !== 0; }).map(function (x) { return rowXml([x.code, x.label, x.amount]); }).join('')
      + rowXml(['20', 'LCTT thuần từ HĐKD (CFO)', data.b03.cfo])
      + rowXml(['30', 'LCTT thuần từ HĐĐT (CFI)', data.b03.cfi])
      + rowXml(['40', 'LCTT thuần từ HĐTC (CFF)', data.b03.cff])
      + rowXml(['70', 'Tiền cuối kỳ', data.b03.closingCash])
      + '</Table></Worksheet>';
    var s4 = '<Worksheet ss:Name="B09_ThuyetMinh"><Table>'
      + rowXml(['Mục', 'Nội dung', 'Chi tiết'], true)
      + (data.b09.sections || []).map(function (s) { return rowXml([s.id, s.title, s.details]); }).join('')
      + '</Table></Worksheet>';
    var s5 = '<Worksheet ss:Name="ButToan_TruyVet"><Table>'
      + rowXml(['Ngày', 'Mã BT', 'Diễn giải', 'TK', 'Nợ', 'Có'], true)
      + (data.postedEntries || []).map(function (e) {
          return (e.lines || []).map(function (ln) { return rowXml([e.date, e.code, e.desc, ln.account, ln.debit, ln.credit]); }).join('');
        }).join('')
      + '</Table></Worksheet>';
    var xls = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>'
      + '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'
      + '<Styles><Style ss:ID="hdr"><Font ss:Bold="1"/></Style></Styles>'
      + s1 + s2 + s3 + s4 + s5 + '</Workbook>';
    triggerBlobDownload('\\uFEFF' + xls, 'application/vnd.ms-excel;charset=utf-8', fileBase() + '.xls');
  });

  document.getElementById('btnExportCsv').addEventListener('click', function () {
    syncMetaFromInputs();
    var lines = [['Phan', 'Ma/TK', 'Noi dung', 'No/Vao', 'Co/Ra', 'So du/Gia tri'].map(csvCell).join(',')];
    data.tb.forEach(function (r) {
      lines.push(['CDPS', r.code, r.name, r.perD, r.perC, r.closeD - r.closeC].map(csvCell).join(','));
    });
    (data.b03.items || []).filter(function (x) { return x.amount !== 0; }).forEach(function (x) {
      lines.push(['B03', x.code, x.label, '', '', x.amount].map(csvCell).join(','));
    });
    (data.postedEntries || []).forEach(function (e) {
      (e.lines || []).forEach(function (ln) {
        lines.push(['BT', e.date + ' ' + e.code, e.desc + ' (TK ' + ln.account + ')', ln.debit, ln.credit, ''].map(csvCell).join(','));
      });
    });
    triggerBlobDownload('\\uFEFF' + lines.join('\\r\\n'), 'text/csv;charset=utf-8', fileBase() + '.csv');
  });

  document.getElementById('btnExportJson').addEventListener('click', function () {
    syncMetaFromInputs();
    triggerBlobDownload(JSON.stringify({ data: data, seal: seal }, null, 2), 'application/json;charset=utf-8', fileBase() + '.json');
  });

  document.getElementById('btnPrint').addEventListener('click', function () { document.body.classList.remove('blank-pen-sign'); window.print(); });
  document.getElementById('btnPrintBlank').addEventListener('click', function () { document.body.classList.add('blank-pen-sign'); window.print(); setTimeout(function () { document.body.classList.remove('blank-pen-sign'); }, 500); });
})();
</script>
</body>
</html>`;
  }

  function exportLiveSignableReport(customMeta) {
    const html = buildLiveSignableReportHtml(customMeta);
    const periodTag = (state && (state.periodLabel || state.periodEnd)) || todayISO();
    const filename = `auditpro-bao-cao-song-${periodTag}.html`;
    let mode = 'memory';
    // Ưu tiên mở trực tiếp trong tab trình duyệt thật.
    // Để không bị CSP (script-src không có 'unsafe-inline') chặn inline script trong tab about:blank,
    // tách script thực thi ra Blob URL (được phép bởi script-src ... blob:).
    if (typeof global.open === 'function') {
      try {
        const win = global.open('', '_blank');
        if (win && win.document && typeof win.document.write === 'function') {
          let htmlForWin = html;
          let scriptUrl = '';
          let scriptCode = '';
          const scriptMatch = html.match(/<script id="apLiveScript">([\s\S]*?)<\/script>/);
          if (scriptMatch && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            scriptCode = scriptMatch[1];
            const scriptBlob = new Blob([scriptCode], { type: 'application/javascript;charset=utf-8' });
            scriptUrl = URL.createObjectURL(scriptBlob);
            htmlForWin = html.replace(
              /<script id="apLiveScript">[\s\S]*?<\/script>/,
              `<script id="apLiveScript" src="${scriptUrl}"><\/script>`
            );
          }
          win.document.open();
          win.document.write(htmlForWin);
          if (scriptCode) {
            try { win.__AP_LIVE_REPORT_SCRIPT__ = scriptCode; } catch (e) {}
          }
          win.document.close();
          if (scriptUrl) {
            try {
              win.addEventListener('beforeunload', () => {
                try { URL.revokeObjectURL(scriptUrl); } catch (e) {}
              });
            } catch (e) {}
            setTimeout(() => { try { URL.revokeObjectURL(scriptUrl); } catch (e) {} }, 10 * 60 * 1000);
          }
          mode = 'window';
          return { ok: true, mode, filename, bytes: html.length, html };
        }
      } catch (e) {}
    }
    if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      mode = 'download';
    }
    return { ok: true, mode, filename, bytes: html.length, html };
  }

  /* ==================== B03 GIÁN TIẾP / VSA 530 / THƯ QUẢN LÝ / REAL XLSX ==================== */
  function computeCashFlowIndirect() {
    if (!state) loadState();
    const bal = computeAccountBalances();
    const rows = Array.isArray(bal) ? bal : Object.values((bal && bal.map) || {});
    const fs = computeFinancialStatements();
    const cfDirect = computeCashFlowStatement();
    const sumDelta = (prefix, mode) => rows
      .filter((r) => String(r.code || '').startsWith(prefix))
      .reduce((s, r) => {
        const openN = mode === 'credit' ? ((Number(r.openC) || 0) - (Number(r.openD) || 0)) : ((Number(r.openD) || 0) - (Number(r.openC) || 0));
        const closeN = mode === 'credit' ? ((Number(r.closeC) || 0) - (Number(r.closeD) || 0)) : ((Number(r.closeD) || 0) - (Number(r.closeC) || 0));
        return s + (closeN - openN);
      }, 0);
    const _cit821 = (state.journalEntries || [])
      .filter((e) => isPostedJE(e) && !(e.isClosing === true || (Array.isArray(e.lines) && e.lines.some((ln) => String(ln.account || '').startsWith('911')))) && (!state.periodStart || !e.date || (e.date >= state.periodStart && e.date <= state.periodEnd)))
      .reduce((s, e) => s + (e.lines || []).filter((ln) => String(ln.account || '').startsWith('821')).reduce((a, ln) => a + (Number(ln.debit) || 0) - (Number(ln.credit) || 0), 0), 0);
    const profitBeforeTax = Math.round((Number(fs.revenue) || 0) - ((Number(fs.expenses) || 0) - _cit821));
    const depAdj = Math.round(sumDelta('214', 'credit')); // +Khấu hao
    const dAr = Math.round(-sumDelta('131', 'debit')); // Tăng phải thu -> giảm tiền
    const dInv = Math.round(-sumDelta('15', 'debit')); // Tăng HTK -> giảm tiền
    const dPrepaid = Math.round(-sumDelta('242', 'debit')); // Tăng chi phí trả trước -> giảm tiền
    const dAp = Math.round(sumDelta('331', 'credit')); // Tăng phải trả -> tăng tiền
    const cfoIndirect = profitBeforeTax + depAdj + dAr + dInv + dPrepaid + dAp;
    const diffVsDirect = cfoIndirect - cfDirect.cfo;
    return {
      method: 'indirect',
      profitBeforeTax,
      depAdj,
      dAr,
      dInv,
      dPrepaid,
      dAp,
      cfoIndirect,
      cfoDirect: cfDirect.cfo,
      diffVsDirect,
      reconciledWithDirect: Math.abs(diffVsDirect) <= 1,
    };
  }

  function computeVsa530SampleSize(opts) {
    const o = opts || {};
    const pop = Math.max(0, Number(o.populationValue) || 0);
    const tm = Math.max(0, Number(o.tolerableMisstatement) || 0);
    const risk = String(o.riskLevel || 'medium').toLowerCase();
    const confidenceFactor = risk === 'high' ? 3.0 : (risk === 'low' ? 1.0 : 1.6);
    if (!pop || !tm) {
      return { ok: false, error: 'Cần nhập giá trị tổng thể và sai sót có thể bỏ qua (PM/TM > 0).', sampleSize: 0, samplingInterval: 0, confidenceFactor, risk };
    }
    const rawSize = (pop / tm) * confidenceFactor;
    const sampleSize = Math.max(1, Math.ceil(rawSize));
    const samplingInterval = Math.round(pop / sampleSize);
    return {
      ok: true,
      standard: 'VSA 530 (MUS — Lấy mẫu theo đơn vị tiền tệ)',
      risk,
      confidenceFactor,
      populationValue: Math.round(pop),
      tolerableMisstatement: Math.round(tm),
      sampleSize,
      samplingInterval,
      note: 'Hệ số tin cậy tham khảo: Rủi ro cao 3.0 (~95%), Trung bình 1.6 (~80%), Thấp 1.0 (~63%). KTV điều chỉnh theo xét đoán chuyên môn.',
    };
  }

  function buildManagementLetterHtml(customMeta) {
    if (!state) loadState();
    const data = buildLiveSignableReportData();
    const diags = typeof diagnoseData === 'function' ? (diagnoseData() || []) : [];
    const company = (customMeta && customMeta.companyName) || data.meta.companyName || '……………………………………';
    const taxCode = (customMeta && customMeta.taxCode) || data.meta.taxCode || '…………………………';
    const escH = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const rows = diags.length
      ? diags.map((d, i) => `<tr><td style="text-align:center;">${i + 1}</td><td>${escH(d.sev === 'err' ? 'Cao' : (d.sev === 'warn' ? 'Trung bình' : 'Gợi ý'))}</td><td>${escH(d.msg || '')}</td><td>Rà soát, đối chiếu chứng từ gốc và điều chỉnh trước khi khóa sổ / phát hành BCTC.</td></tr>`).join('')
      : '<tr><td colspan="4">Không có cảnh báo tự động trong kỳ; KTV bổ sung các phát hiện kiểm toán thủ công tại đây.</td></tr>';
    return `<!doctype html><html lang="vi"><head><meta charset="utf-8" /><title>Thư quản lý — ${escH(company)}</title>
<style>
  @page { size: A4 portrait; margin: 18mm 16mm; }
  body { font-family: Arial, sans-serif; font-size: 11pt; color: #111; line-height: 1.45; margin: 0; padding: 18px; }
  h1 { font-size: 16pt; margin: 0 0 6px; color: #0f1f3d; text-align: center; }
  h2 { font-size: 12pt; margin: 14px 0 6px; color: #0f1f3d; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0; }
  th, td { border: 1px solid #94a3b8; padding: 6px 8px; font-size: 10pt; vertical-align: top; }
  th { background: #f1f5f9; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  .sig td { width: 50%; text-align: center; height: 110px; vertical-align: top; }
</style></head><body>
  <h1>THƯ QUẢN LÝ (MANAGEMENT LETTER)</h1>
  <p style="text-align:center;margin:0 0 12px;">Kỳ kiểm toán / kế toán: <strong>${escH(data.meta.periodStart)} → ${escH(data.meta.periodEnd)}</strong> • Chế độ: <strong>${escH(data.meta.regime)}</strong></p>
  <p><strong>Kính gửi Ban Giám đốc:</strong> ${escH(company)} (MST: ${escH(taxCode)})</p>
  <p>Trong quá trình kiểm tra, soát xét số liệu và hệ thống kiểm soát nội bộ kỳ báo cáo nêu trên, chúng tôi tổng hợp các điểm cần lưu ý và khuyến nghị như sau:</p>
  <h2>1. Tổng hợp phát hiện &amp; kiến nghị</h2>
  <table><thead><tr><th style="width:8%;">STT</th><th style="width:14%;">Mức độ</th><th>Nội dung phát hiện</th><th>Khuyến nghị xử lý</th></tr></thead><tbody>${rows}</tbody></table>
  <h2>2. Xác nhận tiếp nhận (Ký sống trên bản in A4)</h2>
  <table class="sig"><tr>
    <td><strong>ĐẠI DIỆN ĐƠN VỊ KIỂM TOÁN / SOÁT XÉT</strong><br/><small>(Ký, ghi rõ họ tên)</small></td>
    <td><strong>ĐẠI DIỆN BAN GIÁM ĐỐC ĐƠN VỊ</strong><br/><small>(Ký, ghi rõ họ tên và đóng dấu nếu cần)</small></td>
  </tr></table>
</body></html>`;
  }

  function exportManagementLetter(customMeta) {
    const html = buildManagementLetterHtml(customMeta);
    const filename = `auditpro-thu-quan-ly-${(state && (state.periodLabel || state.periodEnd)) || todayISO()}.html`;
    if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    return { ok: true, filename, bytes: html.length };
  }

  function exportLiveReportXlsx(customMeta) {
    const XLSX = global.XLSX;
    if (!XLSX || !XLSX.utils || !XLSX.writeFile) {
      return { ok: false, error: 'SheetJS (.xlsx) chưa sẵn sàng (cần kết nối mạng khi tải lần đầu). Bạn vẫn có thể xuất .xls offline từ file Báo cáo sống.' };
    }
    const data = buildLiveSignableReportData();
    if (customMeta && typeof customMeta === 'object') {
      if (customMeta.companyName !== undefined) data.meta.companyName = String(customMeta.companyName || '');
      if (customMeta.taxCode !== undefined) data.meta.taxCode = String(customMeta.taxCode || '');
    }
    const wb = XLSX.utils.book_new();
    const s1 = [
      ['Chỉ tiêu', 'Giá trị', 'Ghi chú'],
      ['Đơn vị', data.meta.companyName || '', ''],
      ['Mã số thuế', data.meta.taxCode || '', ''],
      ['Chế độ kế toán', data.meta.regime, ''],
      ['Kỳ báo cáo', `${data.meta.periodStart} -> ${data.meta.periodEnd}`, ''],
      ['Tổng Tài sản', data.summary.assets, 'VND'],
      ['Nợ phải trả', data.summary.liabilities, 'VND'],
      ['Vốn CSH', data.summary.equity, 'VND'],
      ['Doanh thu', data.summary.revenue, 'VND'],
      ['Chi phí', data.summary.expenses, 'VND'],
      ['Lợi nhuận sau thuế', data.summary.netProfit, 'VND'],
      [],
      ['Cổng kiểm soát', 'Kết quả', 'Chi tiết'],
      ...data.gates.map((g) => [g.label, g.statusCode || (g.ok ? 'DAT' : 'LECH'), g.detail]),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s1), 'TongHop_Gates');
    const s2 = [
      ['TK', 'Tên tài khoản', 'ĐK Nợ', 'ĐK Có', 'PS Nợ', 'PS Có', 'CK Nợ', 'CK Có'],
      ...data.tb.map((r) => [r.code, r.name, r.openD, r.openC, r.perD, r.perC, r.closeD, r.closeC]),
      ['TONG', 'Tổng cộng', '', '', data.summary.totalPerD, data.summary.totalPerC, data.summary.totalCloseD, data.summary.totalCloseC],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s2), 'CDPS');
    const s3 = [
      ['Mã', 'Chỉ tiêu B03', 'Số tiền'],
      ['00', 'Tiền đầu kỳ', data.b03.openingCash],
      ...(data.b03.items || []).filter((x) => x.amount !== 0).map((x) => [x.code, x.label, x.amount]),
      ['20', 'LCTT thuần HĐKD (CFO)', data.b03.cfo],
      ['30', 'LCTT thuần HĐĐT (CFI)', data.b03.cfi],
      ['40', 'LCTT thuần HĐTC (CFF)', data.b03.cff],
      ['70', 'Tiền cuối kỳ', data.b03.closingCash],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s3), 'B03_LCTT');
    const s4 = [['Mục', 'Nội dung', 'Chi tiết'], ...(data.b09.sections || []).map((s) => [s.id, s.title, s.details])];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s4), 'B09_ThuyetMinh');
    const s5 = [['Ngày', 'Mã BT', 'Diễn giải', 'TK', 'Nợ', 'Có']];
    (data.postedEntries || []).forEach((e) => (e.lines || []).forEach((ln) => s5.push([e.date, e.code, e.desc, ln.account, ln.debit, ln.credit])));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s5), 'ButToan_TruyVet');
    const filename = `auditpro-bao-cao-${data.meta.periodLabel || data.meta.periodEnd || todayISO()}.xlsx`;
    XLSX.writeFile(wb, filename);
    return { ok: true, filename, sheets: 5 };
  }

  function exportLiveReportPdf(customMeta) {
    const pm = global.pdfMake;
    if (!pm || typeof pm.createPdf !== 'function') {
      return { ok: false, error: 'Thư viện PDF UTF-8 (pdfmake) chưa tải xong hoặc đang offline. Hãy dùng nút In / Lưu PDF A4.' };
    }
    const data = buildLiveSignableReportData();
    if (customMeta && typeof customMeta === 'object') {
      if (customMeta.companyName !== undefined) data.meta.companyName = String(customMeta.companyName || '');
      if (customMeta.taxCode !== undefined) data.meta.taxCode = String(customMeta.taxCode || '');
      if (customMeta.address !== undefined) data.meta.address = String(customMeta.address || '');
    }
    const f = (n) => Math.round(Number(n) || 0).toLocaleString('vi-VN');
    const docDef = {
      pageSize: 'A4',
      pageMargins: [34, 38, 34, 38],
      defaultStyle: { font: 'Roboto', fontSize: 9.5, color: '#111827' },
      footer: (cur, total) => ({ text: `AuditPro — Trang ${cur} / ${total}`, alignment: 'right', fontSize: 8.5, color: '#475569', margin: [34, 10, 34, 0] }),
      content: [
        { text: 'BÁO CÁO TÀI CHÍNH — AUDITPRO', fontSize: 15, bold: true, color: '#0f1f3d', margin: [0, 0, 0, 4] },
        { text: `Đơn vị: ${data.meta.companyName || '—'} | MST: ${data.meta.taxCode || '—'} | Chế độ: ${data.meta.regime} | Kỳ: ${data.meta.periodStart} → ${data.meta.periodEnd}`, fontSize: 9, color: '#334155', margin: [0, 0, 0, 10] },
        { text: '1. Cổng kiểm soát độ chính xác', bold: true, fontSize: 11, color: '#0f1f3d', margin: [0, 4, 0, 4] },
        { table: { headerRows: 1, widths: ['*', 'auto', 55], body: [
          [{ text: 'Tiêu chí', bold: true }, { text: 'Chi tiết', bold: true }, { text: 'Kết quả', bold: true, alignment: 'center' }],
          ...data.gates.map((g) => [g.label, g.detail, { text: g.statusLabel || (g.ok ? 'ĐẠT' : 'LỆCH'), bold: true, alignment: 'center' }])
        ]}},
        { text: '2. Bảng cân đối phát sinh (CĐPS)', bold: true, fontSize: 11, color: '#0f1f3d', margin: [0, 10, 0, 4] },
        { table: { headerRows: 1, widths: [38, '*', 62, 62, 62, 62], body: [
          [{ text: 'TK', bold: true }, { text: 'Tên tài khoản', bold: true }, { text: 'PS Nợ', bold: true, alignment: 'right' }, { text: 'PS Có', bold: true, alignment: 'right' }, { text: 'CK Nợ', bold: true, alignment: 'right' }, { text: 'CK Có', bold: true, alignment: 'right' }],
          ...data.tb.map((r) => [r.code, r.name, { text: f(r.perD), alignment: 'right' }, { text: f(r.perC), alignment: 'right' }, { text: f(r.closeD), alignment: 'right' }, { text: f(r.closeC), alignment: 'right' }]),
          [{ text: 'TỔNG', bold: true, colSpan: 2 }, {}, { text: f(data.summary.totalPerD), bold: true, alignment: 'right' }, { text: f(data.summary.totalPerC), bold: true, alignment: 'right' }, { text: f(data.summary.totalCloseD), bold: true, alignment: 'right' }, { text: f(data.summary.totalCloseC), bold: true, alignment: 'right' }]
        ]}},
        { text: '3. Lưu chuyển tiền tệ (B03 — Trực tiếp)', bold: true, fontSize: 11, color: '#0f1f3d', margin: [0, 10, 0, 4] },
        { table: { headerRows: 1, widths: [34, '*', 78], body: [
          [{ text: 'Mã', bold: true }, { text: 'Chỉ tiêu B03', bold: true }, { text: 'Số tiền', bold: true, alignment: 'right' }],
          ['00', 'Tiền đầu kỳ', { text: f(data.b03.openingCash), alignment: 'right' }],
          ...(data.b03.items || []).filter((x) => x.amount !== 0).map((x) => [x.code, x.label, { text: f(x.amount), alignment: 'right' }]),
          ['20', 'LCTT thuần HĐKD (CFO)', { text: f(data.b03.cfo), bold: true, alignment: 'right' }],
          ['30', 'LCTT thuần HĐĐT (CFI)', { text: f(data.b03.cfi), bold: true, alignment: 'right' }],
          ['40', 'LCTT thuần HĐTC (CFF)', { text: f(data.b03.cff), bold: true, alignment: 'right' }],
          ['70', 'Tiền cuối kỳ', { text: f(data.b03.closingCash), bold: true, alignment: 'right' }]
        ]}},
        { text: '4. Thuyết minh BCTC (B09)', bold: true, fontSize: 11, color: '#0f1f3d', margin: [0, 10, 0, 4] },
        { table: { headerRows: 1, widths: [28, 150, '*'], body: [
          [{ text: 'Mục', bold: true }, { text: 'Nội dung', bold: true }, { text: 'Chi tiết', bold: true }],
          ...(data.b09.sections || []).map((s) => [s.id, s.title, s.details])
        ]}},
        { text: '5. Khu vực ký xác nhận (In A4 ký sống)', bold: true, fontSize: 11, color: '#0f1f3d', margin: [0, 14, 0, 6] },
        { table: { widths: ['25%', '25%', '25%', '25%'], heights: [24, 62], body: [
          [{ text: 'Người lập biểu', bold: true, alignment: 'center' }, { text: 'Kế toán trưởng', bold: true, alignment: 'center' }, { text: 'Kiểm toán viên', bold: true, alignment: 'center' }, { text: 'Giám đốc', bold: true, alignment: 'center' }],
          ['', '', '', '']
        ]}}
      ]
    };
    const filename = `auditpro-bao-cao-${data.meta.periodLabel || data.meta.periodEnd || todayISO()}.pdf`;
    pm.createPdf(docDef).download(filename);
    return { ok: true, filename };
  }

