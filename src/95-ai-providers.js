

// ---------- Cloud AI Proxy (v2.4.14 — Secrets stay on Cloudflare; OCR chi fallback provider co vision) ----------
function getCloudAiProviders(env) {
  return [
    {
      provider: 'gemini',
      configured: Boolean(env.GEMINI_API_KEY && String(env.GEMINI_API_KEY).trim()),
      default_model: String(env.GEMINI_MODEL || 'gemini-3.8-flash').trim(),
      supports_images: true
    },
    {
      provider: 'groq',
      configured: Boolean(env.GROQ_API_KEY && String(env.GROQ_API_KEY).trim()),
      default_model: String(env.GROQ_MODEL || 'openai/gpt-oss-120b').trim(),
      vision_model: String(env.GROQ_VISION_MODEL || '').trim(),
      supports_images: Boolean(String(env.GROQ_VISION_MODEL || '').trim())
    },
    {
      provider: 'kilo',
      configured: Boolean(env.KILO_API_KEY && String(env.KILO_API_KEY).trim()),
      default_model: String(env.KILO_MODEL || 'anthropic/claude-sonnet-4.5').trim(),
      vision_model: String(env.KILO_VISION_MODEL || '').trim(),
      supports_images: Boolean(String(env.KILO_VISION_MODEL || '').trim())
    },
    {
      provider: 'openrouter',
      configured: Boolean(env.OPENROUTER_API_KEY && String(env.OPENROUTER_API_KEY).trim()),
      default_model: String(env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free').trim(),
      vision_model: String(env.OPENROUTER_VISION_MODEL || '').trim(),
      supports_images: Boolean(String(env.OPENROUTER_VISION_MODEL || '').trim())
    },
    {
      provider: 'openai',
      configured: Boolean(env.OPENAI_API_KEY && String(env.OPENAI_API_KEY).trim()),
      default_model: String(env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
      supports_images: true
    },
    {
      provider: 'anthropic',
      configured: Boolean(env.ANTHROPIC_API_KEY && String(env.ANTHROPIC_API_KEY).trim()),
      default_model: String(env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001').trim(),
      supports_images: true
    }
  ];
}

function checkProviderLimit(res){
  if(res.status!==429)return;
  const header=res.headers.get('Retry-After');
  const num=header!==null&&String(header).trim()!==''?Number(header):NaN;
  const parsedDate=Date.parse(header);
  const seconds=Number.isFinite(num)&&num>=0?num:(Number.isFinite(parsedDate)?Math.ceil((parsedDate-Date.now())/1000):60);
  throw Object.assign(Error('AI quá hạn mức'),{code:'PROVIDER_LIMIT',retryAfter:Math.max(1,Math.min(86400,Math.ceil(seconds)))});
}
async function callCloudAiProvider(env, { provider, model, system, userText, imagesBase64, maxTokens, temperature, deadline=Date.now()+35000, signal }) {
  const rawImgs = Array.isArray(imagesBase64) ? imagesBase64.slice(0, 4) : [];
  const imgs = rawImgs.map(url=>typeof url==='string'?url.replace(/\s/g,'').replace(/^data:image\/([a-z]+);base64,/i,(_,ext)=>'data:image/'+ext.toLowerCase()+';base64,'):url).filter((url) => typeof url === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(url));
  if (rawImgs.length > 0 && imgs.length < rawImgs.length) {
    throw new Error('Ảnh đính kèm không hợp lệ hoặc sai định dạng (chỉ nhận data:image/(png|jpeg|webp|gif);base64,...) — từ chối chạy kiểu text-only.');
  }
  const ctrl=new AbortController();
  const cancel=()=>ctrl.abort();
  const timeout=()=>Object.assign(Error('Hết thời gian chờ AI.'),{code:'AI_TIMEOUT'});
  if(signal?.aborted||Date.now()>=deadline)throw timeout();
  signal?.addEventListener('abort',cancel,{once:true});
  const tid=setTimeout(cancel,deadline-Date.now());
  try {
    if (provider === 'gemini') {
      const key = String(env.GEMINI_API_KEY || '').trim();
      const parts = [{ text: (system ? system + '\n\n' : '') + userText }];
      imgs.forEach((d) => {
        const m = String(d || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
      });
      const gemModels = Array.from(new Set([model, 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(Boolean)));
      let gemErr = null;
      for (const gm of gemModels) {
        if(ctrl.signal.aborted||Date.now()>=deadline)throw timeout();
        const gmCtrl = new AbortController();
        const cancelModel=()=>gmCtrl.abort();
        ctrl.signal.addEventListener('abort',cancelModel,{once:true});
        const gmTid = setTimeout(() => gmCtrl.abort(), 15000);
        try {
          const gemBase = String(env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com').trim().replace(/\/+$/, '');
          const res = await fetch(`${gemBase}/v1beta/models/${encodeURIComponent(gm)}:generateContent`, {
            method: 'POST', signal: gmCtrl.signal,
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature, maxOutputTokens: maxTokens } })
          });
          checkProviderLimit(res);
      const data = await res.json().catch(e=>{if(e.name==='AbortError')throw e;return {};});
          if (!res.ok) {
            const msg = (data.error && data.error.message) || `Lỗi Gemini ${gm} (${res.status})`;
            gemErr = new Error(msg);
            if (/location is not supported/i.test(msg)) break;
            continue;
          }
          if (data.candidates?.[0]?.finishReason === "MAX_TOKENS") throw Object.assign(Error('MAX_TOKENS'),{code:'MAX_TOKENS'});
          const outParts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
          const txt = outParts.filter((x) => x && !x.thought && x.text).map((x) => x.text).join('\n').trim();
          if (txt) return { text: txt, actualModel: gm, fallbackUsed: gm !== model };
          gemErr = new Error(`Gemini ${gm} trả về rỗng`);
        } catch (err) {
          if(err.code==='PROVIDER_LIMIT'||err.code==='MAX_TOKENS')throw err;
          gemErr = err;
        } finally {
          ctrl.signal.removeEventListener('abort',cancelModel);
          clearTimeout(gmTid);
        }
      }
      throw gemErr || new Error('Gemini không phản hồi');
    }
    if (provider === 'anthropic') {
      const key = String(env.ANTHROPIC_API_KEY || '').trim();
      const content = [];
      imgs.forEach((d) => {
        const m = String(d || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (m) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
      });
      content.push({ type: 'text', text: userText });
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: maxTokens, temperature, system: system || '', messages: [{ role: 'user', content }] })
      });
      checkProviderLimit(res);
      const data = await res.json().catch(e=>{if(e.name==='AbortError')throw e;return {};});
      if (!res.ok) throw new Error((data.error && data.error.message) || `Lỗi Anthropic (${res.status})`);
      if (data.stop_reason === "max_tokens") throw Object.assign(Error('MAX_TOKENS'),{code:'MAX_TOKENS'});
    return { text: (data.content || []).map((c) => c.text || '').join('\n'), actualModel: model, fallbackUsed: false };
    }
    const map = {
      groq: { url: 'https://api.groq.com/openai/v1/chat/completions', key: String(env.GROQ_API_KEY || '').trim() },
      kilo: { url: 'https://ai-gateway.kilo.ai/api/v1/chat/completions', key: String(env.KILO_API_KEY || '').trim() },
      openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', key: String(env.OPENROUTER_API_KEY || '').trim() },
      openai: { url: 'https://api.openai.com/v1/chat/completions', key: String(env.OPENAI_API_KEY || '').trim() }
    };
    const cfg = map[provider];
    if (!cfg || !cfg.key) throw new Error(`Provider "${provider}" chưa được cấu hình secret trên Cloudflare.`);
    const safeImgs = imgs;
    const userContent = safeImgs.length
      ? [{ type: 'text', text: userText }, ...safeImgs.map((url) => ({ type: 'image_url', image_url: { url } }))]
      : userText;
    const messages = system
      ? [{ role: 'system', content: system }, { role: 'user', content: userContent }]
      : [{ role: 'user', content: userContent }];
    const res = await fetch(cfg.url, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.key}` },
      body: JSON.stringify({ model, temperature, max_tokens: maxTokens, messages })
    });
    checkProviderLimit(res);
      const data = await res.json().catch(e=>{if(e.name==='AbortError')throw e;return {};});
    if (!res.ok) throw new Error((data.error && data.error.message) || `Lỗi ${provider} (${res.status})`);
    if (data.choices?.[0]?.finish_reason === "length") throw Object.assign(Error('MAX_TOKENS'),{code:'MAX_TOKENS'});
    return { text: (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '', actualModel: model, fallbackUsed: false };
  } catch (err) {
    if(ctrl.signal.aborted||err?.name==='AbortError')throw timeout();
    throw err;
  } finally {
    signal?.removeEventListener('abort',cancel);
    clearTimeout(tid);
  }
}
