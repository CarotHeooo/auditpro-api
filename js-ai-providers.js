

    /* ============================================================
     * AuditPro v4.1 — Multi-API AI Pool & Automatic Failover
     * Keys stored ONLY in localStorage (auditpro_ai_pool_v1), NEVER exported/logged
     * ============================================================ */
    const LS_AI_POOL = 'auditpro_ai_pool_v1';
    const POOL_DEFAULT_MODELS = {
      gemini: 'gemini-3.8-flash',
      groq: 'openai/gpt-oss-120b',
      openrouter: 'meta-llama/llama-3.3-70b-instruct:free',
      anthropic: 'claude-haiku-4-5-20251001',
      openai: 'gpt-4o-mini'
    };

    (function _migrateLegacyAiPool() {
      try {
        const legacy = localStorage.getItem(LS_AI_POOL);
        if (legacy) {
          sessionStorage.setItem(LS_AI_POOL, legacy);
          localStorage.removeItem(LS_AI_POOL);
        }
      } catch (e) {}
    })();
    function getAiPool() {
      try { return JSON.parse(sessionStorage.getItem(LS_AI_POOL) || '[]'); } catch (e) { return []; }
    }
    function saveAiPool(pool) {
      try {
        localStorage.removeItem(LS_AI_POOL); // Khong luu plaintext pool trong localStorage
        sessionStorage.setItem(LS_AI_POOL, JSON.stringify(pool));
      } catch (e) {}
      if (typeof renderAiPoolList === 'function') renderAiPoolList();
    }
    function onPoolProviderChange() {
      const pv = document.getElementById('poolProvider').value;
      document.getElementById('poolModel').value = POOL_DEFAULT_MODELS[pv] || '';
    }
    function addPoolKey() {
      const provider = document.getElementById('poolProvider').value;
      const model = document.getElementById('poolModel').value.trim() || POOL_DEFAULT_MODELS[provider];
      const key = document.getElementById('poolApiKey').value.trim();
      if (!key) return toast('Vui lòng dán API key dự phòng', 'warn');
      const pool = getAiPool();
      pool.push({ id: uid('ak'), provider, model, key });
      saveAiPool(pool);
      document.getElementById('poolApiKey').value = '';
      toast(`Đã thêm API dự phòng (${provider} / ${model})`, 'success');
    }
    function removePoolKey(id) {
      saveAiPool(getAiPool().filter((x) => x.id !== id));
      toast('Đã xóa API dự phòng', 'info');
    }
    function renderAiPoolList() {
      const box = document.getElementById('aiPoolList');
      if (!box) return;
      const pool = getAiPool();
      if (!pool.length) {
        box.innerHTML = '<div class="text-xs text-muted">Chưa có API dự phòng. Có thể thêm key Groq, OpenRouter, Claude, OpenAI hoặc Gemini khác.</div>';
        return;
      }
      box.innerHTML = pool.map((it, idx) => `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 10px; border:1px solid var(--border); border-radius:10px; background:var(--surface-2);">
          <div style="min-width:0;">
            <strong class="text-xs">#${idx+1} • ${esc(it.provider.toUpperCase())}</strong>
            <div class="text-xs text-muted mono" style="overflow:hidden; text-overflow:ellipsis;">${esc(it.model)} • ••••${esc(it.key.slice(-4))}</div>
          </div>
          <button class="btn-danger-soft btn-sm" data-ap-act="removePoolKey" data-ap-a="${esc(it.id)}">Xóa</button>
        </div>`).join('');
    }

    async function callSingleProvider({ provider, model, apiKey, system, userText, imagesBase64 = [], timeoutMs = 40000 }) {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        if (provider === 'anthropic') {
          const content = [];
          imagesBase64.forEach((d) => {
            const m = d.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
            if (m) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
          });
          content.push({ type: 'text', text: userText });
          const res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST', signal: ctrl.signal,
            headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
            body: JSON.stringify({ model, max_tokens: 8192, temperature: 0.2, system, messages: [{ role: 'user', content }] })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) { const e = new Error((data.error && data.error.message) || `Lỗi Anthropic (${res.status})`); e.status = res.status; throw e; }
          const _txt=(data.content || []).map((c) => c.text || '').join('\n'); if(!_txt.trim()) throw new Error('AI trả về rỗng'); return _txt;
        }
        if (provider === 'gemini') {
          const parts = [{ text: system + '\n\n' + userText }];
          imagesBase64.forEach((d) => {
            const m = d.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
            if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
          });
          const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
            method: 'POST', signal: ctrl.signal,
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.2, maxOutputTokens: 8192 } })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) { const e = new Error((data.error && data.error.message) || `Lỗi Gemini (${res.status})`); e.status = res.status; throw e; }
          const _gTxt = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts || []).filter((x) => x && !x.thought && x.text).map((x) => x.text).join('\n').trim(); if (!_gTxt) throw new Error('AI trả về rỗng'); return _gTxt;
        }
        if (!['openai','groq','openrouter'].includes(provider)) throw new Error('Nhà cung cấp AI không hợp lệ: ' + provider + ' — không gửi API key đi nơi khác.');
        // OpenAI, Groq, OpenRouter (OpenAI-compatible endpoint)
        const endpoint = provider === 'groq'
          ? 'https://api.groq.com/openai/v1/chat/completions'
          : provider === 'openrouter'
          ? 'https://openrouter.ai/api/v1/chat/completions'
          : 'https://api.openai.com/v1/chat/completions';
        if (imagesBase64.length && provider !== 'openai') {
          throw new Error(`Nhà cung cấp ${provider} cục bộ chưa hỗ trợ đọc ảnh (vision) — từ chối gửi kiểu text-only để tránh bịa dữ liệu chứng từ.`);
        }
        const userContent = imagesBase64.length && provider === 'openai'
          ? [{ type: 'text', text: userText }, ...imagesBase64.map((url) => ({ type: 'image_url', image_url: { url } }))]
          : userText;
        const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` };
        const res = await fetch(endpoint, {
          method: 'POST', signal: ctrl.signal, headers,
          body: JSON.stringify({ model, temperature: 0.2, messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }], max_tokens: 8192 })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { const e = new Error((data.error && data.error.message) || `Lỗi ${provider} (${res.status})`); e.status = res.status; throw e; }
        const _txt2=data.choices && data.choices[0] ? data.choices[0].message.content : ''; if(!String(_txt2||'').trim()) throw new Error('AI trả về rỗng'); return _txt2;
      } catch (err) {
        if (err.name === 'AbortError') { const e = new Error(`Quá thời gian chờ (${provider}, ${Math.ceil(timeoutMs/1000)}s).`); e.status = 504; throw e; }
        throw err;
      } finally { clearTimeout(tid); }
    }

    if (typeof window !== 'undefined') window.callSingleProvider = callSingleProvider;

    function confirmAiDataSend(userText, providerName, imageCount) {
      const consentUser=typeof getCloudSession==='function'?getCloudSession()?.user:null;
      const consentScope=JSON.stringify([consentUser?.id||consentUser?.username||'local',window.AccountingPro?.getActiveWorkspaceId?.()||'default']);
      const consentKey = 'auditpro_ai_consent_' + consentScope + '_' + String(providerName || 'default').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
      return new Promise((resolve) => {
        try {
          if (sessionStorage.getItem(consentKey) === '1') return resolve(true);
        } catch (e) {}
        const txt = String(userText || '');
        const hasSensitive = /\[(?:EMAIL|MST|CCCD|SDT|TK)_\d+\]|\b\d{10,12}\b|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(txt);
        const hasKeyLeak = typeof detectPromptInjection === 'function' && detectPromptInjection(txt).hits.some((h) => h.includes('API key'));
        if (hasKeyLeak) {
          toast('Cảnh báo bảo mật: phát hiện chuỗi giống API key trong nội dung gửi AI.', 'error');
        }
        // AP-13: Mọi nội dung gửi ra AI đều cần xác nhận theo từng nhà cung cấp (không chỉ dựa regex PII)
        if (!txt.trim() && !imageCount && !hasKeyLeak) return resolve(true);
        if (typeof document === 'undefined' || !document.body) return resolve(true);

        const existing = document.getElementById('aiConsentModal');
        if (existing) existing.remove();
        const modal = document.createElement('div');
        modal.id = 'aiConsentModal';
        modal.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.68);display:flex;align-items:center;justify-content:center;padding:16px;';
        const preview = txt.slice(0, 320) + (txt.length > 320 ? '…' : '');
        const pLabel = typeof _aiProviderLabel === 'function' ? _aiProviderLabel(providerName) : (providerName || 'AI');
        modal.innerHTML = `<div style="background:#111c30;color:#e2e8f0;border:1px solid rgba(148,163,184,0.28);border-radius:14px;max-width:460px;width:100%;padding:18px;box-shadow:0 20px 45px rgba(0,0,0,.55);font-family:system-ui,sans-serif">
          <h3 style="margin:0 0 8px;font-size:16px;color:#93c5fd">Xác nhận gửi dữ liệu tới ${esc(pLabel)}</h3>
          <p style="margin:0 0 10px;font-size:13px;color:#cbd5e1;line-height:1.45">
            ${hasKeyLeak ? '<strong style="color:#93c5fd">Cảnh báo bảo mật: phát hiện chuỗi giống API key trong văn bản!</strong><br>' : ''}
            Nội dung sắp gửi có ${imageCount ? `<strong>${imageCount} ảnh đính kèm</strong>` : ''}${imageCount && hasSensitive ? ' và ' : ''}${hasSensitive ? 'dữ liệu đã che/nhạy cảm' : ''}. Hãy kiểm tra trước khi gửi ra ngoài thiết bị.
          </p>
          <pre style="margin:0 0 12px;background:#070d18;color:#cbd5e1;border:1px solid rgba(148,163,184,0.22);border-radius:8px;padding:8px 10px;font-size:11px;white-space:pre-wrap;word-break:break-word;max-height:140px;overflow:auto">${esc(preview || '(Chỉ gửi hình ảnh)')}</pre>
          <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:#cbd5e1;margin-bottom:14px;cursor:pointer">
            <input type="checkbox" id="aiConsentRemember" style="width:16px;height:16px"> Không hỏi lại trong phiên làm việc này
          </label>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button type="button" id="aiConsentCancel" style="padding:8px 14px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:#16243d;color:#cbd5e1;font-weight:600;cursor:pointer;min-height:40px">Hủy</button>
            <button type="button" id="aiConsentOk" style="padding:8px 14px;border-radius:8px;border:0;background:#264875;color:#f1f5f9;font-weight:600;cursor:pointer;min-height:40px">Xác nhận gửi</button>
          </div>
        </div>`;
        document.body.appendChild(modal);
        const cleanup = (val) => { modal.remove(); resolve(val); };
        modal.querySelector('#aiConsentCancel').onclick = () => cleanup(false);
        modal.querySelector('#aiConsentOk').onclick = () => {
          const chk = modal.querySelector('#aiConsentRemember');
          if (chk && chk.checked) {
            try { sessionStorage.setItem(consentKey, '1'); } catch (e) {}
          }
          cleanup(true);
        };
      });
    }

    // Upgrade callAI to walk primary + backup pool automatically on failure/overload
    // Bộ chuyển đổi Markdown đơn giản & an toàn (XSS-escaped) cho phản hồi AI trên màn hình iPhone
    function renderSimpleAiMarkdown(raw) {
      const safe = esc(String(raw || ''));
      const lines = safe.split(/\r?\n/);
      const out = [];
      let inList = false;
      const inlineFmt = (s) => s
        .replace(/\*\*([^\*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[\s(>])\*([^\*\n]+)\*(?=[\s).,;:<]|$)/g, '$1<em>$2</em>');
      const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) { closeList(); out.push('<div style="height:6px"></div>'); continue; }
        if (/^---+$/.test(line)) { closeList(); continue; }
        // Skip markdown table separator rows
        if (/^\|?[\s:\-]+\|[\s\-:|]+$/.test(line)) continue;
        // Table row -> compact mobile card line
        if (line.startsWith('|') && line.endsWith('|')) {
          closeList();
          const cells = line.slice(1, -1).split('|').map((c) => inlineFmt(c.trim())).filter((c) => c !== '');
          out.push(`<div style="padding:5px 8px;margin:3px 0;background:rgba(148,163,184,0.12);border-radius:6px;font-size:12px;line-height:1.45">${cells.join(' · ')}</div>`);
          continue;
        }
        if (line.startsWith('### ')) { closeList(); out.push(`<div style="font-weight:700;font-size:13px;margin:10px 0 4px;color:inherit">${inlineFmt(line.slice(4))}</div>`); continue; }
        if (line.startsWith('## ')) { closeList(); out.push(`<div style="font-weight:700;font-size:14px;margin:12px 0 5px;color:#93c5fd">${inlineFmt(line.slice(3))}</div>`); continue; }
        if (line.startsWith('# ')) { closeList(); out.push(`<div style="font-weight:700;font-size:15px;margin:12px 0 6px;color:#93c5fd">${inlineFmt(line.slice(2))}</div>`); continue; }
        if (line.startsWith('&gt; ')) {
          closeList();
          out.push(`<div style="border-left:3px solid #60a5fa;padding:6px 10px;margin:8px 0;background:rgba(59,130,246,0.12);border-radius:0 6px 6px 0;font-size:12.5px;line-height:1.45">${inlineFmt(line.slice(5))}</div>`);
          continue;
        }
        if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
          if (!inList) { out.push('<ul style="margin:4px 0 6px 18px;padding:0;line-height:1.5">'); inList = true; }
          const item = line.replace(/^([-*]|\d+\.)\s+/, '');
          out.push(`<li style="margin:3px 0">${inlineFmt(item)}</li>`);
          continue;
        }
        closeList();
        out.push(`<p style="margin:4px 0;line-height:1.5">${inlineFmt(line)}</p>`);
      }
      closeList();
      return out.join('');
    }

    callAI = async function({ system, userText, imagesBase64 = [] }) {
      const viRule = 'BẮT BUỘC NGÔN NGỮ: Trả lời 100% bằng tiếng Việt có dấu (không dùng tiếng Anh cho tiêu đề, nhãn, nhận định hay kết luận; chỉ giữ nguyên mã chứng từ, số hiệu và tên riêng gốc).';
      const enforcedSystem = String(system || '').includes('100% bằng tiếng Việt')
        ? String(system || '')
        : `${viRule}\n${String(system || '')}`;
      const cloudSession = (typeof getCloudSession === 'function') ? getCloudSession() : null;
      const cloudCfg = (typeof getCloudSyncConfig === 'function') ? getCloudSyncConfig() : { url: '' };
      const canUseCloudAi = Boolean(cloudSession && cloudSession.token && cloudCfg && cloudCfg.url && typeof cloudApiFetch === 'function');

      const candidates = [];
      const primaryKey = getApiKey();
      const primaryModel = getEffectiveModel();
      if (primaryKey && primaryModel) {
        candidates.push({ provider: APP.prefs.provider, model: primaryModel, apiKey: primaryKey, label: `${APP.prefs.provider}/${primaryModel}` });
      }
      if (APP.prefs.provider === 'gemini' && primaryKey && primaryModel !== 'gemini-3.8-flash') {
        candidates.push({ provider: 'gemini', model: 'gemini-3.8-flash', apiKey: primaryKey, label: 'gemini/gemini-3.8-flash' });
      }
      getAiPool().forEach((it, i) => {
        if (it.key && it.model) candidates.push({ provider: it.provider, model: it.model, apiKey: it.key, label: `dự phòng #${i+1} (${it.provider})` });
      });

      if (!canUseCloudAi && !candidates.length) {
        throw new Error('Chưa đăng nhập Cloudflare (dùng AI dùng chung) và chưa nhập API Key cục bộ.');
      }

      // BUG-SEC-04: Xác nhận trước khi gửi dữ liệu nhạy cảm / ảnh ra ngoài API AI (1 lần / phiên)
      if (typeof confirmAiDataSend === 'function') {
        const targetLabel = canUseCloudAi ? 'Cloudflare AI' : candidates[0].provider;
        const okToSend = await confirmAiDataSend(userText, targetLabel, imagesBase64.length);
        if (!okToSend) throw new Error('Đã hủy gửi dữ liệu tới AI theo lựa chọn của người dùng.');
      }

      let lastErr = null;
      // v9.73: Ưu tiên dùng API Key AI gắn sẵn trên Cloudflare Worker khi người dùng đã đăng nhập
      if (canUseCloudAi) {
        try {
          const imgs = Array.isArray(imagesBase64) ? imagesBase64 : [];
          const CLOUD_AI_BATCH_SIZE = 4;
          const BATCH_STORE_KEY = 'auditpro_ai_batch_progress_v1';
          if (imgs.length <= CLOUD_AI_BATCH_SIZE) {
            const cloudRes = await cloudApiFetch('/api/ai/chat', {
              method: 'POST',
              timeoutMs: 45000,
              body: JSON.stringify({
                provider: APP.prefs.provider || '',
                model: '',
                system: enforcedSystem,
                userText,
                imagesBase64: imgs
              })
            });
            if (cloudRes && cloudRes.ok && typeof cloudRes.text === 'string' && cloudRes.text.trim()) {
              APP._activeAiProvider = `cloud:${cloudRes.provider || 'ai'}`; APP._activeAiModel = cloudRes.model || ''; APP._activeAiFallback = Boolean(cloudRes.fallback_used);
              if (typeof updateHeaderStatus === 'function') updateHeaderStatus();
              return cloudRes.text;
            }
            throw new Error('Cloud AI trả về nội dung rỗng.');
          }
          // v10.31: Chia lô tự động + lưu tiến độ từng lô khi gửi > 4 ảnh (không cắt bỏ trang)
          const totalBatches = Math.ceil(imgs.length / CLOUD_AI_BATCH_SIZE);
          const firstSig = String(imgs[0] || '').slice(0, 32);
          const lastSig = String(imgs[imgs.length - 1] || '').slice(-32);
          const jobKey = `${imgs.length}|${firstSig}|${lastSig}|${String(userText || '').slice(0, 48)}`;
          let saved = null;
          try {
            const raw = localStorage.getItem(BATCH_STORE_KEY);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed && parsed.jobKey === jobKey && Array.isArray(parsed.results)) saved = parsed;
            }
          } catch (_) { saved = null; }
          const results = saved ? saved.results.slice(0, totalBatches) : new Array(totalBatches).fill(null);
          const startBatch = saved ? results.findIndex((r) => !r) : 0;
          const firstPending = startBatch === -1 ? totalBatches : startBatch;
          for (let b = firstPending; b < totalBatches; b++) {
            const fromIdx = b * CLOUD_AI_BATCH_SIZE;
            const toIdx = Math.min(fromIdx + CLOUD_AI_BATCH_SIZE, imgs.length);
            const slice = imgs.slice(fromIdx, toIdx);
            if (typeof toast === 'function') {
              toast(`Đang quét lô ${b + 1}/${totalBatches} (trang ${fromIdx + 1}–${toIdx})...`, 'info');
            }
            const batchPrompt = `[Lô ${b + 1}/${totalBatches} — Trang ${fromIdx + 1} đến ${toIdx} / tổng ${imgs.length} trang]\n${userText}`;
            try {
              const cloudRes = await cloudApiFetch('/api/ai/chat', {
                method: 'POST',
                timeoutMs: 60000,
                body: JSON.stringify({
                  provider: APP.prefs.provider || '',
                  model: '',
                  system: enforcedSystem,
                  userText: batchPrompt,
                  imagesBase64: slice
                })
              });
              if (cloudRes && cloudRes.ok && typeof cloudRes.text === 'string' && cloudRes.text.trim()) {
                results[b] = `[Trang ${fromIdx + 1}–${toIdx}]\n${cloudRes.text.trim()}`;
                APP._activeAiProvider = `cloud:${cloudRes.provider || 'ai'}`; APP._activeAiModel = cloudRes.model || ''; APP._activeAiFallback = Boolean(cloudRes.fallback_used);
                try {
                  localStorage.setItem(BATCH_STORE_KEY, JSON.stringify({
                    jobKey, totalPages: imgs.length, totalBatches,
                    doneBatches: results.filter(Boolean).length, results, updatedAt: Date.now()
                  }));
                } catch (_) {}
              } else {
                throw new Error(`Cloud AI trả về nội dung rỗng ở lô ${b + 1}/${totalBatches}.`);
              }
            } catch (batchErr) {
              try {
                localStorage.setItem(BATCH_STORE_KEY, JSON.stringify({
                  jobKey, totalPages: imgs.length, totalBatches,
                  doneBatches: results.filter(Boolean).length, results, failedBatch: b + 1, updatedAt: Date.now()
                }));
              } catch (_) {}
              throw new Error(`Dừng tại lô ${b + 1}/${totalBatches} (đã lưu ${results.filter(Boolean).length}/${totalBatches} lô để tiếp tục): ${batchErr.message || batchErr}`);
            }
          }
          try { localStorage.removeItem(BATCH_STORE_KEY); } catch (_) {}
          if (typeof updateHeaderStatus === 'function') updateHeaderStatus();
          return results.filter(Boolean).join('\n\n---\n\n');
        } catch (err) {
          lastErr = err;
          // AP-14: Không tự động chuyển dữ liệu sang nhà cung cấp dự phòng khác khi chưa bật allowAiFallback
          const allowFallback = !!(APP.prefs && APP.prefs.allowAiFallback === true);
          if (!candidates.length || !allowFallback) throw err;
        }
      }
      const primaryProvider = candidates[0] ? candidates[0].provider : '';
      const allowCrossProvider = !!(APP.prefs && APP.prefs.allowAiFallback === true);
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (i > 0 && c.provider !== primaryProvider && !allowCrossProvider) {
          continue;
        }
        try {
          if (i > 0) toast(`Đang chuyển sang ${c.label}...`, 'warn');
          const out = await callSingleProvider({ ...c, system: enforcedSystem, userText, imagesBase64 });
          if (!out || !String(out).trim()) throw new Error(`${c.label} trả về nội dung rỗng.`);
          APP._activeAiProvider = c.provider; APP._activeAiModel = c.model || ''; APP._activeAiFallback = (i > 0);
          if (typeof updateHeaderStatus === 'function') updateHeaderStatus();
          return out;
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('Tất cả API đều không phản hồi.');
    };

    async function checkCloudAiStatus() {
      try {
        const res = await cloudApiFetch('/api/ai/status', { method: 'GET', timeoutMs: 12000 });
        if (res && res.ok) {
          const ready = (res.providers || []).filter((p) => p.configured).map((p) => p.provider);
          const st = { ok: true, any: Boolean(res.any_configured), ready, checkedAt: Date.now() };
          if (typeof APP !== 'undefined' && APP) APP._cloudAiStatus = st;
          if (typeof updateHeaderStatus === 'function') updateHeaderStatus();
          return st;
        }
      } catch (err) {
        const st = { ok: false, any: false, ready: [], checkedAt: Date.now(), error: err && err.message ? err.message : String(err) };
        if (typeof APP !== 'undefined' && APP) APP._cloudAiStatus = st;
        if (typeof updateHeaderStatus === 'function') updateHeaderStatus();
        return st;
      }
      const st = { ok: false, any: false, ready: [], checkedAt: Date.now() };
      if (typeof APP !== 'undefined' && APP) APP._cloudAiStatus = st;
      if (typeof updateHeaderStatus === 'function') updateHeaderStatus();
      return st;
    }

    async function testPrimaryAi() {
      toast('Đang kiểm tra kết nối AI...', 'info');
      try {
        const reply = await callAI({ system: 'Trả lời đúng 1 câu ngắn bằng tiếng Việt.', userText: 'Kết nối AuditPro thành công chưa?' });
        toast('Kết nối OK: ' + reply.slice(0, 60), 'success');
      } catch (err) {
        toast('Lỗi kết nối: ' + err.message, 'error');
      }
    }

    const _v4RenderSettings = renderSettings;
    renderSettings = function() {
      _v4RenderSettings();
      renderAiPoolList();
    };

    /* -------------------- Init & Service Worker -------------------- */
    window.addEventListener('online', updateHeaderStatus);
    window.addEventListener('offline', updateHeaderStatus);

    window.getAiBatchProgress = function () {
      try {
        const raw = localStorage.getItem('auditpro_ai_batch_progress_v1');
        return raw ? JSON.parse(raw) : null;
      } catch (_) { return null; }
    };
    window.clearAiBatchProgress = function () {
      try { localStorage.removeItem('auditpro_ai_batch_progress_v1'); return true; } catch (_) { return false; }
    };
