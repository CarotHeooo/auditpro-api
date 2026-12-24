function fmtVndTg(n) {
  const v = Math.round(Number(n) || 0);
  return v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
}
function isIsoDateTg(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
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
  const st = parsed.states[activeWsId] || parsed.states.default || Object.values(parsed.states)[0];
  if (!st || typeof st !== 'object') return null;
  const wsMeta = Array.isArray(parsed.workspaces) ? parsed.workspaces.find((w) => w && w.id === activeWsId) : null;
  const wsName = (wsMeta && wsMeta.name) ? String(wsMeta.name) : (activeWsId === 'default' ? 'Hồ sơ mặc định' : activeWsId);
  const pStart = isIsoDateTg(st.periodStart) ? st.periodStart : '';
  const pEnd = isIsoDateTg(st.periodEnd) ? st.periodEnd : '';
  const periodLabel = String(st.periodLabel || (pStart ? pStart.slice(0, 7) : 'Hiện tại'));
  const regime = String(st.regime || 'TT99_2025');
  const vouchers = Array.isArray(st.vouchers) ? st.vouchers.filter((v) => v && !v.voided) : [];
  const entries = Array.isArray(st.journalEntries) ? st.journalEntries.filter((e) => e && !e.voided && e.status !== 'void' && e.status !== 'draft') : [];

  const inPeriod = (d) => (!pStart || !pEnd || !isIsoDateTg(d) || (d >= pStart && d <= pEnd));
  const seenInv = new Set();
  let vatIn = 0, vatOut = 0, dupCount = 0, dupVat = 0, cashRiskCount = 0, vatAtRisk = 0, invalidVoucherCount = 0;
  const cashRiskItems = [];
  const dupItems = [];
  vouchers.forEach((v) => {
    const r = (v.vatRate === '' || v.vatRate == null) ? 0 : Number(v.vatRate);
    const amt = Number(v.amount);
    if (!Number.isFinite(r) || r < 0 || r > 100 || !Number.isFinite(amt) || amt <= 0 || !isIsoDateTg(v.docDate)) {
      invalidVoucherCount += 1;
      return;
    }
    if (!inPeriod(v.docDate)) return;
    if (v.type !== 'Hóa đơn đầu vào' && v.type !== 'Hóa đơn đầu ra') return;
    const hasExVat = v.amountExVat !== undefined && v.amountExVat !== null && v.amountExVat !== '' && Number.isFinite(Number(v.amountExVat)) && Number(v.amountExVat) >= 0;
    const hasVatAmt = v.vatAmount !== undefined && v.vatAmount !== null && v.vatAmount !== '' && Number.isFinite(Number(v.vatAmount)) && Number(v.vatAmount) >= 0;
    const vatAmt = hasVatAmt
      ? Math.round(Number(v.vatAmount))
      : hasExVat
        ? Math.round((Number(v.amountExVat) * r) / 100)
        : (v.vatIncluded === false || v.amountIncludesVat === false)
          ? Math.round((amt * r) / 100)
          : Math.round((amt * r) / (100 + r));
    const code = String(v.code || v.docNo || '').trim();
    const serial = String(v.series || v.docSerial || '').trim().toLowerCase();
    const party = String(v.sellerMst || v.taxCode || v.party || v.partner || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const invKey = code ? (v.type + '|' + party.replace(/[\s.]/g, '') + '|' + serial + '|' + code.toLowerCase() + '|' + String(v.docDate || '').slice(0, 4)) : '';
    if (invKey && seenInv.has(invKey)) {
      dupCount += 1;
      dupVat += vatAmt;
      if (dupItems.length < 5) dupItems.push(`${code || v.id} (${fmtVndTg(amt)})`);
      return;
    }
    if (invKey) seenInv.add(invKey);
    if (v.type === 'Hóa đơn đầu vào') {
      vatIn += vatAmt;
      if (amt >= 5000000 && r > 0) {
        const pay = String(v.paymentMethod || v.payMethod || v.paymentType || '').trim().toLowerCase();
        const isNegatedBank = /chưa\s*(chuyển khoản|chuyen khoan|ck|thanh toán)/i.test(pay) || /chua\s*(chuyen khoan|ck|thanh toan)/i.test(pay);
        const isBank = !isNegatedBank && (pay === '112' || pay.includes('chuyển khoản') || pay.includes('chuyen khoan') || pay.includes('ngân hàng') || pay.includes('bank') || /\bck\b/.test(pay));
        const isCash = !pay || pay === '111' || pay.includes('tiền mặt') || pay.includes('tien mat') || pay === 'cash';
        if (!isBank && isCash) {
          cashRiskCount += 1;
          vatAtRisk += vatAmt;
          if (cashRiskItems.length < 5) cashRiskItems.push(`${code || v.id} (${fmtVndTg(amt)}, VAT ${fmtVndTg(vatAmt)})`);
        }
      }
    } else {
      vatOut += vatAmt;
    }
  });

  let revenue = 0, expenses = 0, unbalancedCount = 0;
  let totalDebit = 0, totalCredit = 0;
  entries.forEach((e) => {
    if (!inPeriod(e.date)) return;
    const lines = Array.isArray(e.lines) ? e.lines : [];
    let dSum = 0, cSum = 0;
    lines.forEach((ln) => {
      const acc = String((ln && ln.account) || '').trim();
      const d = Number((ln && ln.debit) || 0) || 0;
      const c = Number((ln && ln.credit) || 0) || 0;
      dSum += d; cSum += c;
      if (!e.isClosing) {
        if (acc.startsWith('511') || acc.startsWith('515') || acc.startsWith('711')) revenue += (c - d);
        if (acc.startsWith('521')) revenue -= (d - c);
        if ((acc.startsWith('6') && !acc.startsWith('621') && !acc.startsWith('622') && !acc.startsWith('627')) || acc.startsWith('8')) expenses += (d - c);
      }
    });
    totalDebit += dSum; totalCredit += cSum;
    if (Math.abs(dSum - cSum) > 1) unbalancedCount += 1;
  });

  const vatBalance = vatOut - vatIn;
  return {
    wsName, regime, periodLabel,
    updatedAt: String(row.updated_at || parsed.updated_at || ''),
    voucherCount: vouchers.length,
    entryCount: entries.length,
    revenue: Math.round(revenue),
    expenses: Math.round(expenses),
    profit: Math.round(revenue - expenses),
    totalDebit: Math.round(totalDebit),
    totalCredit: Math.round(totalCredit),
    unbalancedCount,
    invalidVoucherCount,
    vatIn, vatOut,
    vatPayable: vatBalance > 0 ? vatBalance : 0,
    vatCredit: vatBalance < 0 ? -vatBalance : 0,
    dupCount, dupVat, dupItems,
    cashRiskCount, vatAtRisk, cashRiskItems,
  };
}
function accKeyboard() {
  return { inline_keyboard: [
    [btn('🧾 Thuế & NĐ 181', 'acc_tax'), btn('🔎 Soát lỗi KT', 'acc_check')],
    [btn('📒 Tổng quan KT', 'accounting'), btn('🤖 Hỏi AI', 'ai_help')],
    menuRow(),
  ]};
}
async function accountingSummaryScreen(env, account) {
  const s = await loadAccountingSnapshot(env, account);
  if (!s) {
    return {
      text: '📒 <b>Kế toán — Chưa có dữ liệu đồng bộ</b>\n\nTrên web AuditPro, mở tab <b>Kế Toán</b> rồi bấm <b>Admin ▾ → Lưu Cloud</b> để đồng bộ sổ sách lên Cloudflare. Sau đó bấm lại nút này hoặc gõ <code>/ketoan</code>.',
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
  if (s.cashRiskCount || s.dupCount || s.unbalancedCount) {
    lines.push('', `⚠️ Cờ cảnh báo: ${s.cashRiskCount} HĐ ≥5tr TM • ${s.dupCount} nghi trùng • ${s.unbalancedCount} BT lệch Nợ/Có`);
  } else {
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
    `• HĐ mua ≥5tr trả TM / chưa rõ CK: <b>${s.cashRiskCount}</b> (VAT rủi ro: <b>${fmtVndTg(s.vatAtRisk)}</b>)`,
  ];
  if (s.cashRiskItems.length) {
    lines.push('', '<b>HĐ ≥5tr cần bổ sung chứng từ CK:</b>');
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
  const balOk = Math.abs(s.totalDebit - s.totalCredit) <= 1;
  const lines = [
    `🔎 <b>Soát lỗi kế toán nhanh — ${esc(s.wsName)}</b>`,
    `Kỳ: <b>${esc(s.periodLabel)}</b>`,
    `• Cân đối Nợ/Có kỳ: ${balOk ? '✅ Cân' : '❌ Lệch'} (Nợ ${fmtVndTg(s.totalDebit)} / Có ${fmtVndTg(s.totalCredit)})`,
    `• Bút toán lệch Nợ/Có: <b>${s.unbalancedCount}</b>`,
    `• Chứng từ sai số tiền/ngày/thuế suất: <b>${s.invalidVoucherCount}</b>`,
    `• Hóa đơn nghi trùng: <b>${s.dupCount}</b> (VAT tạm loại ${fmtVndTg(s.dupVat)})`,
    `• HĐ đầu vào ≥5tr tiền mặt / thiếu CK: <b>${s.cashRiskCount}</b> (VAT rủi ro ${fmtVndTg(s.vatAtRisk)})`,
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
  const rl = await checkAiRateLimit(env, account.id, 'telegram_ai');
  if (!rl.ok) {
    return { text: '⏳ ' + esc(rl.msg), keyboard: { inline_keyboard: [menuRow()] } };
  }
  const providers = getCloudAiProviders(env).filter((p) => p.configured);
  if (!providers.length) {
    return { text: '❌ Chưa gắn API Key AI nào trong Cloudflare Worker Secrets (GEMINI_API_KEY, GROQ_API_KEY hoặc KILO_API_KEY).',
      keyboard: { inline_keyboard: [menuRow()] } };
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
    if (accSnap) {
      ctxLines.push(
        `Kế toán (${accSnap.wsName}, ${accSnap.regime}, kỳ ${accSnap.periodLabel}): ` +
        `${accSnap.voucherCount} CT, ${accSnap.entryCount} BT, ` +
        `DT=${fmtVndTg(accSnap.revenue)}, CP=${fmtVndTg(accSnap.expenses)}, LN=${fmtVndTg(accSnap.profit)}, ` +
        `VAT vào=${fmtVndTg(accSnap.vatIn)}, VAT ra=${fmtVndTg(accSnap.vatOut)}, ` +
        `nghi trùng=${accSnap.dupCount} (VAT loại trừ=${fmtVndTg(accSnap.dupVat)}), ` +
        `HĐ>=5tr TM=${accSnap.cashRiskCount} (VAT rủi ro=${fmtVndTg(accSnap.vatAtRisk)}), ` +
        `BT lệch=${accSnap.unbalancedCount}.`
      );
    }
  } catch (_) {}
  const system = 'Bạn là AI kế toán/kiểm toán của AuditPro, trả lời tiếng Việt ngắn gọn, chính xác. TUYỆT ĐỐI KHÔNG bịa bất kỳ con số, số tiền, ngày tháng, mã chứng từ hay số hiệu điều khoản/thông tư nào không có trong dữ liệu tài khoản. Nếu chưa có số liệu thì ghi rõ "chưa có dữ liệu thực tế". Nếu không chắc căn cứ ghi "cần đối chiếu văn bản hiện hành". Phân biệt dữ kiện tài khoản và giả định; không kết luận gian lận khi chưa đủ bằng chứng. Lưu ý đăng ký thuế hiện hành: TT 90/2026/TT-BTC hiệu lực 01/07/2026 thay thế TT 86/2024/TT-BTC.';
  const userText = `Tài khoản @${account.username}. ${ctxLines.join('\n')}\n\nCâu hỏi: ${q}`;
  let lastErr = null;
  for (const p of providers) {
    try {
      const aiOut = await callCloudAiProvider(env, {
        provider: p.provider, model: p.default_model, system, userText,
        imagesBase64: [], maxTokens: 1200, temperature: 0.2,
      });
      const text = (aiOut && typeof aiOut === 'object') ? aiOut.text : aiOut;
      if (!text || !String(text).trim()) throw new Error('AI trả về rỗng');
      // Slot already reserved atomically in checkAiRateLimit
      return { text: `🤖 <b>AI AuditPro</b> (${esc(p.provider)})\n\n${esc(String(text).trim().slice(0, 3500))}`,
        keyboard: { inline_keyboard: [[btn('🤖 Hỏi tiếp: gõ /ai ...', 'ai_help')], menuRow()] } };
    } catch (err) { lastErr = err; }
  }
  return { text: '❌ AI không phản hồi: ' + esc(lastErr && lastErr.message ? lastErr.message : String(lastErr || 'lỗi không rõ')),
    keyboard: { inline_keyboard: [menuRow()] } };
}
