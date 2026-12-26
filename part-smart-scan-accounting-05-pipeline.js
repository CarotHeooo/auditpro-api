  // ==================== RECORD PIPELINE ====================
  const draftQueues=new WeakMap();
  function newScanRecord(title) {
    if(!store)loadStore();
    const record={
      id: uid('ssa'), profileId: currentProfileId(),
      title: title || 'Chứng từ quét mới',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: 'draft', // draft | pending | confirmed | posted
      step: 1,
      pages: [], // [{ id, originalDataUrl, processedDataUrl, width, height, corners, detectedMeta, filterMode, rotation, borderCutoff }]
      activePageIdx: 0,
      rawText: '',
      ocrEngine: 'local', // local | manual | gemini-opt-in
      docTypeId: 'other',
      docTypeName: 'Chứng từ kế toán khác',
      classification: null,
      fields: {},
      lineItems: [],
      bankTxs: [],
      quality: null,
      duplicates: [],
      suggestion: null,
      fileHash: '',
      dHash: '',
      versions: [],
      linkedVoucherId: '',
      linkedJournalId: ''
    };
    draftQueues.set(record,store);
    return record;
  }

  function reconcileHybridFields(localFields, aiFields) {
    const keys = [
      ['docNo', 'Số chứng từ'],
      ['docDate', 'Ngày chứng từ'],
      ['sellerMst', 'MST người bán'],
      ['subtotal', 'Tiền hàng'],
      ['vatAmount', 'Tiền thuế GTGT'],
      ['total', 'Tổng thanh toán']
    ];
    const diffs = [];
    for (const [k, label] of keys) {
      const lv = localFields && localFields[k] ? String(localFields[k].value || '').trim() : '';
      const av = aiFields && aiFields[k] ? String(aiFields[k].value || '').trim() : '';
      if (lv && av && lv.replace(/[\s.,]/g, '') !== av.replace(/[\s.,]/g, '')) {
        diffs.push({ key: k, label, localVal: lv, aiVal: av });
      }
    }
    return diffs;
  }

  function runAnalysisPipeline(rec, rawText, wordBoxes, engineName) {
    if(rec.batchSource && rec.linkedJournalId)return rec;
    const eng = engineName || rec.ocrEngine || 'manual';
    const textStr = String(rawText || '');
    if (eng === 'local-tesseract') rec.localOcrText = textStr;
    else if (eng === 'ai-vision') rec.aiOcrText = textStr;
    rec.rawText = textStr;
    rec.ocrEngine = eng;
    rec.step = 2;

    const cls = classifyDocument(rec.rawText);
    rec.classification = cls;
    if (cls.primary) {
      rec.docTypeId = cls.primary.id;
      rec.docTypeName = cls.primary.name;
    }

    rec.step = 3;
    const ext = extractStructuredData(rec.rawText, rec.docTypeId, wordBoxes || []);
    const _prevFields = rec.fields || {};
    const _mergedFields = {};
    const _allKeys = new Set([...Object.keys(ext.fields || {}), ...Object.keys(_prevFields)]);
    for (const k of _allKeys) {
      const nextF = (ext.fields && ext.fields[k]) || {};
      const prevF = _prevFields[k] || {};
      const hasManual = (prevF.userValue !== null && prevF.userValue !== undefined && String(prevF.userValue) !== '') || prevF.verified === true;
      _mergedFields[k] = Object.assign({}, nextF, {
        userValue: prevF.userValue !== undefined ? prevF.userValue : (nextF.userValue !== undefined ? nextF.userValue : null),
        verified: prevF.verified === true ? true : Boolean(nextF.verified),
        history: Array.isArray(prevF.history) ? prevF.history : (Array.isArray(nextF.history) ? nextF.history : []),
        value: hasManual ? (nextF.value !== undefined && nextF.value !== '' ? nextF.value : prevF.value) : (nextF.value !== undefined ? nextF.value : prevF.value)
      });
    }
    rec.fields = _mergedFields;
    rec.lineItems = ext.lineItems;
    rec.bankTxs = ext.bankTxs;

    // Đối chiếu OCR cục bộ ↔ AI Vision, KHÔNG âm thầm ghi đè số liệu gốc
    if (rec.localOcrText && rec.aiOcrText && rec.localOcrText.trim() && rec.aiOcrText.trim()) {
      const localExt = extractStructuredData(rec.localOcrText, rec.docTypeId, []);
      const aiExt = extractStructuredData(rec.aiOcrText, rec.docTypeId, []);
      rec.hybridDiff = reconcileHybridFields(localExt.fields, aiExt.fields);
    } else {
      rec.hybridDiff = [];
    }

    prepareCase(rec);
    rec.step = 4;
    rec.duplicates = deferScanSave ? [] : detectDuplicates(rec, store ? store.records : []);
    rec.step = 5;
    rec.quality = validateOcrQuality(rec);
    rec.step = 6;
    rec.suggestion = caseSuggestion(rec,suggestAccountingEntry(rec));
    rec.status = 'pending';
    rec.updatedAt = new Date().toISOString();
    rec.versions.push({ ts: rec.updatedAt, note: `Phân tích OCR (${rec.ocrEngine}) — ${rec.docTypeName}` });
    saveStore();
    logAudit('analyze', rec.id, `${rec.docTypeName} | score=${rec.quality.score} | dup=${rec.duplicates.length}`);
    return rec;
  }

  async function processImageFileToPage(fileOrDataUrl) {
    const dataUrl = typeof fileOrDataUrl === 'string'
      ? fileOrDataUrl
      : await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Không đọc được ảnh.'));
          reader.readAsDataURL(fileOrDataUrl);
        });

    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Ảnh không hợp lệ.'));
      el.src = dataUrl;
    });

    const maxSide = 1400;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (w > maxSide || h > maxSide) {
      const sc = maxSide / Math.max(w, h);
      w = Math.round(w * sc);
      h = Math.round(h * sc);
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);

    // Preserve immutable original snapshot (downscaled cleanly if huge)
    const originalDataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const imgData = ctx.getImageData(0, 0, w, h);
    const dHash = computeDHashFromImageData(imgData.data, w, h);
    const detectedMeta = store.settings.autoEdgeDetect
      ? detectDocumentCorners(imgData)
      : { detected: false, confidence: 0, corners: [{ x: 0.04, y: 0.04 }, { x: 0.96, y: 0.04 }, { x: 0.96, y: 0.96 }, { x: 0.04, y: 0.96 }], reason: 'Tắt tự nhận diện mép.' };

    const filterMode = store.settings.defaultFilter || 'document';
    const warped = warpPerspective(canvas, detectedMeta.corners, filterMode, 0);
    const wCtx = warped.getContext('2d');
    const borderCutoff = checkBorderCutoff(wCtx.getImageData(0, 0, warped.width, warped.height));
    const processedDataUrl = warped.toDataURL('image/jpeg', 0.84);
    const fileHash = await sha256Hex(originalDataUrl);

    return {
      id: uid('pg'),
      originalDataUrl,
      processedDataUrl,
      width: warped.width,
      height: warped.height,
      origWidth: w,
      origHeight: h,
      corners: detectedMeta.corners.map((c) => ({ x: c.x, y: c.y })),
      detectedMeta,
      filterMode,
      rotation: 0,
      borderCutoff,
      fileHash,
      dHash
    };
  }

  async function runLocalTesseract(dataUrl) {
    if (!global.Tesseract || typeof global.Tesseract.recognize !== 'function') {
      return { ok: false, error: 'Chưa nạp Tesseract.js trên thiết bị. Bạn có thể dán văn bản OCR hoặc bấm ✨ AI Vision.' };
    }
    let timer;
    try {
      const timeoutPromise = new Promise((_, reject) =>
        timer=setTimeout(() => reject(new Error('OCR cục bộ quá thời gian (60s) — thử chụp rõ hơn hoặc dùng ✨ AI Vision.')), 60000)
      );
      const res = await Promise.race([global.Tesseract.recognize(dataUrl, 'vie+eng'), timeoutPromise]);
      const text = (res && res.data && res.data.text) || '';
      const words = (res && res.data && res.data.words) || [];
      const wordBoxes = words.slice(0, 250).map((w) => ({
        text: w.text || '',
        confidence: Math.round(w.confidence || 0),
        bbox: w.bbox || null
      }));
      const avgConf = words.length
        ? Math.round(words.reduce((sum, w) => sum + (Number(w.confidence) || 0), 0) / words.length)
        : (res && res.data && typeof res.data.confidence === 'number' ? Math.round(res.data.confidence) : 0);
      const rotateHint = avgConf > 0 && avgConf < 50 ? 'Độ tin cậy OCR cục bộ thấp (<50%) — thử xoay 90°/180° hoặc bấm ✨ AI Vision.' : '';
      return { ok: true, text, wordBoxes, confidence: avgConf, rotateHint, engine: 'local-tesseract' };
    } catch (e) {
      return { ok: false, error: (e && e.message) ? e.message : 'Lỗi chạy OCR cục bộ.' };
    } finally {clearTimeout(timer);}
  }

  async function readScanPage(pg,pi) {
    const primary=pg.processedDataUrl||pg.originalDataUrl;
    const first=await runLocalTesseract(primary);
    const mapBoxes=result=>({...result,wordBoxes:(result.wordBoxes||[]).map(w=>({...w,pageIndex:pi}))});
    if(first.ok&&first.text?.trim()&&first.confidence>=60)return mapBoxes(first);
    if(!pg.originalDataUrl||primary===pg.originalDataUrl||!global.Tesseract||!first.ok)return mapBoxes(first);
    const second=await runLocalTesseract(pg.originalDataUrl);
    if(!second.ok||!second.text?.trim())return mapBoxes(first);
    // Never project original coordinates onto a dewarped image.
    const numbers=text=>String(text||'').match(/[0-9]+/g)?.join('|')||'';
    const conflict=!!numbers(first.text)&&numbers(first.text)!==numbers(second.text);
    const chosen=second.confidence>first.confidence?{...second,wordBoxes:[]}:mapBoxes(first);
    return {...chosen,conflict};
  }

  function confirmAndPostToAccounting(rec, opts) {
    if (!rec) return { ok: false, error: 'Không có bản ghi scan.' };
    if(['viewer','readonly','read_only'].includes(global.getCloudSession?.()?.user?.role))
      return {ok:false,error:'Tài khoản chỉ có quyền xem.'};
    if(store&&!store.records.includes(rec)&&draftQueues.get(rec)!==store)return {ok:false,error:'Phiên Smart Scan đã thay đổi. Mở lại hồ sơ.'};
    if (rec.batchSource && opts!==canPostCase) return {ok:false,error:'CẦN XÁC NHẬN · Đối chiếu hồ sơ trước khi ghi sổ.'};
    if (rec.profileId && rec.profileId!==currentProfileId())return {ok:false,error:'Khác công ty.'};
    if (uncertainFields(rec).length)return {ok:false,error:'CẦN XÁC NHẬN · Kiểm tra các trường OCR có độ tin cậy thấp.'};
    if (rec.ocrUncertain)return {ok:false,error:'CẦN XÁC NHẬN · OCR thiếu trang, độ tin cậy thấp hoặc các lần đọc khác số. Quét lại bản rõ.'};
    if (rec.linkedJournalId) {
      return { ok: false, error: 'Chứng từ này đã được ghi sổ rồi — chặn ghi trùng.' };
    }
    const accApi = global.AccountingPro;
    if (!accApi || !accApi.addVoucher || !accApi.postJournalEntry) {
      return { ok: false, error: 'Accounting Pro chưa sẵn sàng.' };
    }
    // Cổng chất lượng: còn kiểm tra FAIL thì không ghi sổ (không tự bịa số/ngày chứng từ)
    rec.quality = validateOcrQuality(rec);
    const failChecks = (rec.quality.checks || []).filter((c) => c.status === 'fail');
    if (failChecks.length) {
      return { ok: false, error: 'Chưa ghi sổ — còn kiểm tra FAIL: ' + failChecks.map((c) => c.name + ': ' + c.msg).join(' '), errors: failChecks.map((c) => c.msg) };
    }
    if (rec.needsUserConfirmation) {
      return { ok: false, error: 'Chưa ghi sổ — chứng từ còn cần người dùng xác nhận hướng mua/bán hoặc loại chứng từ.' };
    }
    // MEDIUM-01: Luôn tính lại trùng ngay trước khi ghi sổ (không dựa vào rec.duplicates cũ)
    rec.duplicates = detectDuplicates(rec);
    // AI-02 + MEDIUM-02: Chặn trùng cứng; cho phép bỏ qua chỉ khi truyền opts.allowDuplicate kèm lý do bắt buộc & ghi audit log
    const _hardDups = (rec.duplicates || []).filter((d) => d && d.severity !== 'soft');
    if (_hardDups.length > 0) {
      const _allowDup = typeof opts === 'object' && opts && opts.allowDuplicate === true;
      const _dupReason = _allowDup ? String(opts.duplicateReason || opts.reason || '').trim() : '';
      if (!_allowDup) {
        return { ok: false, error: 'Chưa ghi sổ — phát hiện nghi trùng chứng từ (cùng file/số HĐ/mã tra cứu). Vui lòng kiểm tra hoặc xác nhận bỏ qua kèm lý do.' };
      }
      if (!_dupReason) {
        return { ok: false, error: 'Chưa ghi sổ — bắt buộc nhập lý do khi bỏ qua cảnh báo trùng chứng từ.' };
      }
      logAudit('bypass_duplicate', rec.id, 'Bỏ qua trùng cứng (' + _hardDups.length + '): ' + _dupReason);
    }
    if (!getFieldVal(rec, 'docNo') || !getFieldVal(rec, 'docDate')) {
      return { ok: false, error: 'Chưa ghi sổ — thiếu số chứng từ hoặc ngày chứng từ, app không tự điền thay.' };
    }
    // Luôn tính lại gợi ý theo trường người dùng đã sửa (không dùng gợi ý cũ)
    rec.suggestion = caseSuggestion(rec,suggestAccountingEntry(rec));
    const total = parseNumberVN(getFieldVal(rec, 'total')) || rec.suggestion.totalAmount || 0;
    if (!Number.isFinite(total) || total <= 0) {
      return { ok: false, error: 'Chưa ghi sổ — tổng tiền phải lớn hơn 0.' };
    }
    if (rec.docTypeId === 'bank_statement' && (!Array.isArray(rec.transactions) || rec.transactions.length === 0)) {
      return { ok: false, error: 'Chưa ghi sổ — sao kê ngân hàng chưa có dòng giao dịch hợp lệ.' };
    }
    const vatRate = parseNumberVN(getFieldVal(rec, 'vatRate')) || 0;
    const docDate = getFieldVal(rec, 'docDate');
    const docNo = getFieldVal(rec, 'docNo');
    const dt = DOC_TYPES.find((d) => d.id === rec.docTypeId) || DOC_TYPES[DOC_TYPES.length - 1];
    const jeLines = rec.suggestion.lines.map((ln) => ({
      account: ln.account,
      debit: ln.side === 'Nợ' ? ln.amount : 0,
      credit: ln.side === 'Có' ? ln.amount : 0
    }));

    // Tiền kiểm bút toán TRƯỚC khi lưu chứng từ: lỗi cân/TK/ngày thì không lưu gì cả
    let periodOnlyBlock = false;
    if (accApi.validateJournalEntry) {
      const pre = accApi.validateJournalEntry({ date: docDate, desc: rec.suggestion.description, lines: jeLines });
      if (!pre.ok) {
        periodOnlyBlock = pre.errors.every((e) => e.includes('ĐÃ KHÓA') || e.includes('nằm ngoài kỳ'));
        if (!periodOnlyBlock) {
          return { ok: false, error: 'Chưa ghi sổ — cần sửa trước: ' + pre.errors.join(' '), errors: pre.errors };
        }
      }
    }

    if(!scanIsCurrent()||store?.recoveryNotice||!accApi.postScanVoucher)
      return {ok:false,error:'Tải lại Smart Scan và kiểm tra dữ liệu trước khi ghi.'};
    const input={
      type: dt.voucherType,
      docNo,
      docDate,
      postDate: docDate,
      party: rec.suggestion.party || 'Chưa rõ đối tượng',
      amount: total,
      vatRate,
      debitAcc: rec.suggestion.debitAccount,
      creditAcc: rec.suggestion.creditAccount,
      desc: rec.suggestion.description,
      sellerMst: getFieldVal(rec, 'sellerMst') || '', buyerMst: getFieldVal(rec, 'buyerMst') || '',
      series: getFieldVal(rec, 'series') || '', paymentMethod: getFieldVal(rec, 'paymentMethod') || '',
      amountExVat: parseNumberVN(getFieldVal(rec, 'subtotal')) || undefined,
      vatAmount: parseNumberVN(getFieldVal(rec, 'vatAmount')) || undefined,
      enteredBy: global.getCloudSession?.()?.user?.username || 'Smart Scan Accounting',
      sourceRef: 'smartscan:' + rec.id,
      attachment: (rec.pages || []).length ? `${rec.pages.length} trang scan (bản gốc bảo toàn)` : ''
    };
    const jRes=periodOnlyBlock ? accApi.addVoucher(input) : accApi.postScanVoucher(input,{
      date:docDate,desc:rec.suggestion.description,lines:jeLines,
          idempotencyKey: 'smartscan:' + ([getFieldVal(rec,'sellerMst'), getFieldVal(rec,'series'), docNo, docDate, total].map((x)=>String(x||'').trim().toLowerCase()).filter(Boolean).join('|') || rec.id),
    });
    if(!jRes.ok)return {ok:false,error:(jRes.errors||[]).join(' ')||'Không lưu được chứng từ.'};
    rec.linkedVoucherId=jRes.voucher.id;
    rec.linkedJournalId=jRes.entry?.id||'';
    rec.step=periodOnlyBlock?9:10;
    rec.status=periodOnlyBlock?'confirmed':'posted';
    rec.updatedAt = new Date().toISOString();
    if (!Array.isArray(rec.versions)) rec.versions = [];
    const journalError = periodOnlyBlock?'Ngày ngoài kỳ, chưa ghi sổ.':'';
    rec.versions.push({ ts: rec.updatedAt, note: rec.status === 'posted' ? 'Đã xác nhận, lưu kho chứng từ & ghi sổ' : `Đã lưu kho chứng từ (chưa ghi sổ: ${journalError || 'kiểm tra kỳ/TK'})` });
    if (!store) loadStore();
    const saved = logAudit('confirm_post', rec.id, `voucher=${rec.linkedVoucherId} journal=${rec.linkedJournalId || ''}`);
    return { ok: true, status: rec.status, journalOk: !!jRes.entry, journalError: journalError || '', storeSaved: saved };
  }

  // ==================== AUDITPRO SCANNER BRIDGE ====================
  function openExistingAuditProCamera() {
    if (typeof global.switchTab === 'function') global.switchTab('scan');
    if (typeof global.switchScanTab === 'function') global.switchScanTab('capture');
    if (typeof global.toggleLiveCamera === 'function') {
      setTimeout(() => { try { global.toggleLiveCamera(); } catch (e) { /* user can tap camera button */ } }, 120);
    }
  }

  async function importFromAuditProQueue() {
    const q = global.APP && Array.isArray(global.APP.scanPages) ? global.APP.scanPages : [];
    if (!q.length) {
      statusMessage = 'Hàng đợi camera AuditPro đang trống. Hãy chụp ảnh hoặc chọn "Tải từ thiết bị".';
      render();
      return;
    }
    const rec = ensureActiveRecord();
    const pages=[];
    for(const dataUrl of q) pages.push(await processImageFileToPage(dataUrl));
    await ingestPhotos(pages,rec);
  }

  function ensureActiveRecord() {
    if (!store) loadStore();
    let rec = store.records.find((r) => r.id === activeRecordId && (!r.profileId || r.profileId===currentProfileId()));
    if (!rec) {
      rec = newScanRecord('Chứng từ #' + (store.records.length + 1));
      store.records.unshift(rec);
      activeRecordId = rec.id;
      saveStore();
    }
    return rec;
  }

