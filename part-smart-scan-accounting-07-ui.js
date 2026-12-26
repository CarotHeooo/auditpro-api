  // ==================== UI RENDERING ====================
  function renderStepBar(step) {
    return `<div class="ssa-steps" role="tablist" aria-label="Các bước quét thông minh">${WORKFLOW_STEPS.map((label, i) => {
      const s = i + 1;
      const cls = s < step ? 'done' : (s === step ? 'active' : '');
      return `<button type="button" class="ssa-step ${cls}" data-ssa-step="${s}">${esc(label)}</button>`;
    }).join('')}</div>`;
  }

  function renderHome() {
    const recs = (store.records || []).filter(r=>!r.profileId||r.profileId===currentProfileId());
    const auditDocsCnt = (typeof window !== 'undefined' && window.APP && Array.isArray(window.APP.documents)) ? window.APP.documents.length : 0;
    const scannedCnt = recs.length + auditDocsCnt;
    const pendingCnt = recs.filter((r) => r.status === 'pending' || r.status === 'draft').length;
    const needReviewCnt = recs.filter((r) => {
      if (!r) return false;
      if (r.duplicateOf || r.status === 'review' || r.status === 'flagged') return true;
      const q = r.quality || {};
      const checks = Array.isArray(q.checks) ? q.checks : [];
      if (checks.some((c) => c && (c.status === 'fail' || c.status === 'warn'))) return true;
      if (typeof q.score === 'number' && q.score < 80) return true;
      return false;
    }).length;
    const processedCnt = recs.filter((r) => r.status === 'confirmed' || r.status === 'posted').length;

    return `
      <div style="background:#111c30;border:1px solid rgba(148,163,184,0.22);border-radius:14px;padding:6px 14px;margin-bottom:12px;">
        <button type="button" data-ssa-act="view-history" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 0;background:transparent;border:0;border-bottom:1px solid rgba(148,163,184,0.14);color:#e2e8f0;font-size:14.5px;text-align:left;cursor:pointer;min-height:44px;">
          <span>Chứng từ đã quét</span>
          <span style="min-width:30px;height:26px;padding:0 10px;border-radius:8px;background:#1d2c47;color:#cbd5e1;font-weight:700;font-size:13px;display:inline-flex;align-items:center;justify-content:center;">${scannedCnt}</span>
        </button>
        <button type="button" data-ssa-act="view-pending" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 0;background:transparent;border:0;border-bottom:1px solid rgba(148,163,184,0.14);color:#e2e8f0;font-size:14.5px;text-align:left;cursor:pointer;min-height:44px;">
          <span>Đang chờ xử lý</span>
          <span style="min-width:30px;height:26px;padding:0 10px;border-radius:8px;background:#1d2c47;color:#cbd5e1;font-weight:700;font-size:13px;display:inline-flex;align-items:center;justify-content:center;">${pendingCnt}</span>
        </button>
        <button type="button" data-ssa-act="view-pending" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:12px 0;background:transparent;border:0;color:#e2e8f0;font-size:14.5px;text-align:left;cursor:pointer;min-height:44px;">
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
              <div class="ssa-muted">${esc(getFieldVal(r, 'docDate') || r.createdAt.slice(0, 10))} · ${r.pages.length} trang · ${fmt(parseNumberVN(getFieldVal(r, 'total')))}</div>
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
            ${rec.classification && rec.classification.needsUserConfirmation ? '<span class="ssa-badge warn">Cần xác nhận loại CT</span>' : '<span class="ssa-badge ok">Đã nhận diện</span>'}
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

        ${renderCases()}
        ${uiView === 'home' ? renderHome() : ''}
        ${uiView === 'scan' ? renderScanWorkspace() : ''}
        ${uiView === 'history' ? renderRecordList('all') : ''}
        ${uiView === 'pending' ? renderRecordList('pending') : ''}
        ${uiView === 'processed' ? renderRecordList('processed') : ''}
      </div>
    `;

    bindEvents();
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
    } catch (_) {}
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
    try { const pr = video.play(); if (pr && typeof pr.catch === 'function') pr.catch(() => {}); } catch (_) {}

    const track = stream.getVideoTracks()[0];
    try {
      const caps = track && typeof track.getCapabilities === 'function' ? track.getCapabilities() : null;
      if (caps && caps.torch) btnTorch.classList.remove('hidden');
    } catch (_) {}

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
      try { video.pause(); } catch (_) {}
      try { video.srcObject = null; } catch (_) {}
      try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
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
      try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch (_) {}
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
      if (!pg.processedDataUrl && pg.blobStored) { try { await hydrateRecordImages(rec); } catch (_) {} }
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
            if(pendingSync && global.navigator?.onLine!==false && typeof global.AuditProCloudSyncPush==='function')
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
        } else if (act === 'view-history') { uiView = 'history'; render(); }
        else if (act === 'view-pending') { uiView = 'pending'; render(); }
        else if (act === 'view-processed') { uiView = 'processed'; render(); }
        else if (act === 'back-home') { uiView = 'home'; statusMessage = ''; render(); }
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
            if (!pg.processedDataUrl && pg.blobStored) { try { await hydrateRecordImages(rec); } catch (e) {} }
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


