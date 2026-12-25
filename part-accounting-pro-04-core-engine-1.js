  // ==================== CORE ACCOUNTING ENGINE ====================
  function findAccount(code) {
    if (!state) loadState();
    const c = String(code || '').trim();
    return state.accounts.find((a) => a.code === c) || null;
  }

  function isPostedJE(je) {
    return !!je && !je.voided && (je.status === 'posted' || je.status === undefined || je.status === null || je.status === '');
  }

  function computeAccountBalances(opts) {
    if (!state) loadState();
    const includeAll = !!(opts && opts.includeAllDates);
    const map = new Map();
    state.accounts.forEach((a) => {
      map.set(a.code, {
        code: a.code, name: a.name, group: a.group, level: a.level,
        nature: a.nature, active: a.active !== false,
        openD: Number(a.openD) || 0, openC: Number(a.openC) || 0,
        _priorD: 0, _priorC: 0,
        perD: 0, perC: 0, closeD: 0, closeC: 0
      });
    });
    state.journalEntries.forEach((je) => {
      if (!isPostedJE(je)) return;
      const dt = String(je.date || '').trim();
      const isPrior = !includeAll && state.periodStart && dt && dt < state.periodStart;
      const isFuture = !includeAll && state.periodEnd && dt && dt > state.periodEnd;
      if (isFuture) return;
      (je.lines || []).forEach((ln) => {
        const row = map.get(String(ln.account || '').trim());
        if (!row) return;
        const d = Number(ln.debit) || 0;
        const c = Number(ln.credit) || 0;
        if (isPrior) {
          row._priorD += d;
          row._priorC += c;
        } else {
          row.perD += d;
          row.perC += c;
        }
      });
    });
    map.forEach((row) => {
      const openNet = (row.openD - row.openC) + (row._priorD - row._priorC);
      if (openNet >= 0) { row.openD = Math.round(openNet); row.openC = 0; }
      else { row.openD = 0; row.openC = Math.round(-openNet); }
      delete row._priorD;
      delete row._priorC;
      const net = (row.openD - row.openC) + (row.perD - row.perC);
      if (net >= 0) { row.closeD = Math.round(net); row.closeC = 0; }
      else { row.closeD = 0; row.closeC = Math.round(-net); }
    });
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }

  function validateJournalEntry(entry) {
    if (!state) loadState();
    const errors = [];
    const warnings = [];
    if (!entry || typeof entry !== 'object') return { ok: false, errors: ['Bút toán rỗng.'], warnings };
    const dt = String(entry.date || '').trim();
    if (!isValidIsoDate(dt)) {
      errors.push(`Ngày hạch toán (${dt || 'trống'}) không hợp lệ hoặc không tồn tại trên lịch.`);
    } else {
      if (isPeriodLocked(dt)) {
        errors.push(`Kỳ kế toán ${dt.slice(0, 7)} ĐÃ KHÓA — không thể ghi sổ mới hoặc sửa đổi.`);
      }
      if (state.periodStart && state.periodEnd && (dt < state.periodStart || dt > state.periodEnd)) {
        errors.push(`Ngày hạch toán (${dt}) nằm ngoài kỳ kế toán (${state.periodStart} → ${state.periodEnd}).`);
      }
    }
    if (!String(entry.desc || '').trim()) {
      errors.push('Thiếu diễn giải bút toán.');
    }
    const lines = Array.isArray(entry.lines) ? entry.lines.filter((l) => l && (Number(l.debit) !== 0 || Number(l.credit) !== 0)) : [];
    if (lines.length < 2) {
      errors.push('Bút toán kép phải có ít nhất 2 dòng Nợ/Có có giá trị > 0.');
    }
    let sumDMinor = 0, sumCMinor = 0;
    lines.forEach((ln, idx) => {
      const code = String(ln.account || '').trim();
      const acc = findAccount(code);
      if (!acc) errors.push(`Dòng ${idx + 1}: tài khoản "${code}" không tồn tại trong hệ thống tài khoản.`);
      else if (acc.active === false) errors.push(`Dòng ${idx + 1}: tài khoản "${code}" đang bị khóa/ngừng sử dụng.`);
      else if (state.accounts.some((a) => a && a.code !== code && String(a.code).startsWith(code))) {
        errors.push(`Dòng ${idx + 1}: TK "${code}" là tài khoản tổng hợp (có TK chi tiết) — chỉ ghi sổ vào TK chi tiết để tránh cộng trùng cha/con.`);
      }
      const rawD = ln.debit === '' || ln.debit === null || ln.debit === undefined ? 0 : Number(ln.debit);
      const rawC = ln.credit === '' || ln.credit === null || ln.credit === undefined ? 0 : Number(ln.credit);
      if (!Number.isFinite(rawD) || !Number.isFinite(rawC)) {
        errors.push(`Dòng ${idx + 1}: số tiền Nợ/Có không hợp lệ (${String(ln.debit)} / ${String(ln.credit)}).`);
        return;
      }
      const d = rawD;
      const c = rawC;
      if (d < 0 || c < 0) errors.push(`Dòng ${idx + 1}: số tiền Nợ/Có không được âm.`);
      if (!isSafeMoneyAmount(d) || !isSafeMoneyAmount(c)) {
        errors.push(`Dòng ${idx + 1}: số tiền vượt ngưỡng an toàn (tối đa 90 nghìn tỷ VNĐ / dòng) — cần tách hoặc xác nhận lại.`);
      }
      if (d > 0 && c > 0) errors.push(`Dòng ${idx + 1}: vừa có Nợ vừa có Có trên cùng dòng — tách thành 2 dòng riêng.`);
      if (!Number.isFinite(d) || !Number.isFinite(c)) errors.push(`Dòng ${idx + 1}: số tiền không phải số hữu hạn.`);
      else if (Math.abs(d * 100 - Math.round(d * 100)) > 1e-6 || Math.abs(c * 100 - Math.round(c * 100)) > 1e-6) {
        errors.push(`Dòng ${idx + 1}: số tiền có hơn 2 chữ số thập phân — không tự làm tròn khi ghi sổ.`);
      }
      sumDMinor += toMinor(d);
      sumCMinor += toMinor(c);
    });
    if (!Number.isSafeInteger(sumDMinor) || !Number.isSafeInteger(sumCMinor)) {
      errors.push('Tổng phát sinh vượt giới hạn số nguyên an toàn của JavaScript — không thể ghi sổ.');
    }
    const sumD = fromMinor(sumDMinor);
    const sumC = fromMinor(sumCMinor);
    if (sumDMinor !== sumCMinor) {
      errors.push(`Tổng phát sinh Nợ (${fmt(sumD)}) KHÔNG BẰNG tổng phát sinh Có (${fmt(sumC)}), chênh ${fmt(fromMinor(Math.abs(sumDMinor - sumCMinor)))}.`);
    }
    // Check duplicate journal entry
    const sig = `${dt}|${sumDMinor}|${String(entry.desc || '').trim().toLowerCase()}`;
    const dup = state.journalEntries.find((j) => !j.voided && `${j.date}|${toMinor(j.totalDebit || 0)}|${String(j.desc || '').trim().toLowerCase()}` === sig);
    if (dup) warnings.push(`Cảnh báo: có thể trùng bút toán ${dup.code || dup.id} (cùng ngày, số tiền và diễn giải).`);
    // Check negative cash fund (TK 111*)
    let cashCreditMinor = 0, cashDebitMinor = 0;
    lines.forEach((ln) => {
      if (String(ln.account || '').startsWith('111')) {
        cashDebitMinor += toMinor(ln.debit || 0);
        cashCreditMinor += toMinor(ln.credit || 0);
      }
    });
    if (cashCreditMinor > cashDebitMinor && !entry.allowNegativeCash) {
      const balRows = computeAccountBalances();
      const balList = Array.isArray(balRows) ? balRows : Object.keys(balRows || {}).map((k) => ({ code: k, ...(balRows[k] || {}) }));
      let curCashMinor = 0;
      balList.forEach((b) => {
        if (String(b && b.code || '').startsWith('111')) {
          curCashMinor += toMinor(Number(b.closeD || 0) - Number(b.closeC || 0));
        }
      });
      // C4 (v10.37): Kiểm tra quỹ tiền mặt lũy kế theo ngày chứng từ (chặn ghi lùi ngày làm âm quỹ)
      let openCashMinor = 0;
      (state.accounts || []).forEach((ac) => {
        if (ac && String(ac.code || '').startsWith('111')) {
          openCashMinor += toMinor((Number(ac.openD) || 0) - (Number(ac.openC) || 0));
        }
      });
      let cashAsOfMinor = openCashMinor;
      (state.journalEntries || []).forEach((je) => {
        if (!isPostedJE(je)) return;
        const jDate = String(je.date || '');
        if (!dt || !jDate || jDate <= dt) {
          (je.lines || []).forEach((ln) => {
            if (String(ln.account || '').startsWith('111')) {
              cashAsOfMinor += toMinor(ln.debit || 0) - toMinor(ln.credit || 0);
            }
          });
        }
      });
      const projectedMinor = curCashMinor + cashDebitMinor - cashCreditMinor;
      const projectedAsOfMinor = cashAsOfMinor + cashDebitMinor - cashCreditMinor;
      if (projectedAsOfMinor < 0) {
        errors.push(`Quỹ tiền mặt (TK 111) tại ngày ${dt} không đủ để chi: tồn đến ngày ${dt} là ${fmt(fromMinor(cashAsOfMinor))}, chi ròng ${fmt(fromMinor(cashCreditMinor - cashDebitMinor))}, sẽ âm ${fmt(fromMinor(-projectedAsOfMinor))}.`);
      } else if (projectedMinor < 0) {
        errors.push(`Quỹ tiền mặt (TK 111) không đủ để chi: tồn hiện tại ${fmt(fromMinor(curCashMinor))}, chi ròng ${fmt(fromMinor(cashCreditMinor - cashDebitMinor))}, sẽ âm ${fmt(fromMinor(-projectedMinor))}.`);
      }
    }
    return { ok: errors.length === 0, errors, warnings, totalDebit: sumD, totalCredit: sumC, cleanLines: lines };
  }

  function nextJeCode(prefix) {
    if (!state) loadState();
    let n = state.journalEntries.length + 1;
    let code = prefix + String(n).padStart(4, '0');
    while (state.journalEntries.some((j) => j.code === code)) { n += 1; code = prefix + String(n).padStart(4, '0'); }
    return code;
  }

  function postJournalEntry(entry) {
    return postLinkedEntry(entry, null);
  }

  function postLinkedEntry(entry, inventoryRow) {
    if (!state) loadState();
    if (entry && entry.idempotencyKey) {
      const existing = state.journalEntries.find((j) => j.idempotencyKey === entry.idempotencyKey && !j.voided);
      if (existing) return { ok: true, entry: existing, duplicate: true, warnings: ['Bút toán đã ghi trước đó (chặn ghi trùng).'] };
    }
    if (entry && entry.code && state.journalEntries.some((j) => j.code === entry.code && !j.voided)) {
      return { ok: false, errors: [`Mã bút toán "${entry.code}" đã tồn tại — không ghi trùng mã.`], warnings: [] };
    }
    const v = validateJournalEntry(entry);
    if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings };
    const je = {
      id: uid('je'),
      code: entry.code || nextJeCode('BT-'),
      idempotencyKey: entry.idempotencyKey || '',
      depPlan: Array.isArray(entry.depPlan) ? entry.depPlan : undefined,
      date: entry.date,
      voucherId: entry.voucherId || '',
      desc: String(entry.desc).trim(),
      lines: v.cleanLines.map((l) => ({
        account: String(l.account).trim(),
        debit: fromMinor(toMinor(l.debit)),
        credit: fromMinor(toMinor(l.credit)),
        note: String(l.note || '').trim()
      })),
      totalDebit: v.totalDebit,
      totalCredit: v.totalCredit,
      status: 'posted',
      voided: false,
      isClosing: Boolean(entry.isClosing),
      createdAt: new Date().toISOString()
    };
    const prevLogs = Array.isArray(state.logs) ? state.logs.slice() : [];
    if (inventoryRow) inventoryRow.journalId = je.id;
    state.journalEntries.unshift(je);
    addAccLog('Ghi sổ bút toán', `${je.code}: ${je.desc} (${fmt(je.totalDebit)})`);
    if (!saveState()) {
      state.journalEntries = state.journalEntries.filter((j) => j.id !== je.id);
      state.logs = prevLogs;
      return { ok: false, errors: ['Không lưu được vào bộ nhớ (đầy). Bút toán đã hoàn tác, chưa ghi sổ.'], warnings: v.warnings };
    }
    return { ok: true, entry: je, warnings: v.warnings };
  }

  function reverseJournalEntry(jeId, reason, actor, revDate) {
    if (!state) loadState();
    const orig = (state.journalEntries || []).find((j) => j.id === jeId || j.code === jeId);
    if (!orig) return { ok: false, error: 'Không tìm thấy bút toán gốc cần đảo.' };
    if (!isPostedJE(orig)) return { ok: false, error: `Chỉ đảo được bút toán đã ghi sổ. Bút toán ${orig.code} đang ở trạng thái "${orig.status || 'nháp'}".` };
    if (orig.reversesId) return { ok: false, error: `Không thể đảo ngược lại chính bút toán đảo (${orig.code}) — hãy lập bút toán điều chỉnh mới nếu cần.` };
    if (orig.voided || orig.reversedById) return { ok: false, error: `Bút toán ${orig.code} đã được đảo/hủy trước đó (${orig.reversedById || 'voided'}).` };
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) return { ok: false, error: 'Bắt buộc nhập lý do đảo bút toán để lưu vết kiểm toán.' };
    const dt = String(revDate || todayISO()).trim();
    if (!isValidIsoDate(dt)) return { ok: false, error: `Ngày đảo bút toán (${dt}) không hợp lệ hoặc không tồn tại trên lịch.` };
    if (isPeriodLocked(dt)) return { ok: false, error: `Kỳ kế toán ${dt.slice(0, 7)} ĐÃ KHÓA — không thể ghi bút toán đảo.` };
    if (dt < orig.date) return { ok: false, error: `Ngày đảo (${dt}) không được trước ngày bút toán gốc (${orig.date}).` };
    if (state.periodStart && state.periodEnd && (dt < state.periodStart || dt > state.periodEnd)) {
      return { ok: false, error: `Ngày đảo (${dt}) nằm ngoài kỳ kế toán (${state.periodStart} → ${state.periodEnd}).` };
    }
    const origD = (orig.lines || []).reduce((a, l) => a + toMinor(l.debit || 0), 0);
    const origC = (orig.lines || []).reduce((a, l) => a + toMinor(l.credit || 0), 0);
    if (!orig.lines || orig.lines.length < 2 || origD !== origC || origD <= 0) {
      return { ok: false, error: `Bút toán gốc ${orig.code} không cân Nợ/Có — không đảo tự động, cần kiểm tra thủ công.` };
    }
    const revLines = (orig.lines || []).map((l) => ({
      account: l.account,
      debit: Number(l.credit) || 0,
      credit: Number(l.debit) || 0,
      note: `Đảo bút toán ${orig.code}: ${cleanReason}`
    }));
    const rev = {
      id: uid('je'),
      code: nextJeCode('BT-DAO-'),
      date: dt,
      voucherId: orig.voucherId || '',
      desc: `[ĐẢO ${orig.code}] ${cleanReason}`,
      lines: revLines,
      totalDebit: orig.totalCredit,
      totalCredit: orig.totalDebit,
      status: 'posted',
      voided: false,
      reversesId: orig.id,
      reason: cleanReason,
      actor: String(actor || 'Người dùng').trim(),
      createdAt: new Date().toISOString()
    };
    const _faSnaps = [];
    if (Array.isArray(orig.depPlan) && orig.depPlan.length && Array.isArray(state.fixedAssets)) {
      orig.depPlan.forEach((dp) => {
        const a = state.fixedAssets.find((x) => x && x.id === dp.id);
        if (!a) return;
        _faSnaps.push({ a, accumulated: a.accumulated, accumDep: a.accumDep, lastDepMonth: a.lastDepMonth });
        const nextAcc = Math.max(0, Math.round((Number(a.accumulated !== undefined ? a.accumulated : a.accumDep) || 0) - (Number(dp.charge) || 0)));
        a.accumulated = nextAcc;
        a.accumDep = nextAcc;
        a.lastDepMonth = dp.prevLastDepMonth || '';
      });
    }
    orig.reversedById = rev.id;
    orig.reversalReason = cleanReason;
    const prevLogs = Array.isArray(state.logs) ? state.logs.slice() : [];
    state.journalEntries.unshift(rev);
    addAccLog('Đảo bút toán (Storno)', `${rev.code} đảo ${orig.code} bởi ${rev.actor} • Lý do: ${cleanReason}`);
    if (!saveState()) {
      state.journalEntries = state.journalEntries.filter((j) => j.id !== rev.id);
      delete orig.reversedById; delete orig.reversalReason;
      _faSnaps.forEach((sn) => { sn.a.accumulated = sn.accumulated; sn.a.accumDep = sn.accumDep; sn.a.lastDepMonth = sn.lastDepMonth; });
      state.logs = prevLogs;
      return { ok: false, error: 'Không lưu được vào bộ nhớ (đầy). Đảo bút toán đã hoàn tác.' };
    }
    return { ok: true, reversal: rev, original: orig };
  }

  // Stage only the collections touched by voucher + journal. No async callbacks during staging.
  function postScanVoucher(input, entry) {
    if(!state)loadState();
    const fail=msg=>({ok:false,errors:[msg]});
    if(!ledgerIsCurrent()||state.recoveryNotice)return fail('Sổ đã thay đổi hoặc lỗi. Tải lại đúng công ty.');
    if(!/^smartscan:.+/.test(input.sourceRef)||!entry.idempotencyKey||entry.date!==input.postDate)
      return fail('Thiếu tham chiếu hoặc sai ngày ghi sổ.');
    const prior=state;
    const old=prior.vouchers.filter(x=>!x.voided&&x.sourceRef===input.sourceRef);
    if(old.length>1)return fail('Nhiều chứng từ cùng nguồn. CẦN XÁC NHẬN.');
    const v=old[0];
    const linked=v?prior.journalEntries.filter(j=>j.voucherId===v.id&&!j.voided):[];
    const clash=prior.journalEntries.find(j=>!j.voided&&j.idempotencyKey===entry.idempotencyKey);
    if(clash||linked.length){
      const j=linked[0];
      const signature=lines=>JSON.stringify(lines.map(l=>[l.account,l.debit,l.credit]).sort());
      const keys=['docNo','docDate','postDate','type','amount','vatRate','sellerMst','buyerMst','series','party','paymentMethod','debitAcc','creditAcc','amountExVat','vatAmount'];
      if(linked.length!==1||clash!==j||!isPostedJE(j)||j.reversedById||j.date!==entry.date||
        signature(j.lines)!==signature(entry.lines)||keys.some(k=>String(v[k]??'')!==String(input[k]??'')))
        return fail('Đã có bút toán khác dữ liệu hoặc khác nguồn. Giữ nguyên chứng từ, kiểm tra trước khi điều chỉnh.');
      return {ok:true,duplicate:true,voucher:v,entry:j};
    }
    const check=validateJournalEntry(entry);
    if(!check.ok)return check;
    if(check.totalDebit!==input.amount)return fail('Tổng Nợ khác tổng chứng từ. Kiểm tra lại định khoản.');
    if(input.amountExVat!=null&&input.vatAmount!=null&&input.amountExVat+input.vatAmount!==input.amount)
      return fail('Tiền hàng cộng VAT khác tổng thanh toán.');
    const draft={...prior,logs:prior.logs.slice(),journalEntries:prior.journalEntries.slice(),
      vouchers:prior.vouchers.map(x=>x===v?{...x,history:(x.history||[]).slice()}:x)};
    let vr,jr;
    state=draft;
    stagingScan=true;
    try {
      vr=v?updateVoucher(v.id,input,{action:'Cập nhật từ Smart Scan'}):addVoucher(input);
      if(!vr.ok)return vr;
      jr=postJournalEntry({...entry,voucherId:vr.voucher.id});
      if(!jr.ok)return jr;
    } finally {
      stagingScan=false;
      state=prior;
    }
    const previous={vouchers:prior.vouchers,journalEntries:prior.journalEntries,logs:prior.logs};
    Object.assign(prior,{vouchers:draft.vouchers,journalEntries:draft.journalEntries,logs:draft.logs});
    if(!saveState()){
      Object.assign(prior,previous);
      return fail('Chưa lưu chứng từ và bút toán. Kiểm tra dung lượng và tải lại sổ.');
    }
    return {...jr,voucher:vr.voucher};
  }

  function addVoucher(v) {
    if (!state) loadState();
    v = v || {};
    // Chuẩn hóa alias từ Smart Scan / module khác
    if (!v.debitAcc && v.debitAccount) v = Object.assign({}, v, { debitAcc: v.debitAccount });
    if (!v.creditAcc && v.creditAccount) v = Object.assign({}, v, { creditAcc: v.creditAccount });
    if (!v.postDate && v.postingDate) v = Object.assign({}, v, { postDate: v.postingDate });
    if (v.sourceRef) {
      const existing = state.vouchers.find((x) => x.sourceRef === v.sourceRef && !x.voided);
      if (existing) return { ok: true, voucher: existing, duplicate: true, warnings: ['Chứng từ đã lưu trước đó (chặn trùng).'] };
    }
    const warnings = [];
    const errors = [];
    if (!String(v.docNo || '').trim()) errors.push('Thiếu mã/số chứng từ.');
    if (!isValidIsoDate(v.docDate)) errors.push(`Ngày chứng từ (${v.docDate || 'trống'}) không hợp lệ hoặc không tồn tại trên lịch.`);
    const pDate = String(v.postDate || v.docDate || '');
    if (pDate && !isValidIsoDate(pDate)) errors.push(`Ngày hạch toán chứng từ (${pDate}) không hợp lệ hoặc không tồn tại trên lịch.`);
    if (pDate && isPeriodLocked(pDate)) errors.push(`Kỳ kế toán ${pDate.slice(0, 7)} ĐÃ KHÓA — không thể thêm chứng từ vào kỳ này.`);
    if (isValidIsoDate(v.docDate) && isPeriodLocked(v.docDate) && pDate && !isPeriodLocked(pDate)) {
      warnings.push(`Chứng từ thuộc kỳ ${String(v.docDate).slice(0, 7)} đã khóa nhưng hạch toán ngày ${pDate} — kiểm tra kỳ ghi nhận chi phí/doanh thu và kê khai thuế.`);
    }
    if (!String(v.type || '').trim()) errors.push('Chưa chọn loại chứng từ.');
    const amt = Number(v.amount) || 0;
    if (!Number.isFinite(amt) || amt <= 0) errors.push('Số tiền chứng từ phải là số hữu hạn > 0.');
    else if (!isSafeMoneyAmount(amt)) errors.push('Số tiền chứng từ vượt ngưỡng an toàn (tối đa 90 nghìn tỷ VNĐ).');
    else if (!Number.isInteger(amt)) errors.push('Số tiền chứng từ (VNĐ) phải là số nguyên đồng — không tự làm tròn.');
    const vatR = (v.vatRate === '' || v.vatRate === null || v.vatRate === undefined) ? 0 : Number(v.vatRate);
    if (!Number.isFinite(vatR) || vatR < 0 || vatR > 100) errors.push(`Thuế suất GTGT (${v.vatRate}) không hợp lệ — phải từ 0% đến 100%.`);
    // L03: Theo Công văn 20931/BTC-CST (22/12/2026), giảm thuế GTGT 2% (8%) hết hạn 31/12/2026, không gia hạn 2027.
    const _isAdj2026 = Boolean(
      v.isAdjustmentFor2026 ||
      Number(v.adjustForYear) === 2026 ||
      (v.originalDate && isValidIsoDate(v.originalDate) && String(v.originalDate) <= '2026-12-31') ||
      (v.isAdjustment && /2026/.test(String(v.adjustmentNote || v.desc || '')))
    );
    if (vatR === 8 && isValidIsoDate(v.docDate) && String(v.docDate) >= '2027-01-01') {
      if (_isAdj2026) {
        warnings.push('Hóa đơn ngày từ 01/01/2027 áp dụng 8% theo diện điều chỉnh/thay thế cho giao dịch năm 2026 — lưu hồ sơ gốc kèm theo.');
      } else if (v.confirmExpired8Pct === true) {
        warnings.push('Đã xác nhận ngoại lệ lưu thuế suất 8% cho ngày từ 01/01/2027 (chính sách giảm 2% đã hết hạn 31/12/2026 theo CV 20931/BTC-CST).');
      } else {
        errors.push(`Thuế suất GTGT 8% đã hết hạn sau 31/12/2026 (CV 20931/BTC-CST ngày 22/12/2026). Ngày ${v.docDate} phải áp dụng 10% (trừ hóa đơn điều chỉnh của hàng bán năm 2026 — đánh dấu isAdjustmentFor2026 hoặc confirmExpired8Pct).`);
      }
    }
    if (!String(v.party || '').trim()) warnings.push('Thiếu đối tượng liên quan (khách hàng/NCC).');
    const _normMst = (x) => String(x || '').replace(/[\s.]/g, '').trim();
    const _sellerMst = _normMst(v.sellerMst || v.taxCode || '');
    const _buyerMst = _normMst(v.buyerMst || '');
    const _mstChecksumOk = (m) => { const s = String(m || '').replace(/\D/g, '').slice(0, 10); if (!/^\d{10}$/.test(s)) return false; const w = [31,29,23,19,17,13,7,5,3]; let sum = 0; for (let i = 0; i < 9; i++) sum += Number(s[i]) * w[i]; return (10 - (sum % 11)) % 10 === Number(s[9]); };
    if (_sellerMst && !/^\d{10}(-\d{3})?$/.test(_sellerMst)) errors.push(`MST người bán (${v.sellerMst || v.taxCode}) sai định dạng — phải gồm 10 số, hoặc 10 số-3 số chi nhánh.`);
    else if (_sellerMst && !_mstChecksumOk(_sellerMst)) warnings.push(`MST người bán ${_sellerMst} không khớp số kiểm tra — đối chiếu lại hóa đơn gốc.`);
    if (_buyerMst && !/^\d{10}(-\d{3})?$/.test(_buyerMst)) errors.push(`MST người mua (${v.buyerMst}) sai định dạng — phải gồm 10 số, hoặc 10 số-3 số chi nhánh.`);
    else if (_buyerMst && !_mstChecksumOk(_buyerMst)) warnings.push(`MST người mua ${_buyerMst} không khớp số kiểm tra — đối chiếu lại hóa đơn gốc.`);
    if (_sellerMst && _buyerMst && _sellerMst === _buyerMst) warnings.push('MST người bán trùng MST người mua — kiểm tra lại hướng hóa đơn.');
    const _moneyField = (x, label) => {
      if (x === undefined || x === null || x === '') return undefined;
      const n = Number(x);
      if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n) || !isSafeMoneyAmount(n)) { errors.push(`${label} phải là số nguyên VNĐ >= 0.`); return undefined; }
      return n;
    };
    const _amountExVat = _moneyField(v.amountExVat, 'Tiền chưa VAT');
    const _vatAmount = _moneyField(v.vatAmount, 'Tiền thuế GTGT');
    const _vatReason = String(v.vatMismatchReason || '').trim();
    if (_amountExVat !== undefined && _vatAmount !== undefined && Math.abs((_amountExVat + _vatAmount) - amt) > 1000) {
      const msg = `Tiền chưa VAT + tiền VAT lệch tổng chứng từ ${fmt(Math.abs((_amountExVat + _vatAmount) - amt))} — kiểm tra chiết khấu/phí/OCR.`;
      if (_vatReason) warnings.push(msg + ` (Lý do ngoại lệ: ${_vatReason})`);
      else errors.push(msg + ' (AP-23: nhập vatMismatchReason nếu có chiết khấu/phí hợp lệ.)');
    }
    if (_amountExVat !== undefined && _vatAmount !== undefined && vatR >= 0 && Math.abs(Math.round((_amountExVat * vatR) / 100) - _vatAmount) > 1000) {
      const msg2 = 'Tiền VAT không khớp tiền chưa VAT × thuế suất — kiểm tra thuế suất/giá trị chịu thuế.';
      if (_vatReason) warnings.push(msg2 + ` (Lý do ngoại lệ: ${_vatReason})`);
      else errors.push(msg2 + ' (AP-23: nhập vatMismatchReason nếu có ngoại lệ.)');
    }
    const dAcc = String(v.debitAcc || '').trim();
    const cAcc = String(v.creditAcc || '').trim();
    if (dAcc && cAcc && dAcc === cAcc) errors.push(`TK Nợ và TK Có trùng nhau (${dAcc}) — định khoản không hợp lệ.`);
    [['Nợ', dAcc], ['Có', cAcc]].forEach(([side, code]) => {
      if (!code) return;
      const acc = findAccount(code);
      if (!acc) errors.push(`TK ${side} "${code}" không tồn tại trong hệ thống tài khoản.`);
      else if (acc.active === false) errors.push(`TK ${side} "${code}" đang bị khóa/ngừng sử dụng.`);
      else if (state.accounts.some((a) => a && a.code !== code && String(a.code).startsWith(code))) {
        errors.push(`TK ${side} "${code}" là TK tổng hợp — chọn TK chi tiết.`);
      }
    });
    const _normDocNo = (s) => { const c = String(s || '').trim().toLowerCase().replace(/\s+/g, ''); return /^\d+$/.test(c) ? c.replace(/^0+(?=\d)/, '') : c; };
    const _normSerial = (s) => String(s || '').trim().toLowerCase().replace(/[\s-]/g, '').replace(/^[12](?=[a-z]\d{2}[a-z])/i, '');
    const _normParty = (s) => String(s || '').trim().toLowerCase().replace(/[\s.\-]/g, '');
    const _dupKey = (x) => [String(x.type || ''), _normParty(x.sellerMst || x.taxCode || x.party || ''), _normSerial(x.series || x.docSerial || ''), _normDocNo(x.docNo || x.code || ''), String(x.docDate || '').slice(0, 4)].join('|');
    const dup = state.vouchers.find((x) => !x.voided && _dupKey(x) === _dupKey(Object.assign({}, v, { sellerMst: _sellerMst })));
    if (dup) warnings.push(`Cảnh báo trùng số chứng từ với ${dup.docNo} (${dup.docDate}).`);
    if (errors.length) return { ok: false, errors, warnings };
    const rec = {
      id: uid('vc'),
      docNo: String(v.docNo).trim(),
      docDate: String(v.docDate),
      postDate: String(v.postDate || v.docDate),
      type: String(v.type),
      issuer: String(v.issuer || '').trim(),
      party: String(v.party || '').trim(),
      amount: amt,
      vatRate: vatR,
      ...(typeof v.vatIncluded === 'boolean' ? { vatIncluded: v.vatIncluded } : {}),
      ...(typeof v.amountIncludesVat === 'boolean' ? { amountIncludesVat: v.amountIncludesVat } : {}),
      sourceRef: String(v.sourceRef || ''),
      debitAcc: String(v.debitAcc || '').trim(),
      creditAcc: String(v.creditAcc || '').trim(),
      desc: String(v.desc || '').trim(),
      attachment: String(v.attachment || '').trim(),
      sellerMst: _sellerMst,
      buyerMst: _buyerMst,
      series: String(v.series || v.docSerial || '').trim(),
      paymentMethod: String(v.paymentMethod || '').trim(),
      amountExVat: _amountExVat,
      vatAmount: _vatAmount,
      enteredBy: String(v.enteredBy || 'Kế toán viên'),
      status: v.status || 'Chờ kiểm tra',
      voided: false,
      createdAt: new Date().toISOString(),
      history: [{ at: new Date().toISOString(), action: 'Tạo mới', note: warnings.length ? warnings.join(' | ') : 'Đầy đủ cơ bản' }]
    };
    state.vouchers.unshift(rec);
    addAccLog('Thêm chứng từ', `${rec.docNo} (${rec.type}) • ${fmt(rec.amount)}`);
    if (!saveState()) {
      state.vouchers = state.vouchers.filter((x) => x.id !== rec.id);
      return { ok: false, errors: ['Không lưu được vào bộ nhớ (đầy). Chứng từ chưa được lưu.'], warnings };
    }
    return { ok: true, voucher: rec, warnings };
  }

  function updateVoucher(id, patch, opts) {
    if (!state) loadState();
    const o = opts && typeof opts === 'object' ? opts : {};
    const v = (state.vouchers || []).find((x) => x && x.id === id);
    if (!v) return { ok: false, errors: ['Không tìm thấy chứng từ cần cập nhật.'] };
    if (v.voided) return { ok: false, errors: ['Chứng từ đã hủy — không thể chỉnh sửa.'] };
    const p = patch && typeof patch === 'object' ? patch : {};
    const _linkedPosted = (state.journalEntries || []).find((j) => isPostedJE(j) && !j.reversedById && j.voucherId === v.id);
    if (_linkedPosted && ['sellerMst','buyerMst','series','paymentMethod','amountExVat','vatAmount','docNo','amount', 'docDate', 'postDate', 'debitAcc', 'creditAcc', 'vatRate', 'type'].some((k) => p[k] !== undefined && String(p[k])!==String(v[k]??''))) {
      return { ok: false, errors: [`Chứng từ đã ghi sổ (${_linkedPosted.code || _linkedPosted.id}) — hãy đảo bút toán trước khi sửa số tiền, ngày, thuế suất hoặc tài khoản.`] };
    }
    const _curEffDate = String(v.postDate || v.docDate || '').trim();
    if (_curEffDate && isPeriodLocked(_curEffDate)) {
      return { ok: false, errors: [`Kỳ kế toán ${_curEffDate.slice(0, 7)} ĐÃ KHÓA — không thể sửa chứng từ.`] };
    }
    const errors = [];
    const warnings = [];
    const _normMst = (x) => String(x || '').replace(/[\s.]/g, '').trim();
    const _mstChecksumOk = (m) => { const s = String(m || '').replace(/\D/g, '').slice(0, 10); if (!/^\d{10}$/.test(s)) return false; const w = [31,29,23,19,17,13,7,5,3]; let sum = 0; for (let i = 0; i < 9; i++) sum += Number(s[i]) * w[i]; return (10 - (sum % 11)) % 10 === Number(s[9]); };
    const next = Object.assign({}, v);
    if (p.sellerMst !== undefined) {
      const m = _normMst(p.sellerMst);
      if (m && !/^\d{10}(-\d{3})?$/.test(m)) errors.push(`MST người bán (${p.sellerMst}) sai định dạng — phải gồm 10 số, hoặc 10 số-3 số chi nhánh.`);
      else if (m && !_mstChecksumOk(m)) warnings.push(`MST người bán ${m} không khớp số kiểm tra.`);
      next.sellerMst = m;
    }
    if (p.buyerMst !== undefined) {
      const m = _normMst(p.buyerMst);
      if (m && !/^\d{10}(-\d{3})?$/.test(m)) errors.push(`MST người mua (${p.buyerMst}) sai định dạng — phải gồm 10 số, hoặc 10 số-3 số chi nhánh.`);
      else if (m && !_mstChecksumOk(m)) warnings.push(`MST người mua ${m} không khớp số kiểm tra.`);
      next.buyerMst = m;
    }
    const _chkMoney = (val, label) => {
      if (val === undefined || val === null || val === '') return undefined;
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n) || !isSafeMoneyAmount(n)) { errors.push(`${label} phải là số nguyên VNĐ >= 0.`); return undefined; }
      return n;
    };
    if (p.amountExVat !== undefined) next.amountExVat = _chkMoney(p.amountExVat, 'Tiền chưa VAT');
    if (p.vatAmount !== undefined) next.vatAmount = _chkMoney(p.vatAmount, 'Tiền thuế GTGT');
    // BUG-VAT-STALE (v10.34): khi sửa amount hoặc vatRate mà không truyền vatAmount/amountExVat mới,
    // phải xóa giá trị cũ đã cache để computeTaxSummary() tính lại đúng theo số tiền/thuế suất mới.
    if (!o.metaOnly && (p.amount !== undefined || p.vatRate !== undefined)) {
      if (p.vatAmount === undefined) delete next.vatAmount;
      if (p.amountExVat === undefined) delete next.amountExVat;
    }
    ['party', 'desc', 'series', 'paymentMethod'].forEach((k) => {
      if (p[k] !== undefined) next[k] = String(p[k] || '').trim();
    });
    if (!o.metaOnly) {
      if (p.amount !== undefined) {
        const a = Number(p.amount);
        if (!Number.isFinite(a) || a <= 0 || !Number.isInteger(a) || !isSafeMoneyAmount(a)) errors.push('Số tiền chứng từ phải là số nguyên VNĐ > 0.');
        else next.amount = a;
      }
      if (p.docDate !== undefined) {
        if (!isValidIsoDate(p.docDate)) errors.push(`Ngày chứng từ (${p.docDate}) không hợp lệ.`);
        else next.docDate = p.docDate;
      }
      if (p.postDate !== undefined && isValidIsoDate(p.postDate)) next.postDate = p.postDate;
      if (p.docNo !== undefined) {
        const dn = String(p.docNo || '').trim();
        if (!dn) errors.push('Thiếu mã/số chứng từ.');
        else next.docNo = dn;
      }
      if (p.type !== undefined) next.type = String(p.type || next.type);
      if (p.vatRate !== undefined) {
        const r = Number(p.vatRate);
        if (!Number.isFinite(r) || r < 0 || r > 100) errors.push('Thuế suất GTGT không hợp lệ (0–100%).');
        else next.vatRate = r;
      }
      if (p.debitAcc !== undefined) next.debitAcc = String(p.debitAcc || '').trim();
      if (p.creditAcc !== undefined) next.creditAcc = String(p.creditAcc || '').trim();
      const _nextEffDate = String(next.postDate || next.docDate || '').trim();
      if (_nextEffDate && isPeriodLocked(_nextEffDate)) {
        errors.push(`Kỳ kế toán ${_nextEffDate.slice(0, 7)} ĐÃ KHÓA — không thể chuyển chứng từ vào kỳ này.`);
      }
      if (next.debitAcc && next.creditAcc && next.debitAcc === next.creditAcc) {
        errors.push(`TK Nợ và TK Có trùng nhau (${next.debitAcc}) — định khoản không hợp lệ.`);
      }
      [['Nợ', next.debitAcc], ['Có', next.creditAcc]].forEach(([side, code]) => {
        if (!code) return;
        const acc = findAccount(code);
        if (!acc) errors.push(`TK ${side} "${code}" không tồn tại trong hệ thống tài khoản.`);
        else if (acc.active === false) errors.push(`TK ${side} "${code}" đang bị khóa/ngừng sử dụng.`);
        else if (state.accounts.some((a) => a && a.code !== code && String(a.code).startsWith(code))) {
          errors.push(`TK ${side} "${code}" là TK tổng hợp — chọn TK chi tiết.`);
        }
      });
    }
    if (!o.metaOnly && next.vatAmount !== undefined && next.amount !== undefined && next.vatAmount > next.amount) {
      errors.push('Tiền thuế GTGT không được lớn hơn tổng số tiền chứng từ.');
    }
    if (!o.metaOnly && next.amountExVat !== undefined && next.vatAmount !== undefined && next.amount !== undefined) {
      if (Math.abs((next.amountExVat + next.vatAmount) - next.amount) > 10) {
        errors.push(`Tiền chưa VAT (${fmt(next.amountExVat)}) + thuế GTGT (${fmt(next.vatAmount)}) không khớp tổng tiền (${fmt(next.amount)}).`);
      }
    }
    if (errors.length) return { ok: false, errors, warnings };
    const _normDocNoU = (s) => { const c = String(s || '').trim().toLowerCase().replace(/\s+/g, ''); return /^\d+$/.test(c) ? c.replace(/^0+(?=\d)/, '') : c; };
    const _normSerU = (s) => String(s || '').trim().toLowerCase().replace(/[\s-]/g, '').replace(/^[12](?=[a-z]\d{2}[a-z])/i, '');
    const _normPtyU = (s) => String(s || '').trim().toLowerCase().replace(/[\s.\-]/g, '');
    const _dkU = (x) => [String(x.type || ''), _normPtyU(x.sellerMst || x.taxCode || x.party || ''), _normSerU(x.series || x.docSerial || ''), _normDocNoU(x.docNo || x.code || ''), String(x.docDate || '').slice(0, 4)].join('|');
    const _dupOther = (state.vouchers || []).find((x) => x && !x.voided && x.id !== v.id && _dkU(x) === _dkU(next));
    if (_dupOther) warnings.push(`Cảnh báo trùng số chứng từ với ${_dupOther.docNo || _dupOther.code} (${_dupOther.docDate}).`);
    const snap = Object.assign({}, v);
    Object.assign(v, next, { id: snap.id, createdAt: snap.createdAt, updatedAt: new Date().toISOString() });
    if (!o.metaOnly && (p.amount !== undefined || p.vatRate !== undefined)) {
      if (p.vatAmount === undefined) delete v.vatAmount;
      if (p.amountExVat === undefined) delete v.amountExVat;
    }
    if (!Array.isArray(v.history)) v.history = [];
    v.history.push({ at: new Date().toISOString(), action: o.action || 'Cập nhật chứng từ', note: o.note || (warnings.length ? warnings.join(' | ') : 'Đã kiểm tra hợp lệ') });
    if (!saveState()) {
      Object.assign(v, snap);
      return { ok: false, errors: ['Không lưu được thay đổi chứng từ vào bộ nhớ.'], warnings };
    }
    return { ok: true, voucher: v, warnings };
  }

  function reconcileBank(statementRows) {
    if (!state) loadState();
    const ledger = state.journalEntries
      .filter((j) => isPostedJE(j))
      .flatMap((j) => (j.lines || [])
        .filter((l) => String(l.account).startsWith('112'))
        .map((l) => ({
          id: j.id, code: j.code, date: j.date, desc: j.desc,
          amount: (Number(l.debit) || 0) - (Number(l.credit) || 0)
        })));
    const usedL = new Set();
    const exact = [], partial = [], ambiguous = [], bankOnly = [], dupBank = [], invalidRows = [];
    const seenBank = new Set();
    const normRef = (x) => String(x || '').trim().toLowerCase();
    (statementRows || []).forEach((st) => {
      if (!st || !isValidIsoDate(st.date) || !Number.isFinite(Number(st.amount)) || Number(st.amount) === 0) { invalidRows.push(st); return; }
      const sig = `${st.date}|${Math.round(st.amount)}|${String(st.desc || '').toLowerCase()}`;
      if (seenBank.has(sig)) dupBank.push(st);
      else seenBank.add(sig);

      const stRef = normRef(st.ref);
      const exactCands = [];
      for (let i = 0; i < ledger.length; i++) {
        if (usedL.has(i)) continue;
        if (ledger[i].date === st.date && Math.round(ledger[i].amount) === Math.round(st.amount)) {
          exactCands.push(i);
        }
      }
      let hit = -1, kind = '', isAmbiguous = false, candIndices = [];
      if (exactCands.length === 1) {
        hit = exactCands[0]; kind = 'exact';
      } else if (exactCands.length > 1) {
        const refHits = stRef ? exactCands.filter((i) => normRef(ledger[i].code) === stRef || normRef(ledger[i].desc).includes(stRef)) : [];
        if (refHits.length === 1) { hit = refHits[0]; kind = 'exact'; }
        else { isAmbiguous = true; candIndices = exactCands; }
      } else {
        const partialCands = [];
        for (let i = 0; i < ledger.length; i++) {
          if (usedL.has(i)) continue;
          const dayDiff = Math.abs((new Date(ledger[i].date + 'T00:00:00') - new Date(st.date + 'T00:00:00')) / 86400000);
          if (Math.round(ledger[i].amount) === Math.round(st.amount) && dayDiff <= 3) {
            partialCands.push(i);
          }
        }
        if (partialCands.length === 1) {
          hit = partialCands[0]; kind = 'partial';
        } else if (partialCands.length > 1) {
          const refHits = stRef ? partialCands.filter((i) => normRef(ledger[i].code) === stRef || normRef(ledger[i].desc).includes(stRef)) : [];
          if (refHits.length === 1) { hit = refHits[0]; kind = 'partial'; }
          else { isAmbiguous = true; candIndices = partialCands; }
        }
      }
      if (hit >= 0) {
        usedL.add(hit);
        if (kind === 'exact') exact.push({ bank: st, ledger: ledger[hit] });
        else partial.push({ bank: st, ledger: ledger[hit] });
      } else if (isAmbiguous) {
        ambiguous.push({ bank: st, candidates: candIndices.map((i) => ledger[i]) });
        bankOnly.push(st);
      } else {
        bankOnly.push(st);
      }
    });
    const ledgerOnly = ledger.filter((_, i) => !usedL.has(i));
    const reconResult = { exact, partial, ambiguous, bankOnly, ledgerOnly, dupBank, invalidRows };
    try {
      if (state) {
        state.lastBankRecon = {
          at: new Date().toISOString(),
          exact: exact.length, partial: partial.length,
          bankOnly: bankOnly.length, ledgerOnly: ledgerOnly.length,
          dupBank: dupBank.length, invalidRows: invalidRows.length
        };
      }
    } catch (_) {}
    return reconResult;
  }

  function parseMoneyVN(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    let t = String(raw == null ? '' : raw).trim().replace(/\s+/g, '').replace(/đ|vnd/gi, '');
    if (!t) return NaN;
    let neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    if (t.startsWith('-')) { neg = true; t = t.slice(1); }
    if (t.startsWith('+')) t = t.slice(1);
    if (!/^[\d.,]+$/.test(t)) return NaN;
    if (/^[.,]|[.,]$|[.,]{2}/.test(t)) return NaN;
    if ((t.match(/\./g) || []).length > 1 && !/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return NaN;
    if ((t.match(/,/g) || []).length > 1 && !/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return NaN;
    if (t.includes(',') && t.includes('.')) {
      if (t.lastIndexOf('.') > t.lastIndexOf(',')) {
        t = t.replace(/,/g, ''); // Định dạng quốc tế: 1,234,567.89
      } else {
        t = t.replace(/\./g, '').replace(',', '.'); // Định dạng Việt Nam: 1.234.567,89
      }
    } else if (t.includes(',')) {
      if ((t.match(/,/g) || []).length > 1 || /^[1-9]\d{0,2}(,\d{3})+$/.test(t)) t = t.replace(/,/g, '');
      else t = t.replace(',', '.');
    } else if ((t.match(/\./g) || []).length > 1 || /^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) {
      t = t.replace(/\./g, '');
    }
    const n = Number(t);
    return Number.isFinite(n) ? (neg ? -n : n) : NaN;
  }

  function computeAging(kind, refDate) {
    if (!state) loadState();
    const refStr = (refDate === undefined || refDate === null || refDate === '') ? todayISO() : String(refDate).trim();
    if (!isValidIsoDate(refStr)) {
      return { kind, refDate: refStr, refDateValid: false, buckets: { notDue: 0, d1: 0, d2: 0, d3: 0, over: 0, total: 0, invalid: 0, overpaid: 0 }, rows: [], error: `Ngày mốc tuổi nợ "${refStr}" không hợp lệ (ví dụ: không tồn tại trên lịch).` };
    }
    const today = new Date(refStr + 'T00:00:00');
    const bRaw = Array.isArray(state.agingBuckets) ? state.agingBuckets.map(Number).filter((x) => Number.isFinite(x) && x > 0) : [];
    const b = bRaw.length === 3 && new Set(bRaw).size === 3 ? bRaw.slice().sort((x, y) => x - y) : [30, 60, 90];
    const buckets = { notDue: 0, d1: 0, d2: 0, d3: 0, over: 0, total: 0, invalid: 0, overpaid: 0 };
    const rows = state.arApItems.filter((x) => x && x.kind === kind).map((x) => {
      const dueStr = String(x.dueDate || x.docDate || '');
      const amt = Number(x.amount);
      const paid = (x.paid === '' || x.paid == null) ? 0 : Number(x.paid);
      if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(paid) || paid < 0) {
        buckets.invalid += Math.max(0, Number.isFinite(amt) ? amt : 0);
        return Object.assign({}, x, { remain: 0, overpaid: 0, daysOver: null, invalid: true, bucketLabel: 'Dữ liệu công nợ không hợp lệ (số tiền/đã trả)' });
      }
      if (!isValidIsoDate(dueStr)) {
        const remain0 = Math.max(0, amt - paid);
        buckets.invalid += remain0;
        return Object.assign({}, x, { remain: remain0, overpaid: Math.max(0, paid - amt), daysOver: null, invalid: true, bucketLabel: 'Ngày đến hạn không hợp lệ' });
      }
      const due = new Date(dueStr + 'T00:00:00');
      const daysOver = Math.floor((today - due) / 86400000);
      const remain = Math.max(0, amt - paid);
      const overpaid = Math.max(0, paid - amt);
      if (overpaid > 0) buckets.overpaid += overpaid;
      let label = 'Chưa đến hạn';
      if (remain > 0) {
        buckets.total += remain;
        if (daysOver <= 0) buckets.notDue += remain;
        else if (daysOver <= b[0]) { buckets.d1 += remain; label = `Quá hạn 1–${b[0]} ngày`; }
        else if (daysOver <= b[1]) { buckets.d2 += remain; label = `Quá hạn ${b[0] + 1}–${b[1]} ngày`; }
        else if (daysOver <= b[2]) { buckets.d3 += remain; label = `Quá hạn ${b[1] + 1}–${b[2]} ngày`; }
        else { buckets.over += remain; label = `Quá hạn > ${b[2]} ngày`; }
      } else {
        label = overpaid > 0 ? 'Thanh toán thừa ' + fmt(overpaid) : 'Đã tất toán';
      }
      return Object.assign({}, x, { remain, overpaid, daysOver, invalid: false, bucketLabel: label });
    });
    return { rows, buckets, limits: b };
  }

  function computeInventorySummary(methodOverride) {
    if (!state) loadState();
    const activeMethod = methodOverride || state.invMethod;
    return state.inventoryItems.map((it) =>
      valueInventory(it, state.inventoryTxns.filter((t) => t.itemId === it.id), activeMethod));
  }

  // The ledger and stock report must consume the same ordered stock layers.
  function valueInventory(it, txns, activeMethod, onMovement) {
      txns.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || ((a.dir === 'IN' ? 0 : 1) - (b.dir === 'IN' ? 0 : 1)));
      let qty = Number(it.openQty) || 0;
      let val = Number(it.openVal) || 0;
      const invalidOpening = qty < 0 || val < 0 || (qty === 0 && val !== 0);
      let invalidTxns = 0;
      let firstLayer = 0;
      const fifoLayers = qty > 0 ? [{ qty, unit: qty > 0 ? val / qty : 0 }] : [];
      txns.forEach((t) => {
        const before = Math.round(val);
        const tq = Number(t.qty) || 0;
        const tu = Number(activeMethod === 'SPECIFIC' && t.dir === 'OUT' && t.lotUnitCost
          ? t.lotUnitCost : t.unitCost) || 0;
        if (!(tq > 0) || tu < 0 || !isValidIsoDate(t.date) || (t.dir !== 'IN' && t.dir !== 'OUT')) { invalidTxns++; return; }
        if (t.dir === 'IN') {
          qty += tq;
          val += tq * tu;
          fifoLayers.push({ qty: tq, unit: tu });
        } else if (t.dir === 'OUT') {
          if (activeMethod === 'FIFO') {
            let need = tq, costOut = 0;
            while (need > 0 && firstLayer < fifoLayers.length) {
              const layer = fifoLayers[firstLayer];
              const take = Math.min(layer.qty, need);
              layer.qty -= take;
              if (!layer.qty) firstLayer++;
              need -= take;
              costOut += take * layer.unit;
            }
            if (need > 0) costOut += need * (qty > 0 ? val / qty : 0);
            qty -= tq;
            val -= costOut;
          } else if (activeMethod === 'SPECIFIC') {
            if (!(tu > 0)) { invalidTxns++; return; }
            qty -= tq;
            val -= tq * tu;
          } else {
            const avg = qty > 0 ? val / qty : 0;
            qty -= tq;
            val -= tq * avg;
          }
        }
        if (Math.abs(qty) < 1e-10) qty = 0;
        if (Math.abs(val) < 1e-8) val = 0;
        if (onMovement) onMovement(t, qty, val, Math.round(val) - before);
      });
      return {
        id: it.id, code: it.code, name: it.name, warehouse: it.warehouse || 'Kho chính',
        qty: Number(qty.toFixed(2)), value: Math.round(val),
        unitAvg: qty > 0 ? Math.round(val / qty) : 0,
        negative: qty < 0,
        negativeValue: val < -0.5,
        invalidOpening,
        invalidTxns
      };
  }

