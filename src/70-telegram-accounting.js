function fmtVndTg(n) {
  const value=Number(n);
  return Number.isFinite(value)?value.toLocaleString('vi-VN',{maximumFractionDigits:2})+'đ':'Chưa xác định';
}
function isIsoDateTg(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
}
// Đồng bộ với AuditInput.vatCashLimit, giá gồm VAT theo ngày hóa đơn.
function vatCashLimitTg(day){
  if(!isIsoDateTg(day))return null;
  return day<'2025-07-01'?20000000:5000000;
}
async function loadAccountingSnapshot(env, account) {
  const row = await env.DB.prepare(
    "SELECT data, updated_at FROM records WHERE account_id = ? AND store = 'app_state' AND id = 'accounting_state_v1' AND deleted = 0 LIMIT 1"
  ).bind(account.id).first();
  if (!row || !row.data) return null;
  let parsed = null;
  try { parsed = typeof row.data === 'string' ? JSON.parse(row.data) : row.data; } catch (_) { return null; }
  if (!parsed || typeof parsed !== 'object' || !parsed.states || typeof parsed.states !== 'object') return null;
  const activeWsId = String(parsed.activeWorkspaceId || 'default');
  const dedicated=await env.DB.prepare("SELECT data,updated_at,deleted FROM records WHERE account_id=? AND store='app_state' AND id=?")
    .bind(account.id,'accounting_state_ws_'+activeWsId).first();
  if(dedicated?.deleted)return null;
  let st;
  try{st=dedicated?JSON.parse(dedicated.data).state:parsed.states[activeWsId];}
  catch{return null;}
  if (!st || typeof st !== 'object') return null;
  const wsMeta = Array.isArray(parsed.workspaces) ? parsed.workspaces.find((w) => w && w.id === activeWsId) : null;
  const wsName = (wsMeta && wsMeta.name) ? String(wsMeta.name) : (activeWsId === 'default' ? 'Hồ sơ mặc định' : activeWsId);
  const pStart = isIsoDateTg(st.periodStart) ? st.periodStart : '';
  const pEnd = isIsoDateTg(st.periodEnd) ? st.periodEnd : '';
  const periodLabel = String(st.periodLabel || (pStart ? pStart.slice(0, 7) : 'Hiện tại'));
  const regime = String(st.regime || 'TT99_2025');
  const vouchers = Array.isArray(st.vouchers) ? st.vouchers.filter((v) => v && !v.voided) : [];
  const entries = Array.isArray(st.journalEntries) ? st.journalEntries.filter((e) => e && !e.voided && (!e.status || e.status === 'posted')) : [];

  const inPeriod = d => isIsoDateTg(d) && (!pStart || d>=pStart) && (!pEnd || d<=pEnd);
  function vatPaymentKind(method) {
    if (typeof method !== 'string' && !Number.isSafeInteger(method)) return 'pending';
    const s = String(method).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').trim().replace(/\s+/g,' ');
    if (/^(?:thanh toan )?khong dung tien mat[.]?$/.test(s)) return 'noncash';
    if (/\b(chua|khong|not|unpaid|pending|failed|cho|huy|loi|that bai|du kien|tu choi|se|tra sau|tra cham)\b/.test(s)) return 'pending';
    const bank = /\b(?:tk\s*)?112\d*\b|\bchuyen\s*khoan\b|\bngan\s*hang\b|\bbank\b|\bck\b/.test(s);
    const cash = /\b(?:tk\s*)?111\d*\b|\btm\b|\btien\s*mat\b|\bcash\b/.test(s);
    return bank === cash ? 'pending' : bank ? 'bank' : 'cash';
  }

  // Canonical stored values only. Localized numbers are parsed at import.
  function vatCategory(v) {
    const code=String(v.vatCode||'').trim().toUpperCase();
    const rate=typeof v.vatRate==='string'?v.vatRate.trim().toUpperCase():'';
    return ['KCT','KKKNT'].includes(code)?code:['KCT','KKKNT'].includes(rate)?rate:'';
  }
  function vatDataError(v) {
    const present=x=>x!=null && x!=='';
    const numeric=x=>typeof x==='number'||(typeof x==='string' && /^\d+(?:\.\d+)?$/.test(x.trim()));
    const money=x=>numeric(x)&&Number.isSafeInteger(Number(x))&&Number(x)>=0&&Number(x)<=9e13;
    if (!money(v.amount)||Number(v.amount)===0) return 'Số tiền phải là số nguyên đồng dương trong giới hạn lưu trữ.';
    if ([v.vatAmount,v.amountExVat].some(x=>present(x)&&!money(x))) return 'Tiền hàng và VAT phải là số nguyên đồng không âm.';
    const category=vatCategory(v);
    const coded=category&&typeof v.vatRate==='string'&&v.vatRate.trim().toUpperCase()===category;
    if (present(v.vatRate)&&!coded&&(!numeric(v.vatRate)||Number(v.vatRate)<0||Number(v.vatRate)>100)) return 'Thuế suất không hợp lệ.';
    const rate=coded?0:Number(v.vatRate||0);
    if(category&&rate!==0||rate===0&&Number(v.vatAmount)>0)return 'Mã miễn kê khai, 0% hoặc thiếu thuế suất không khớp tiền thuế.';
    const flags=[v.vatIncluded,v.amountIncludesVat].filter(x=>x!=null);
    if (flags.some(x=>typeof x!=='boolean')||new Set(flags).size>1) return 'Cần xác nhận giá đã gồm hay chưa gồm VAT.';
    const amt=Number(v.amount), net=Number(v.amountExVat), tax=Number(v.vatAmount);
    if (present(v.vatAmount)&&tax>amt) return 'Thuế GTGT vượt số tiền chứng từ.';
    if (present(v.amountExVat)) {
      const excluded=flags[0]===false;
      const expected=excluded?net:net+(present(v.vatAmount)?tax:Math.round(net*rate/100));
      const reason=typeof v.vatMismatchReason==='string' && v.vatMismatchReason.trim();
      if (!reason && (excluded||present(v.vatAmount)||present(v.vatRate)) && expected!==amt)
        return 'Tiền chưa VAT và thuế không khớp số tiền chứng từ.';
      if (!reason && net>amt) return 'Tiền hàng vượt tổng chứng từ.';
    }
    return '';
  }

  function periodVat(rows) {
    let transition8Count=0;
    const seenInv = new Set();
    const isCashMethodTg = m => vatPaymentKind(m)==='cash';
    const isBankMethodTg = m => ['bank','noncash'].includes(vatPaymentKind(m));
    const normSellerDayTg = (v) => {
      const p = String(v.sellerMst || v.taxCode || v.party || v.partner || '').normalize('NFC').trim().toLowerCase().replace(/[\s.\-]/g, '');
      return (p && isIsoDateTg(v.docDate)) ? `${p}|${v.docDate}` : '';
    };
    let vatIn = 0, vatOut = 0, dupCount = 0, dupVat = 0, cashRiskCount = 0, vatAtRisk = 0, invalidVoucherCount = 0, pendingPayCount = 0, pendingPayVat = 0;
    const pendingPayItems = [];
    const cashRiskItems = [];
    const dupItems = [];
    const validInputsForAgg = [];
    rows.forEach((v) => {
      const _rRaw = String(v.vatRate ?? '').trim().toUpperCase();
      const r = (_rRaw === '' || _rRaw === 'KCT' || _rRaw === 'KKKNT') ? 0 : Number(v.vatRate);
      const amt = Number(v.amount);
      if (vatDataError(v)||!isIsoDateTg(v.docDate)) {
        invalidVoucherCount += 1;
        return;
      }
      if (r===8 && v.docDate>='2026-12-25' && v.docDate<='2026-12-31' && ['Hóa đơn đầu vào','Hóa đơn đầu ra','Hàng bán bị trả lại','Giảm giá hàng bán','Hàng mua trả lại','Hàng mua bị trả lại','Giảm giá hàng mua'].includes(v.type)) transition8Count++;
      const saleAdj=['Hàng bán bị trả lại','Giảm giá hàng bán'].includes(v.type);
      const buyAdj=['Hàng mua trả lại','Hàng mua bị trả lại','Giảm giá hàng mua'].includes(v.type);
      if (!saleAdj&&!buyAdj&&v.type !== 'Hóa đơn đầu vào' && v.type !== 'Hóa đơn đầu ra') return;
      if ([v.vatAmount,v.amountExVat].some(x=>x!=null&&x!==''&&(!Number.isFinite(Number(x))||Number(x)<0))) {invalidVoucherCount++;return;}
      const hasExVat = v.amountExVat !== undefined && v.amountExVat !== null && v.amountExVat !== '' && Number.isFinite(Number(v.amountExVat)) && Number(v.amountExVat) >= 0;
      const hasVatAmt = v.vatAmount !== undefined && v.vatAmount !== null && v.vatAmount !== '' && Number.isFinite(Number(v.vatAmount)) && Number(v.vatAmount) >= 0;
      const vatAmt = hasVatAmt
        ? Math.round(Number(v.vatAmount))
        : hasExVat
          ? Math.round((Number(v.amountExVat) * r) / 100)
          : (v.vatIncluded === false || v.amountIncludesVat === false)
            ? Math.round((amt * r) / 100)
            : Math.round((amt * r) / (100 + r));
      if(vatAmt>amt){invalidVoucherCount++;return;}
      const codeRaw = String(v.docNo || v.code || '').trim().toLowerCase().replace(/\s+/g, '');
      const code = /^\d+$/.test(codeRaw) ? codeRaw.replace(/^0+(?=\d)/, '') : codeRaw;
      const serial = String(v.series || v.docSerial || '').trim().toLowerCase().replace(/[\s-]/g, '').replace(/^[12](?=[a-z]\d{2}[a-z])/i, '');
      const party = String(v.sellerMst || v.taxCode || v.party || v.partner || '').normalize('NFC').trim().toLowerCase().replace(/[\s.\-]/g, '');
      const invKey = code ? (JSON.stringify([v.type,party,serial,code,v.docDate.slice(0,4)])) : '';
      if (invKey && seenInv.has(invKey)) {
        dupCount += 1;
        dupVat += vatAmt;
        if (dupItems.length < 5) dupItems.push(`${v.code || v.docNo || v.id} (${fmtVndTg(amt)})`);
        return;
      }
      if (invKey && (v.type!=='Hóa đơn đầu vào'||[0,5,8,10].includes(r))) seenInv.add(invKey);
      if(saleAdj){vatOut-=vatAmt;return;}
      if(buyAdj){vatIn-=vatAmt;return;}
      if (v.type === 'Hóa đơn đầu vào') {
        if(![0,5,8,10].includes(r)){invalidVoucherCount++;return;}
        const pay=v.paymentMethod||v.payMethod||v.paymentType||'';
        validInputsForAgg.push({v,amt:(v.vatIncluded===false||v.amountIncludesVat===false)?amt+vatAmt:amt,r,vatAmt,pay});
      } else {
        vatOut += vatAmt;
      }
    });
    // Gộp hóa đơn đầu vào cùng người bán + cùng ngày theo đúng quy tắc web (NĐ 181/2025)
    const dayCashTotals = new Map();
    for(const {v,amt,pay} of validInputsForAgg){
      const key=normSellerDayTg(v);
      if(key&&!isBankMethodTg(pay)&&isCashMethodTg(pay))dayCashTotals.set(key,(dayCashTotals.get(key)||0)+amt);
    }
    for(const {v,amt,pay,vatAmt} of validInputsForAgg){
      const cash=isCashMethodTg(pay),dayTotal=dayCashTotals.get(normSellerDayTg(v))||0;
      const limit=vatCashLimitTg(v.docDate);
      const grouped=cash&&dayTotal>=limit;
      if(!vatAmt||isBankMethodTg(pay)||(!grouped&&amt<limit)){vatIn+=vatAmt;continue;}
      const id=v.code||v.docNo||v.id;
      if(cash){
        cashRiskCount++;vatAtRisk+=vatAmt;
        if(cashRiskItems.length<5)cashRiskItems.push(`${id} (${fmtVndTg(amt)}, VAT ${fmtVndTg(vatAmt)}${amt<limit?', gộp ngày '+fmtVndTg(dayTotal):''})`);
      }else{
        pendingPayCount++;pendingPayVat+=vatAmt;
        if(pendingPayItems.length<5)pendingPayItems.push(`${id} (${fmtVndTg(amt)} - chờ xác nhận TT)`);
      }
    }
  
    return {vatIn,vatOut,dupCount,dupVat,dupItems,cashRiskCount,vatAtRisk,cashRiskItems,pendingPayCount,pendingPayVat,pendingPayItems,invalidVoucherCount,transition8Count};
  }
  const {vatIn,vatOut,dupCount,dupVat,dupItems,cashRiskCount,vatAtRisk,cashRiskItems,pendingPayCount,pendingPayVat,pendingPayItems,invalidVoucherCount,transition8Count}=periodVat(vouchers.filter(v=>!isIsoDateTg(v.docDate)||inPeriod(v.docDate)));

  let revenue = 0, expenses = 0, unbalancedCount = 0;
  let totalDebit = 0, totalCredit = 0, invalidEntryCount=0, entryCount=0;
  const accounts=Array.isArray(st.accounts)?new Set(st.accounts.map(a=>String(a?.code))):null;
  function validLine(l){
    if([l?.debit,l?.credit].some(v=>v!=null&&v!==''&&
      (!['number','string'].includes(typeof v)||!/^\d+(?:\.\d{1,2})?$/.test(String(v).trim())||!Number.isSafeInteger(Math.round(Number(v)*100)))))return false;
    const d=Number(l?.debit??0),c=Number(l?.credit??0);
    const code=String(l?.account||'').trim();
    return !!code && (!accounts||accounts.has(code)) && [d,c].every(x=>Number.isFinite(x)&&x>=0&&x<=9e13) && (d>0)!==(c>0);
  }
  function countJournal(e){
    if(!isIsoDateTg(e.date)){invalidEntryCount++;return;}
    if (!inPeriod(e.date)) return;
    const lines = Array.isArray(e.lines) ? e.lines : [];
    if(lines.length<2||!lines.every(validLine)||!lines.some(l=>Number(l.debit)>0||Number(l.credit)>0)){
      invalidEntryCount++;return;
    }
    const has=prefix=>lines.some(l=>String(l.account).trim().startsWith(prefix));
    const closing=has('911')||(e.isClosing===true&&!(has('154')&&has('632')));
    let dSum=0,cSum=0,income=0,cost=0;
    for(const ln of lines){
      const acc=String(ln.account).trim();
      const d=Math.round(Number(ln.debit||0)*100),c=Math.round(Number(ln.credit||0)*100);
      dSum+=d;cSum+=c;
      if(closing)continue;
      if(/^[57]/.test(acc))income+=c-d;
      if(/^[68]/.test(acc)&&!/^(621|622|623|627)/.test(acc))cost+=d-c;
    }
    if(![totalDebit+dSum,totalCredit+cSum].every(Number.isSafeInteger)){invalidEntryCount++;return;}
    entryCount++;
    totalDebit+=dSum;totalCredit+=cSum;
    if(dSum!==cSum)unbalancedCount++;
    revenue+=income;expenses+=cost;
  }
  if(st.journalPack){
    try{
      for await(const page of journalPages(env,account,activeWsId,st))
        for(const e of page)if(e&&!e.voided&&(!e.status||e.status==='posted'))countJournal(e);
    }catch{return null;}
  }else entries.forEach(countJournal);

  // Cùng quy tắc kết chuyển với web (computeVatCarryForward).
  let openingVatCredit = Math.max(0, Math.round(Number(st.openingVatCredit) || 0));
  if (pStart) {
    const quarterly=pEnd && Date.parse(pEnd)-Date.parse(pStart)>45*86400000;
    const periods=new Map();
    for(const v of vouchers){
      if(!isIsoDateTg(v.docDate)||v.docDate>=pStart)continue;
      const key=v.docDate.slice(0,5)+(quarterly?Math.ceil(Number(v.docDate.slice(5,7))/3):v.docDate.slice(5,7));
      if(!periods.has(key))periods.set(key,[]);
      periods.get(key).push(v);
    }
    for(const key of [...periods.keys()].sort()){
      const past=periodVat(periods.get(key));
      openingVatCredit=Math.max(0,openingVatCredit+past.vatIn-past.vatOut);
    }
  }
  const vatBalance = vatOut - vatIn - openingVatCredit;
  return {
    wsName, regime, periodLabel,
    updatedAt: String(dedicated?.updated_at || row.updated_at || parsed.updated_at || ''),
    voucherCount: vouchers.filter(v=>inPeriod(v.docDate)).length,
    entryCount, invalidEntryCount,
    revenue: revenue/100,
    expenses: expenses/100,
    profit: (revenue-expenses)/100,
    totalDebit: totalDebit/100,
    totalCredit: totalCredit/100,
    unbalancedCount,
    invalidVoucherCount,transition8Count,
    vatIn, vatOut,
    vatPayable: vatBalance > 0 ? vatBalance : 0,
    vatCredit: vatBalance < 0 ? -vatBalance : 0,
    dupCount, dupVat, dupItems,
    cashRiskCount, vatAtRisk, cashRiskItems, pendingPayCount, pendingPayVat, pendingPayItems,
  };
}
function accKeyboard() {
  return { inline_keyboard: [
    [btn('🧾 Thuế & NĐ 181', 'acc_tax'), btn('🔎 Soát lỗi KT', 'acc_check')],
    [btn('📒 Tổng quan KT', 'accounting'), btn('🤖 Hỏi AI', 'ai_help')],
    menuRow(),
  ]};
}
function appendVatTransition(lines,s){
  if(s.transition8Count)lines.push('⚠️ '+s.transition8Count+' hóa đơn 8% từ 25–31/12/2026. Đối chiếu ngày giao dịch, điều chỉnh và hiệu lực giảm thuế trước khi kê khai.');
}
async function accountingSummaryScreen(env, account) {
  const s = await loadAccountingSnapshot(env, account);
  if (!s) {
    return {
      text: '📒 <b>Kế toán — Chưa có dữ liệu đồng bộ</b>\n\nTrên web AuditPro, mở tab <b>Kế Toán</b> rồi bấm <b>Lưu trên Cloud</b> để đồng bộ sổ sách lên Cloudflare. Sau đó bấm lại nút này hoặc gõ <code>/ketoan</code>.',
      keyboard: { inline_keyboard: [menuRow()] },
    };
  }
  const lines = [
    `📒 <b>Kế toán — ${esc(s.wsName)}</b>`,
    `Chế độ: <b>${esc(s.regime)}</b> • Kỳ: <b>${esc(s.periodLabel)}</b>`,
    `Chứng từ: <b>${s.voucherCount}</b> • Bút toán đã ghi: <b>${s.entryCount}</b>`,
    '',
    `💰 Doanh thu tạm tính: <b>${fmtVndTg(s.revenue)}</b>`,
    `💸 Chi phí tạm tính: <b>${fmtVndTg(s.expenses)}</b>`,
    `📈 Lợi nhuận tạm tính: <b>${fmtVndTg(s.profit)}</b>`,
    '',
    `🧾 VAT đầu ra: <b>${fmtVndTg(s.vatOut)}</b> | VAT đầu vào: <b>${fmtVndTg(s.vatIn)}</b>`,
    s.vatPayable > 0
      ? `→ Phải nộp GTGT: <b>${fmtVndTg(s.vatPayable)}</b>`
      : `→ Còn được khấu trừ GTGT: <b>${fmtVndTg(s.vatCredit)}</b>`,
  ];
  if (!s.entryCount) lines.splice(4,3,'Chưa có bút toán đã ghi trong kỳ. Chưa đủ dữ liệu tính kết quả kinh doanh.');
  if(s.invalidEntryCount)lines.push('⚠️ '+s.invalidEntryCount+' bút toán sai ngày hoặc dòng hạch toán đã loại. Cần kiểm tra sổ.');
  appendVatTransition(lines,s);
  if(s.invalidVoucherCount)lines.push('⚠️ '+s.invalidVoucherCount+' chứng từ không hợp lệ. Kiểm tra ngày, số tiền và thuế suất.');
  if(s.pendingPayCount)lines.push('⚠️ '+s.pendingPayCount+' hóa đơn chờ xác nhận thanh toán, VAT '+fmtVndTg(s.pendingPayVat));
  if (!s.entryCount && !s.voucherCount) return {text:[...lines.slice(0,5),...lines.slice(8)].join('\n'),keyboard:accKeyboard()};
  if (s.cashRiskCount || s.dupCount || s.unbalancedCount) {
    lines.push('', `⚠️ Cờ cảnh báo: ${s.cashRiskCount} HĐ tiền mặt cần kiểm tra • ${s.dupCount} nghi trùng • ${s.unbalancedCount} BT lệch Nợ/Có`);
  } else if(!s.invalidEntryCount&&!s.invalidVoucherCount&&!s.pendingPayCount){
    lines.push('', '✅ Chưa phát hiện cờ cảnh báo lớn trong kỳ.');
  }
  if (s.updatedAt) lines.push(`<i>Đồng bộ gần nhất: ${esc(s.updatedAt.slice(0, 16).replace('T', ' '))} UTC</i>`);
  return { text: lines.join('\n'), keyboard: accKeyboard() };
}
async function accountingTaxScreen(env, account) {
  const s = await loadAccountingSnapshot(env, account);
  if (!s) return accountingSummaryScreen(env, account);
  const lines = [
    `🧾 <b>Thuế GTGT & NĐ 181/2025 — ${esc(s.wsName)}</b>`,
    `Kỳ: <b>${esc(s.periodLabel)}</b>`,
    `• VAT đầu vào (đã khử trùng): <b>${fmtVndTg(s.vatIn)}</b>`,
    `• VAT đầu ra (đã khử trùng): <b>${fmtVndTg(s.vatOut)}</b>`,
    s.vatPayable > 0
      ? `• VAT phải nộp tạm tính: <b>${fmtVndTg(s.vatPayable)}</b>`
      : `• VAT còn khấu trừ tạm tính: <b>${fmtVndTg(s.vatCredit)}</b>`,
    `• HĐ nghi trùng đã tạm loại: <b>${s.dupCount}</b> (VAT loại trừ: <b>${fmtVndTg(s.dupVat)}</b>)`,
    `• Chờ xác nhận thanh toán: ${s.pendingPayCount} HĐ · VAT ${fmtVndTg(s.pendingPayVat)}`,
    `• HĐ mua trả tiền mặt (kể cả gộp ngày): <b>${s.cashRiskCount}</b> (VAT rủi ro: <b>${fmtVndTg(s.vatAtRisk)}</b>)`,
  ];
  appendVatTransition(lines,s);
  if(s.invalidVoucherCount)lines.push('⚠️ Đã loại '+s.invalidVoucherCount+' chứng từ không hợp lệ. Đối chiếu trước khi kê khai.');
  if (s.cashRiskItems.length) {
    lines.push('', '<b>HĐ cần đối chiếu chứng từ thanh toán:</b>');
    s.cashRiskItems.forEach((x) => lines.push('– ' + esc(x)));
  }
  if (s.dupItems.length) {
    lines.push('', '<b>HĐ nghi trùng:</b>');
    s.dupItems.forEach((x) => lines.push('– ' + esc(x)));
  }
  return { text: lines.join('\n'), keyboard: accKeyboard() };
}
async function accountingCheckScreen(env, account) {
  const s = await loadAccountingSnapshot(env, account);
  if (!s) return accountingSummaryScreen(env, account);
  const exactMoney=v=>{
    const minor=Math.round(Math.abs(v)*100);
    return (v<0?'-':'')+fmtVndTg(Math.floor(minor/100)).slice(0,-1)+(minor%100?','+String(minor%100).padStart(2,'0'):'')+'đ';
  };
  const balanceStatus = !s.entryCount ? 'Chưa đủ dữ liệu' :
    s.unbalancedCount || Math.round(s.totalDebit*100)!==Math.round(s.totalCredit*100) ? '❌ Có bút toán lệch' :
    s.invalidEntryCount ? '⚠️ Chưa kiểm tra đủ' : '✅ Cân';
  const lines = [
    `🔎 <b>Soát lỗi kế toán nhanh — ${esc(s.wsName)}</b>`,
    `Kỳ: <b>${esc(s.periodLabel)}</b>`,
    `• Cân đối Nợ/Có kỳ: ${balanceStatus} (Nợ ${exactMoney(s.totalDebit)} / Có ${exactMoney(s.totalCredit)})`,
    `• Bút toán sai ngày hoặc cấu trúc đã loại: <b>${s.invalidEntryCount}</b>`,
    `• Bút toán lệch Nợ/Có: <b>${s.unbalancedCount}</b>`,
    `• Chứng từ sai số tiền/ngày/thuế suất: <b>${s.invalidVoucherCount}</b>`,
    `• Hóa đơn nghi trùng: <b>${s.dupCount}</b> (VAT tạm loại ${fmtVndTg(s.dupVat)})`,
    `• HĐ đầu vào tiền mặt (kể cả gộp ngày): <b>${s.cashRiskCount}</b> (VAT rủi ro ${fmtVndTg(s.vatAtRisk)})`,
    '',
    'Gõ <code>/ai ...</code> để hỏi sâu hơn về cách xử lý các sai lệch trên.',
  ];
  return { text: lines.join('\n'), keyboard: accKeyboard() };
}

async function aiScreen(env, account, question) {
  const q = String(question || '').trim().slice(0, 2000);
  if (!q) {
    return { text: '🤖 Gõ /ai kèm câu hỏi, ví dụ:\n<code>/ai Hóa đơn đầu vào 6 triệu trả tiền mặt có được khấu trừ GTGT không?</code>',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const providers = getCloudAiProviders(env).filter((p) => p.configured);
  if (!providers.length) {
    return { text: '❌ Chưa gắn API Key AI nào trong Cloudflare Worker Secrets (GEMINI_API_KEY, GROQ_API_KEY hoặc KILO_API_KEY).',
      keyboard: { inline_keyboard: [menuRow()] } };
  }
  const rl = await checkAiRateLimit(env, account.id, 'telegram_ai');
  if (!rl.ok) {
    return { text: '⏳ ' + esc(rl.msg), keyboard: { inline_keyboard: [menuRow()] } };
  }
  let ctxLines = [];
  try {
    const counts = await env.DB.prepare(
      "SELECT store, COUNT(*) AS c FROM records WHERE account_id = ? AND deleted = 0 AND store <> 'app_state' GROUP BY store"
    ).bind(account.id).all();
    ctxLines.push('Số bản ghi theo kho: ' + (counts.results || []).map((r) => `${r.store}=${r.c}`).join(', '));
    for (const store of ['audits', 'findings']) {
      const rows = await env.DB.prepare(
        'SELECT id, data FROM records WHERE account_id = ? AND store = ? AND deleted = 0 ORDER BY updated_at DESC LIMIT 5'
      ).bind(account.id, store).all();
      const titles = (rows.results || []).map((r) => shortText(recordTitle(r, parseRecordData(r)), 100));
      if (titles.length) ctxLines.push(`${store} gần nhất: ` + titles.join(' | '));
    }
    const accSnap = await loadAccountingSnapshot(env, account);
    if (accSnap && !accSnap.invalidEntryCount && !accSnap.unbalancedCount && !accSnap.invalidVoucherCount) {
      ctxLines.push(
        `Kế toán (D1/R2 lúc ${accSnap.updatedAt}, ${accSnap.wsName}, ${accSnap.regime}, kỳ ${accSnap.periodLabel}): ` +
        `${accSnap.voucherCount} CT, ${accSnap.entryCount} BT, ` +
        `DT=${fmtVndTg(accSnap.revenue)}, CP=${fmtVndTg(accSnap.expenses)}, LN=${fmtVndTg(accSnap.profit)}, ` +
        `VAT vào=${fmtVndTg(accSnap.vatIn)}, VAT ra=${fmtVndTg(accSnap.vatOut)}, ` +
        `nghi trùng=${accSnap.dupCount} (VAT loại trừ=${fmtVndTg(accSnap.dupVat)}), ` +
        `HĐ tiền mặt cần kiểm tra=${accSnap.cashRiskCount} (VAT rủi ro=${fmtVndTg(accSnap.vatAtRisk)}), ` +
        `BT lệch=${accSnap.unbalancedCount}.`
      );
    }
  } catch (_) { console.warn('[AuditPro] accountingNotification'); }
  const source=ctxLines.find(x=>x.startsWith('Kế toán (D1/R2'));
  if(!source&&/kế toán|doanh thu|lợi nhuận|tiền mặt|sổ cái|số dư|công nợ|thuế|bút toán|hóa đơn|hoá đơn|bctc|vat/i.test(q))
    return {text:'Chưa xác minh được sổ Cloud. Đồng bộ và kiểm tra dữ liệu trước khi hỏi về số liệu kế toán.',keyboard:accKeyboard()};
  const system = 'Bạn là AI kế toán/kiểm toán của AuditPro, trả lời tiếng Việt ngắn gọn, chính xác. TUYỆT ĐỐI KHÔNG bịa bất kỳ con số, số tiền, ngày tháng, mã chứng từ hay số hiệu điều khoản/thông tư nào không có trong dữ liệu tài khoản. Nếu chưa có số liệu thì ghi rõ "chưa có dữ liệu thực tế". Nếu không chắc căn cứ ghi "cần đối chiếu văn bản hiện hành". Phân biệt dữ kiện tài khoản và giả định; không kết luận gian lận khi chưa đủ bằng chứng. Lưu ý đăng ký thuế hiện hành: TT 90/2026/TT-BTC hiệu lực 01/07/2026 thay thế TT 86/2024/TT-BTC.';
  const userText = `Tài khoản @${account.username}. ${ctxLines.join('\n')}\n\nCâu hỏi: ${q}`;
  let lastErr = null;
  const deadline=Date.now()+35000;
  for (const p of providers) {
    if(Date.now()>=deadline)break;
    try {
      const aiOut = await callCloudAiProvider(env, {
        provider: p.provider, model: p.default_model, system, userText, deadline,
        imagesBase64: [], maxTokens: 1200, temperature: 0.2,
      });
      const {text}=aiOut;
      if (!text || !String(text).trim()) throw new Error('AI trả về rỗng');
      // Slot already reserved atomically in checkAiRateLimit
      return { text: `🤖 <b>AI AuditPro</b> (${esc(p.provider)})\n\n${esc(String(text).trim().slice(0, 2900))}\n\n${source?'Nguồn đối chiếu: '+esc(source.slice(0,550)):'Chưa xác minh sổ kế toán.'}`,
        keyboard: { inline_keyboard: [[btn('🤖 Hỏi tiếp: gõ /ai ...', 'ai_help')], menuRow()] } };
    } catch (err) { lastErr = err; }
  }
  await releaseAiRateLimitSlot(env, account.id, rl.action || 'telegram_ai', rl.slotDetail);
  console.error('Telegram /ai all providers failed:', lastErr && lastErr.stack ? lastErr.stack : lastErr);
  return { text: '❌ AI tạm thời không phản hồi (đã hoàn lượt hạn mức). Vui lòng thử lại sau.',
    keyboard: { inline_keyboard: [menuRow()] } };
}
