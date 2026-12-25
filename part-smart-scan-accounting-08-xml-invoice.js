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
      } else if (/^\d{1,3}(\.\d{3})+$/.test(body)) {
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
    const total = numOf(_xmlTag(ttoan, 'TgTTTBSo')) || (subTotal + vatAmount);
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
          : (Number.isFinite(vatRateNum) && vatRateRaw.includes('%') ? vatRateNum : (subTotal > 0 && vatAmount > 0 ? Math.round((vatAmount / subTotal) * 100) : 0)));
    const vatRateLabel = hasMixedRates ? distinctRates.map((r) => `${r}%`).join(' + ') : `${vatRate}%`;
    const itemCount = (raw.match(/<(?:[\w-]+:)?HHDVu\b/gi) || []).length;
    const paymentMethod = _xmlTag(ttChung, 'HTTToan') || _xmlTag(raw, 'HTTToan') || '';
    const _pmLow = String(paymentMethod).toLowerCase();
    const _isCashXml = /tiền mặt|tien mat|^tm$/i.test(_pmLow);
    const _isBankXml = /chuyển khoản|chuyen khoan|ngân hàng|bank|^ck$/i.test(_pmLow);

    const warnings = [];
    if (currency !== 'VND' && currency !== 'VNĐ') {
      warnings.push(`Ngoại tệ ${currency} — cần quy đổi sang VNĐ theo tỷ giá xác nhận trước khi ghi sổ.`);
    }
    if (!docNo) warnings.push('Thiếu số hóa đơn (SHDon).');
    if (!sellerTax) warnings.push('Thiếu MST người bán (NBan/MST).');
    const _has8PctXml = Number(vatRate) === 8 || (Array.isArray(taxBreakdown) && taxBreakdown.some((t) => Number(t.rate) === 8));
    if (_has8PctXml && docDate && String(docDate) >= '2027-01-01') {
      warnings.push('Thuế suất 8% trên hóa đơn từ 01/01/2027 — NQ 204/2025/QH15 hết hiệu lực 31/12/2026 (CV 20931/BTC-CST không gia hạn). Chỉ hợp lệ nếu là HĐ điều chỉnh hàng bán năm 2026.');
    }
    if (_isCashXml && total >= 5000000) {
      warnings.push(`Thanh toán tiền mặt (${total.toLocaleString('vi-VN')}đ) >= 5.000.000đ — rủi ro không đủ điều kiện khấu trừ GTGT (NĐ 181/2025).`);
    }
    if (subTotal > 0 && vatAmount > 0 && Math.abs((subTotal + vatAmount) - total) > 1000) {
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
      formNo, symbol, docNo, docDate, currency,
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
        } catch (e) {}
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
    readCases, reviewBatch, confirmCase,
    resetAccountView(){
      verifiedSources.clear();
      activeRecordId=selectedFieldKey=null;
      statusMessage='';
      uiView='home';
      loadStore();
      render();
    },
    loadStore,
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
    hydrateRecordImages,
    renderPanel,
    render
  };
})(typeof window !== 'undefined' ? window : globalThis);
