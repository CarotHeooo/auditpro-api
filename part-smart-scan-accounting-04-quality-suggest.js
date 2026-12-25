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
        status: diff <= 1 ? 'pass' : (diff <= 1000 ? 'warn' : 'fail'),
        msg: diff <= 1000 ? `Khớp (${fmt(sumItems)}).` : `Lệch ${fmt(diff)}: tổng dòng ${fmt(sumItems)} ≠ tiền hàng ${fmt(subtotal)}.`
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
        status: diffVat <= 1 ? 'pass' : (diffVat <= 1000 ? 'warn' : 'fail'),
        msg: diffVat <= 1000 ? `Khớp (${fmt(vatAmount)}).` : `Lệch ${fmt(diffVat)}: ${fmt(subtotal)} × ${vatRate}% = ${fmt(expectedVat)} ≠ ${fmt(vatAmount)}.`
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
        status: diffT <= 1 ? 'pass' : (diffT <= 1000 ? 'warn' : 'fail'),
        msg: diffT <= 1000 ? `Khớp (${fmt(total)}).` : `Lệch ${fmt(diffT)}: ${fmt(expectedTotal)} ≠ ${fmt(total)}.`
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
          status: diffW <= 1 ? 'pass' : (diffW <= 1000 ? 'warn' : 'fail'),
          msg: diffW <= 1000 ? `Khớp (${fmt(parsedWords)}).` : `Lệch! Bằng chữ=${fmt(parsedWords)} ≠ Bằng số=${fmt(total)}.`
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
    } catch (e) {}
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

