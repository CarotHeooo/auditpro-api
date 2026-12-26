  // ==================== VIETNAMESE NUMBER-WORDS PARSER ====================
  function parseVietnameseAmountWords(text) {
    const t = normText(text).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    const digits = { khong: 0, mot: 1, mốt: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9 };
    const scales = { nghinty: 1e12, tramty: 1e11, ty: 1e9, ti: 1e9, trieu: 1e6, nghin: 1e3, ngan: 1e3 };
    const tokens = t.replace(/nghin ty/g, 'nghinty').replace(/tram ty/g, 'tramty').split(' ');
    let total = 0;
    let group = 0;
    let current = 0;
    let matchedAny = false;

    for (let i = 0; i < tokens.length; i++) {
      const w = tokens[i];
      if (w === 'dong' || w === 'chan' || w === 'le' || w === 'linh' || w === 'vnd') continue;
      if (w === 'ruoi') {
        const prev = tokens[i - 1];
        const next = tokens[i + 1];
        if (next && Object.prototype.hasOwnProperty.call(scales, next)) {
          // "năm trăm rưỡi nghìn" = 550 nghìn; "một triệu rưỡi" xử lý ở cuối
          group += prev === 'tram' ? 50 : prev === 'muoi' ? 5 : 0.5;
          matchedAny = true;
        }
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(digits, w)) {
        current = digits[w];
        matchedAny = true;
      } else if (w === 'muoi') {
        if (current === 0) current = 1;
        group += current * 10;
        current = 0;
        matchedAny = true;
      } else if (w === 'tram') {
        // AI-04: "không trăm" = 0, không được ép (0 || 1) = 100
        const prevTok = tokens[i - 1];
        const hundredVal = (prevTok === 'khong') ? 0 : (current || 1);
        group += hundredVal * 100;
        current = 0;
        matchedAny = true;
      } else if (Object.prototype.hasOwnProperty.call(scales, w)) {
        group += current;
        if (group === 0) group = 1;
        total += group * scales[w];
        group = 0;
        current = 0;
        matchedAny = true;
      }
    }
    let result = total + group + current;
    if (tokens[tokens.length - 1] === 'ruoi' || (tokens[tokens.length - 2] === 'ruoi' && tokens[tokens.length - 1] === 'dong')) {
      // "một triệu rưỡi" = 1.500.000; "năm trăm rưỡi" = 550
      const scaleTok = [...tokens].reverse().find((w) => Object.prototype.hasOwnProperty.call(scales, w));
      result += scaleTok ? scales[scaleTok] / 2 : 50;
    }
    if (matchedAny && result === 0 && tokens.includes('khong')) return 0;
    return matchedAny && result > 0 ? result : null;
  }

  // ==================== STRUCTURED OCR EXTRACTORS ====================
  function makeField(value, confidence, bbox, source) {
    return {
      value: value === null || value === undefined ? '' : String(value),
      confidence: Math.max(0, Math.min(100, Math.round(confidence || 0))),
      bbox: bbox || null, // normalized { x, y, w, h }
      verified: false,
      userValue: null,
      source: source || 'ocr',
      history: []
    };
  }

  function matchLine(rawText, regexList, defaultConf) {
    for (const rx of regexList) {
      const m = rawText.match(rx);
      if (m && m[1]) {
        const val = m[1].trim();
        if (val) return { value: val, confidence: defaultConf || 76 };
      }
    }
    return { value: '', confidence: 0 };
  }

  function extractLineItems(rawText) {
    const lines = String(rawText || '').split(/\r?\n/);
    const items = [];
    for (const line of lines) {
      // Match table rows: <name> <unit?> <qty> <unitPrice> <amount>
      const m = line.match(/^\s*(?:\d+\s+)?(.{3,55}?)\s+(cái|chiếc|bộ|kg|lít|hộp|tháng|gói|tờ|ram|pcs|unit|lần|dịch vụ)?\s*(\d+(?:[.,]\d+)?)\s+([\d.,]{4,})\s+([\d.,]{4,})\s*$/i);
      if (m) {
        const qty = parseNumberVN(m[3]);
        const unitPrice = parseNumberVN(m[4]);
        const amount = parseNumberVN(m[5]);
        if (qty > 0 && amount > 0) {
          items.push({
            name: m[1].trim(),
            unit: (m[2] || '').trim(),
            qty,
            unitPrice,
            amount
          });
        }
      }
    }
    return items;
  }

  function extractBankTransactions(rawText) {
    const lines = String(rawText || '').split(/\r?\n/);
    const txs = [];
    for (const line of lines) {
      const m3 = line.match(/(\d{2}[\/-]\d{2}[\/-]\d{2,4})\s+([A-Z0-9_-]{3,20})?\s*(.{4,60}?)\s+([+-]?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?)\s+([+-]?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?)\s+([+-]?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?)\s*$/);
      if (m3) {
        const dVal = Math.abs(parseNumberVN(m3[4]));
        const cVal = Math.abs(parseNumberVN(m3[5]));
        const bal = parseNumberVN(m3[6]);
        txs.push({
          date: m3[1],
          txCode: (m3[2] || '').trim(),
          desc: m3[3].trim(),
          debit: dVal,
          credit: cVal,
          balance: bal,
          direction: dVal > 0 && cVal === 0 ? 'debit' : (cVal > 0 && dVal === 0 ? 'credit' : 'unknown'),
          needsConfirmation: (dVal > 0 && cVal > 0) || (dVal === 0 && cVal === 0),
          fee: 0
        });
        continue;
      }
      const m = line.match(/(\d{2}[\/-]\d{2}[\/-]\d{2,4})\s+([A-Z0-9_-]{3,20})?\s*(.{4,60}?)\s+([+-]?[\d.,]{4,})(?:\s+([+-]?[\d.,]{4,}))?\s*$/);
      if (m) {
        const rawAmt = String(m[4] || '').trim();
        const absVal = Math.abs(parseNumberVN(rawAmt));
        const val2 = m[5] ? parseNumberVN(m[5]) : 0;
        const desc = m[3].trim();
        const normDesc = normText(desc);
        let direction = 'unknown';
        if (rawAmt.startsWith('+')) direction = 'credit';
        else if (rawAmt.startsWith('-')) direction = 'debit';
        else if (/\b(ghi co|cr|nhan tien|chuyen den|thu tien|nop tien|hoan tien|lai tien gui|khach thanh toan)\b/.test(normDesc)) direction = 'credit';
        else if (/\b(ghi no|dr|rut tien|chuyen di|thanh toan|tt|chi tien|tra tien|phi dich vu|phi chuyen|phi thuong nien)\b/.test(normDesc)) direction = 'debit';
        txs.push({
          date: m[1],
          txCode: (m[2] || '').trim(),
          desc,
          debit: direction === 'debit' ? absVal : 0,
          credit: direction === 'credit' ? absVal : 0,
          amount: absVal,
          balance: val2,
          direction,
          needsConfirmation: direction === 'unknown',
          fee: 0
        });
      }
    }
    return txs;
  }

  function extractStructuredData(rawText, docTypeId, wordBoxes) {
    const text = String(rawText || '');
    const normMst = (x) => String(x || '').replace(/[\s.]/g, '');
    const mstRoleAt = (idx) => {
      const ctx = text.slice(Math.max(0, idx - 220), idx).toLowerCase();
      const lastOf = (words) => Math.max(...words.map((w) => ctx.lastIndexOf(w)));
      const sellerPos = lastOf(['người bán', 'đơn vị bán', 'bên bán', 'seller', 'nban']);
      const buyerPos = lastOf(['người mua', 'đơn vị mua', 'bên mua', 'khách hàng', 'buyer', 'nmua']);
      if (sellerPos < 0 && buyerPos < 0) return '';
      return buyerPos > sellerPos ? 'buyer' : 'seller';
    };
    const mstOcc = [];
    const labRe = /(?:m[aã]\s*s[oố]\s*thu[eế]|mst|tax\s*code)\s*[:\-\s]*(\d[\d\s.]{8,}\d(?:-\d{3})?)/gi;
    let lm;
    while ((lm = labRe.exec(text)) !== null) {
      const code = normMst(lm[1]);
      if (/^\d{10}(-\d{3})?$/.test(code)) mstOcc.push({ code, role: mstRoleAt(lm.index), labeled: true, index: lm.index });
    }
    const anyRe = /\b(\d{10}(?:-\d{3})?)\b/g;
    let am;
    while ((am = anyRe.exec(text)) !== null) {
      const prefix = text.slice(Math.max(0, am.index - 24), am.index).toLowerCase();
      const isPhone = /(?:đt|dt|sđt|sdt|điện thoại|dien thoai|tel|phone|fax|hotline|mobile|di động|di dong|zalo)[\s:.\-]*$/.test(prefix);
      if (isPhone) continue;
      if (!mstOcc.some((x) => x.code === am[1])) mstOcc.push({ code: am[1], role: mstRoleAt(am.index), labeled: false, index: am.index });
    }
    mstOcc.sort((a, b) => a.index - b.index);
    const labeledMsts = mstOcc.filter((x) => x.labeled).map((x) => x.code);
    const sellerOcc = mstOcc.find((x) => x.role === 'seller') || mstOcc.find((x) => x.role !== 'buyer');
    const buyerOcc = mstOcc.find((x) => x.role === 'buyer' && (!sellerOcc || x.code !== sellerOcc.code)) || mstOcc.find((x) => (!sellerOcc || x.code !== sellerOcc.code) && x.role !== 'seller');
    const sellerMstVal = sellerOcc ? sellerOcc.code : '';
    const buyerMstVal = buyerOcc ? buyerOcc.code : '';
    const dateMatch = text.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})/) || text.match(/ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(20\d{2})/i);
    let isoDate = '';
    if (dateMatch) {
      isoDate = `${dateMatch[3]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[1]).padStart(2, '0')}`;
      const _p = isoDate.split('-').map(Number);
      const _chk = new Date(Date.UTC(_p[0], _p[1] - 1, _p[2]));
      if (_chk.getUTCFullYear() !== _p[0] || _chk.getUTCMonth() !== _p[1] - 1 || _chk.getUTCDate() !== _p[2]) isoDate = '';
    }

    const findBox = (val,field) => {
      if (!val || !Array.isArray(wordBoxes) || !wordBoxes.length) return null;
      const key=x=>['total','subtotal','vatAmount'].includes(field)&&/^\d{1,3}(?:[., ]\d{3})+$/.test(String(x))?String(x).replace(/[., ]/g,''):normText(String(x||'')).replace(/^(\d{1,2})[/-](\d{1,2})[/-](20\d\d)$/,(_,d,m,y)=>y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0'));
      const needle=key(val);
      if(!needle)return null;
      const hits=wordBoxes.filter(b=>b?.bbox&&key(b.text)===needle);
      if(hits.length!==1)return null;
      const b=hits[0];
      return {...b.bbox,pageIndex:b.pageIndex??0,confidence:b.confidence};
    };

    const fields = {};
    const addF = (k, val, conf) => {
      const box=findBox(val,k);
      fields[k] = makeField(val, val ? Math.min(conf,box?.confidence??100) : 0, box, 'ocr');
    };

    let sellerName = matchLine(text, [/(?:tên người bán|đơn vị bán hàng)\s*[:\-]\s*(.+)/i, /(?<!mst\s)(?:người bán)\s*[:\-]\s*(.+)/i], 78);
    if (/^\d{10}(-\d{3})?$/.test(String(sellerName.value || '').trim())) sellerName = { value: '', confidence: 0 };
    const buyerName = matchLine(text, [/(?:tên người mua|đơn vị mua hàng|người mua|khách hàng)\s*[:\-]\s*(.+)/i], 76);
    let docNo = matchLine(text, [/(?:số hóa đơn|số hđ|số phiếu|mã chứng từ|số)\s*[:\-#]?\s*([A-Z0-9\-\/]{1,20})/i], 82);
    if (docNo.value && !/\d/.test(docNo.value)) docNo = { value: '', confidence: 0 };
    const series = matchLine(text, [/(?:ký hiệu|serial)\s*[:\-]?\s*([A-Z0-9]{2,10})/i], 80);
    const lookupCode = matchLine(text, [/(?:mã tra cứu|mã bí mật|mã cqt)\s*[:\-]?\s*([A-Z0-9\-]{4,40})/i], 78);
    const subtotalM = matchLine(text, [/(?:cộng tiền hàng|tiền hàng|thành tiền chưa thuế)\s*[:\-]?\s*([\d.,]{4,})/i], 80);
    const vatRateM = matchLine(text, [/(?:thuế suất gtgt|thuế suất|gtgt|vat)\s*[:\-]?\s*(0|5|8|10)\s*%/i], 82);
    const vatAmtM = matchLine(text, [/(?:tiền thuế gtgt|tiền thuế)\s*[:\-]?\s*([\d.,]{3,})/i], 79);
    const totalM = matchLine(text, [/(?:tổng cộng tiền thanh toán|tổng tiền thanh toán|tổng thanh toán|tổng tiền|số tiền)\s*[:\-]?\s*([\d.,]{4,})/i], 82);
    const wordsM = matchLine(text, [/(?:số tiền viết bằng chữ|viết bằng chữ|bằng chữ)\s*[:\-]\s*(.+)/i], 74);
    const payMethodM = matchLine(text, [/(?:hình thức thanh toán|httt)\s*[:\-]\s*(.+)/i], 78);

    const xmlTag = (tag) => {
      const m = text.match(new RegExp('<' + tag + '>([^<]+)</' + tag + '>', 'i'));
      return m ? m[1].trim() : '';
    };
    const isXmlText = /HÓA ĐƠN ĐIỆN TỬ XML/i.test(text) || /<HDon>/i.test(text);
    const xDocNo = isXmlText ? (xmlTag('SHDon') || (text.match(/Số\s*HĐ\s*:\s*([^|\n]+)/i) || [])[1] || '').trim() : '';
    const xSeries = isXmlText ? (xmlTag('KHHDon') || '').trim() : '';
    const xDateRaw = isXmlText ? (xmlTag('NLap') || (text.match(/Ngày\s*:\s*(\d{4}-\d{2}-\d{2})/i) || [])[1] || '').trim() : '';
    const xDate = /^\d{4}-\d{2}-\d{2}$/.test(xDateRaw) ? xDateRaw : '';
    const xSub = isXmlText ? (parseNumberVN(xmlTag('TgTCThue') || (text.match(/Tiền\s*hàng\s*:\s*([\d.,]+)/i) || [])[1] || '') || '') : '';
    const xVat = isXmlText ? (parseNumberVN(xmlTag('TgTThue') || (text.match(/GTGT\s*\([^)]*\)\s*:\s*([\d.,]+)/i) || [])[1] || '') || '') : '';
    const xTotal = isXmlText ? (parseNumberVN(xmlTag('TgTTTBSo') || (text.match(/Tổng\s*cộng\s*:\s*([\d.,]+)/i) || [])[1] || '') || '') : '';
    const xVatRate = isXmlText ? ((text.match(/GTGT\s*\((\d+(?:[.,]\d+)?)%\)/i) || [])[1] || '') : '';
    const xSeller = isXmlText ? ((text.match(/Người\s*bán\s*:\s*([^|\n]+)/i) || [])[1] || '').trim() : '';
    const xBuyer = isXmlText ? ((text.match(/Người\s*mua\s*:\s*([^|\n]+)/i) || [])[1] || '').trim() : '';

    addF('docNo', (xDocNo && xDocNo !== '—') ? xDocNo : docNo.value, xDocNo ? 98 : docNo.confidence);
    addF('series', xSeries || series.value, xSeries ? 98 : series.confidence);
    addF('lookupCode', lookupCode.value, lookupCode.confidence);
    addF('docDate', xDate || isoDate, xDate ? 98 : (isoDate ? 82 : 0));
    addF('sellerName', (xSeller && xSeller !== '—') ? xSeller : sellerName.value, xSeller ? 96 : sellerName.confidence);
    addF('sellerMst', sellerMstVal, sellerMstVal ? (sellerOcc && sellerOcc.role === 'seller' ? 95 : 72) : 0);
    addF('buyerName', (xBuyer && xBuyer !== '—') ? xBuyer : buyerName.value, xBuyer ? 96 : buyerName.confidence);
    addF('buyerMst', buyerMstVal, buyerMstVal ? (buyerOcc && buyerOcc.role === 'buyer' ? 92 : 68) : 0);
    addF('subtotal', xSub !== '' ? xSub : (subtotalM.value ? parseNumberVN(subtotalM.value) : ''), xSub !== '' ? 98 : subtotalM.confidence);
    addF('vatRate', xVatRate || vatRateM.value, xVatRate ? 98 : vatRateM.confidence);
    addF('vatAmount', xVat !== '' ? xVat : (vatAmtM.value ? parseNumberVN(vatAmtM.value) : ''), xVat !== '' ? 98 : vatAmtM.confidence);
    addF('total', xTotal !== '' ? xTotal : (totalM.value ? parseNumberVN(totalM.value) : ''), xTotal !== '' ? 98 : totalM.confidence);
    addF('amountInWords', wordsM.value, wordsM.confidence);
    addF('paymentMethod', payMethodM.value, payMethodM.confidence);

    if (docTypeId === 'receipt' || docTypeId === 'payment') {
      const person = matchLine(text, [/(?:họ và tên người nộp tiền|người nộp tiền|người nhận tiền|họ tên)\s*[:\-]\s*(.+)/i], 76);
      const addr = matchLine(text, [/(?:địa chỉ)\s*[:\-]\s*(.+)/i], 72);
      const reason = matchLine(text, [/(?:lý do nộp|lý do chi|nội dung)\s*[:\-]\s*(.+)/i], 76);
      const preparer = matchLine(text, [/(?:người lập phiếu|người lập)\s*[:\-]\s*(.+)/i], 68);
      const approver = matchLine(text, [/(?:giám đốc|người duyệt|thủ trưởng)\s*[:\-]\s*(.+)/i], 68);
      addF('person', person.value, person.confidence);
      addF('address', addr.value, addr.confidence);
      addF('reason', reason.value, reason.confidence);
      addF('preparer', preparer.value, preparer.confidence);
      addF('approver', approver.value, approver.confidence);
    }

    if (docTypeId === 'bank_statement') {
      const bank = matchLine(text, [/(?:ngân hàng|bank)\s*[:\-]\s*(.+)/i], 80);
      const accNo = matchLine(text, [/(?:số tài khoản|account no|stk)\s*[:\-]?\s*([0-9]{6,22})/i], 82);
      const owner = matchLine(text, [/(?:chủ tài khoản|account name)\s*[:\-]\s*(.+)/i], 74);
      addF('bankName', bank.value, bank.confidence);
      addF('bankAccountNo', accNo.value, accNo.confidence);
      addF('bankOwner', owner.value, owner.confidence);
    }

    if (docTypeId === 'stock_in' || docTypeId === 'stock_out') {
      const wh = matchLine(text, [/(?:nhập tại kho|xuất tại kho|kho)\s*[:\-]\s*(.+)/i], 76);
      const deliverer = matchLine(text, [/(?:người giao hàng|người giao)\s*[:\-]\s*(.+)/i], 70);
      const receiver = matchLine(text, [/(?:người nhận hàng|người nhận)\s*[:\-]\s*(.+)/i], 70);
      addF('warehouse', wh.value, wh.confidence);
      addF('deliverer', deliverer.value, deliverer.confidence);
      addF('receiver', receiver.value, receiver.confidence);
    }

    const lineItems = (docTypeId === 'bank_statement') ? [] : extractLineItems(text);
    const bankTxs = (docTypeId === 'bank_statement') ? extractBankTransactions(text) : [];

    return { fields, lineItems, bankTxs };
  }

  function getFieldVal(rec, key) {
    const f = rec && rec.fields && rec.fields[key];
    if (!f) return '';
    return f.userValue !== null && f.userValue !== undefined ? String(f.userValue) : String(f.value || '');
  }


  function enrichRecordWithLibrary(rec) {
    if (!rec || typeof rec !== 'object') return rec;
    const lib = (typeof window !== 'undefined' && window.AuditProLibrary) ? window.AuditProLibrary : null;
    if (!lib) return rec;
    const q = [rec.docType || '', rec.desc || '', rec.sellerName || '', rec.paymentMethod || '', rec.vatRate ? ('VAT ' + rec.vatRate + '%') : ''].join(' ').trim();
    if (!q) return rec;
    try {
      if (typeof lib.searchLaws === 'function') {
        const lRows = lib.searchLaws(q, '');
        rec.legalRefs = (Array.isArray(lRows) ? lRows.slice(0, 2) : []).map((lw) => (lw.code || lw.title || '') + (lw.note ? ': ' + String(lw.note).slice(0, 120) : '')).filter(Boolean);
      }
      if (typeof lib.searchCases === 'function') {
        const cRes = lib.searchCases(q, '', 2);
        const cRows = (cRes && Array.isArray(cRes.rows)) ? cRes.rows : [];
        rec.matchedCases = cRows.map((c) => (c.title || c.name || '') + (c.checkpoints ? ' — ' + String(c.checkpoints).slice(0, 120) : '')).filter(Boolean);
      }
    } catch (e) {}
    return rec;
  }
