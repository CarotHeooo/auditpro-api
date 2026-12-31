function fmtVndTg(n) {
  const value=Number(n);
  return Number.isFinite(value)?value.toLocaleString('vi-VN',{maximumFractionDigits:2})+'đ':'Chưa xác định';
}
function isIsoDateTg(s) { return AuditInput.isISO(s); }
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
  // Telegram formats the same company and period summary as the bookkeeping screen.
  const tax=AuditInput.taxSummary({vouchers,periodStart:pStart,periodEnd:pEnd,openingVatCredit:st.openingVatCredit});
  const {vatIn,vatOut,vatPayable,vatCredit,duplicateCount:dupCount,nonDeductibleCashCount:cashRiskCount,
    nonDeductibleCashVatIn:vatAtRisk,pendingPaymentCount:pendingPayCount,pendingPaymentVatIn:pendingPayVat}=tax;
  const invalidVoucherCount=tax.invalidCount+tax.unsupportedInputCount;
  const transition8Count=tax.transition8PctVouchers.length;
  const dupVat=tax.duplicateVatIn+tax.duplicateVatOut;
  const dupItems=tax.duplicateVouchers.slice(0,5).map(x=>x.sourceCode+' ('+fmtVndTg(x.amount)+')');
  const cashRiskItems=tax.nonDeductibleCashVouchers.slice(0,5).map(x=>
    x.sourceCode+' ('+fmtVndTg(x.amount)+', VAT '+fmtVndTg(x.vatAmt)+(x.amount<x.limit?', gộp ngày '+fmtVndTg(x.dayTotal):'')+')');
  const pendingPayItems=tax.pendingPaymentVouchers.slice(0,5).map(x=>
    x.sourceCode+' ('+fmtVndTg(x.amount)+' - chờ xác nhận TT)');

  const totals={income:0,expense:0,tax:0};
  let unbalancedCount=0;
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
    const closing=AuditInput.isClosingEntry(e);
    const current={income:0,expense:0,tax:0};
    let dSum=0,cSum=0;
    for(const ln of lines){
      const acc=String(ln.account).trim();
      const d=Math.round(Number(ln.debit||0)*100),c=Math.round(Number(ln.credit||0)*100);
      dSum+=d;cSum+=c;
      if(closing)continue;
      AuditInput.addResultLine(current,acc,d-c);
    }
    if(![totalDebit+dSum,totalCredit+cSum].every(Number.isSafeInteger)){invalidEntryCount++;return;}
    entryCount++;
    totalDebit+=dSum;totalCredit+=cSum;
    if(dSum!==cSum)unbalancedCount++;
    totals.income+=current.income;totals.expense+=current.expense;totals.tax+=current.tax;
  }
  if(st.journalPack){
    try{
      for await(const page of journalPages(env,account,activeWsId,st))
        for(const e of page)if(e&&!e.voided&&(!e.status||e.status==='posted'))countJournal(e);
    }catch{return null;}
  }else entries.forEach(countJournal);

  const financial=AuditInput.financialResult(totals);
  return {
    wsName, regime, periodLabel,
    updatedAt: String(dedicated?.updated_at || row.updated_at || parsed.updated_at || ''),
    voucherCount: vouchers.filter(v=>inPeriod(v.docDate)).length,
    entryCount, invalidEntryCount,
    revenue: financial.revenue,
    expenses: financial.expenses,
    profit: financial.netProfit,
    totalDebit: totalDebit/100,
    totalCredit: totalCredit/100,
    unbalancedCount,
    invalidVoucherCount,transition8Count,
    vatIn, vatOut,
    vatPayable, vatCredit,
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
