

    /* ==================== v8.0 AUDITPRO INTELLIGENCE (3 MODULES) ==================== */
    const RISK_THR_KEY = 'auditpro_risk_thresholds_v1';
    const DEFAULT_RISK_THR = { low: 4, med: 9, high: 14, vhigh: 19 };

    function getRiskThresholds() {
      try {
        const raw = localStorage.getItem(RISK_THR_KEY);
        if (raw) {
          const p = JSON.parse(raw);
          if (p && p.low < p.med && p.med < p.high && p.high < p.vhigh) return p;
        }
      } catch (e) { if (typeof console !== 'undefined' && console.warn) console.warn('[AuditPro:js-auditing-intelligence]', e && e.message ? e.message : e); }
      return { ...DEFAULT_RISK_THR };
    }

    function classifyRiskScore(score, thr) {
      const s = Number(score) || 0;
      const _t0 = thr || getRiskThresholds();
      const _sorted = [_t0.low, _t0.med, _t0.high, _t0.vhigh].map(Number).sort((a, b) => a - b);
      const t = { low: _sorted[0], med: _sorted[1], high: _sorted[2], vhigh: _sorted[3] };
      if (s <= t.low) return 'Thấp';
      if (s <= t.med) return 'Trung bình';
      if (s <= t.high) return 'Cao';
      if (s <= t.vhigh) return 'Rất cao';
      return 'Nghiêm trọng';
    }

    function computeResidualScore(inherentScore, controlEff) {
      const inh = Number(inherentScore) || 1;
      const eff = String(controlEff || '').toLowerCase();
      let factor = 1.0;
      if (eff.includes('không hiệu quả') || eff.includes('yếu') || eff.includes('kém')) factor = 0.9;
      else if (eff.includes('mạnh') || eff.includes('hiệu quả cao')) factor = 0.45;
      else if (eff.includes('trung bình') || eff.includes('hiệu quả')) factor = 0.7;
      return Math.max(1, Math.round(inh * factor));
    }

    function switchIntelTab(sub) {
      document.querySelectorAll('[data-inteltab]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-inteltab') === sub);
      });
      ['risk', 'evidence', 'rca'].forEach((t) => {
        const el = document.getElementById('intelTab-' + t);
        if (el) el.classList.toggle('hidden', t !== sub);
      });
      if (sub === 'risk') renderRiskIntelligence();
      if (sub === 'evidence') renderEvidenceIntelligence();
      if (sub === 'rca') renderRcaModule();
    }

    function renderIntelligenceHub() {
      renderRiskIntelligence();
      renderEvidenceIntelligence();
      renderRcaModule();
    }

    function toggleRiskThresholdPanel() {
      const p = document.getElementById('riThresholdPanel');
      if (!p) return;
      const t = getRiskThresholds();
      document.getElementById('riThrLow').value = t.low;
      document.getElementById('riThrMed').value = t.med;
      document.getElementById('riThrHigh').value = t.high;
      document.getElementById('riThrVHigh').value = t.vhigh;
      p.classList.toggle('hidden');
    }

    function saveRiskThresholds() {
      const low = Number(document.getElementById('riThrLow').value);
      const med = Number(document.getElementById('riThrMed').value);
      const high = Number(document.getElementById('riThrHigh').value);
      const vhigh = Number(document.getElementById('riThrVHigh').value);
      if (!(low >= 1 && low < med && med < high && high < vhigh && vhigh <= 24)) {
        return toast('Ngưỡng phải tăng dần hợp lệ: 1 ≤ Thấp < TB < Cao < Rất cao ≤ 24.', 'warn');
      }
      localStorage.setItem(RISK_THR_KEY, JSON.stringify({ low, med, high, vhigh }));
      document.getElementById('riThresholdPanel').classList.add('hidden');
      toast('Đã lưu ngưỡng ma trận rủi ro 5×5.', 'success');
      renderRiskIntelligence();
    }

    function resetRiskThresholds() {
      localStorage.setItem(RISK_THR_KEY, JSON.stringify(DEFAULT_RISK_THR));
      document.getElementById('riThresholdPanel').classList.add('hidden');
      toast('Đã đặt lại ngưỡng mặc định (4 / 9 / 14 / 19).', 'info');
      renderRiskIntelligence();
    }

    function renderRiskIntelligence() {
      const risks = Array.isArray(APP.risk_universe) ? APP.risk_universe : [];
      const thr = getRiskThresholds();
      const enriched = risks.map((r) => {
        const prob = Math.max(1, Math.min(5, Number(r.prob) || 1));
        const imp = Math.max(1, Math.min(5, Number(r.impact) || 1));
        const score = prob * imp;
        const level = classifyRiskScore(score, thr);
        const residual = r.residual_score ? Number(r.residual_score) : computeResidualScore(score, r.control_eff);
        const resLevel = classifyRiskScore(residual, thr);
        return { ...r, prob, impact: imp, score, level, residual, resLevel };
      });

      const criticalCount = enriched.filter((r) => r.level === 'Nghiêm trọng' || r.level === 'Rất cao').length;
      const openCount = enriched.filter((r) => String(r.status || '').toLowerCase() !== 'đã xử lý' && String(r.status || '').toLowerCase() !== 'đã đóng').length;
      const aboveAppetite = enriched.filter((r) => r.residual > thr.med).length;

      const kpi = document.getElementById('riKpiGrid');
      if (kpi) {
        kpi.innerHTML = [
          { lbl: 'Tổng rủi ro', val: enriched.length, cls: '' },
          { lbl: 'Nghiêm trọng / Rất cao', val: criticalCount, cls: 'danger' },
          { lbl: 'Chưa xử lý', val: openCount, cls: 'warn' },
          { lbl: 'Còn lại vượt ngưỡng', val: aboveAppetite, cls: 'danger' }
        ].map((k) => `<div class="kpi-card"><div class="kpi-val ${k.cls}">${k.val}</div><div class="kpi-lbl">${esc(k.lbl)}</div></div>`).join('');
      }

      // 5x5 heatmap
      const hm = document.getElementById('riHeatmapBox');
      if (hm) {
        let html = '<div style="display:grid; grid-template-columns:42px repeat(5,1fr); gap:4px; font-size:11px; text-align:center;">';
        html += '<div></div>' + [1,2,3,4,5].map((i) => `<div style="font-weight:700; color:var(--text-muted);">AH ${i}</div>`).join('');
        for (let p = 5; p >= 1; p--) {
          html += `<div style="display:flex; align-items:center; justify-content:center; font-weight:700; color:var(--text-muted);">KN ${p}</div>`;
          for (let i = 1; i <= 5; i++) {
            const sc = p * i;
            const lv = classifyRiskScore(sc, thr);
            const cnt = enriched.filter((r) => r.prob === p && r.impact === i).length;
            const bg = lv === 'Nghiêm trọng' ? '#5C374C' : lv === 'Rất cao' ? '#6B5B73' : lv === 'Cao' ? '#1E4E6E' : lv === 'Trung bình' ? '#5B6B73' : '#1E7A5A';
            html += `<div style="padding:8px 4px; border-radius:8px; background:${bg}; color:#fff; font-weight:700; opacity:${cnt ? 1 : 0.42};">${sc}${cnt ? `<div style="font-size:10px; font-weight:600;">${cnt} RR</div>` : ''}</div>`;
          }
        }
        html += '</div>';
        hm.innerHTML = html;
      }

      const q = (document.getElementById('riSearchInput') && document.getElementById('riSearchInput').value || '').trim().toLowerCase();
      const lvF = (document.getElementById('riLevelFilter') && document.getElementById('riLevelFilter').value) || '';
      const catF = (document.getElementById('riCatFilter') && document.getElementById('riCatFilter').value) || '';
      const filtered = enriched
        .filter((r) => (!q || JSON.stringify(r).toLowerCase().includes(q)) && (!lvF || r.level === lvF) && (!catF || String(r.category || r.domain || '').includes(catF)))
        .sort((a, b) => b.score - a.score)
        .slice(0, 50);

      const tbl = document.getElementById('riTableBox');
      if (tbl) {
        if (!filtered.length) {
          tbl.innerHTML = '<p class="text-sm text-muted mb-0">Chưa có rủi ro khớp bộ lọc. Nhấn "+ Thêm rủi ro" để khởi tạo.</p>';
        } else {
          tbl.innerHTML = `<table><thead><tr><th>Mã / Tên</th><th>Nhóm / Đơn vị</th><th>Vốn có</th><th>Còn lại</th><th>Chủ sở hữu</th></tr></thead><tbody>` +
            filtered.map((r) => `<tr>
              <td><strong>${esc(r.code || r.id)}</strong><br/><span class="text-xs">${esc(r.title || r.name || '')}</span></td>
              <td class="text-xs">${esc(r.category || r.domain || 'Vận hành')}<br/><span class="text-muted">${esc(r.unit || r.process || '—')}</span></td>
              <td class="text-xs"><span class="badge ${r.score > thr.high ? 'badge-danger' : r.score > thr.med ? 'badge-warn' : 'badge-success'}">${r.score} • ${esc(r.level)}</span></td>
              <td class="text-xs"><span class="badge ${r.residual > thr.med ? 'badge-warn' : 'badge-success'}">${r.residual} • ${esc(r.resLevel)}</span></td>
              <td class="text-xs">${esc(r.owner || 'Chưa gán')}</td>
            </tr>`).join('') + '</tbody></table>';
        }
      }
    }

    function detectLatentRisks(findings, risks, docs, cases) {
      const suggestions = [];
      const fList = Array.isArray(findings) ? findings : [];
      const rList = Array.isArray(risks) ? risks : [];
      const riskText = rList.map((r) => String(r.title || r.name || '').toLowerCase()).join(' | ');

      // 1. High/Critical findings without matching risk in Risk Universe
      const unmappedHigh = fList.filter((f) => (f.risk === 'Cao' || f.risk === 'Nghiêm trọng') && !f.risk_id && !riskText.includes(String(f.title || '').toLowerCase().slice(0, 14)));
      if (unmappedHigh.length) {
        suggestions.push({
          title: `Lỗ hổng kiểm soát lặp ở ${unmappedHigh.length} phát hiện mức Cao/Nghiêm trọng chưa vào Risk Register`,
          basis: unmappedHigh.slice(0, 4).map((f) => f.title || f.id).join('; '),
          reason: 'Các phát hiện nghiêm trọng chưa được ánh xạ sang danh mục rủi ro chính thức sẽ khiến Ban điều hành đánh giá thấp tổng mức rủi ro.',
          confidence: 'Cao (tất định từ dữ liệu hồ sơ)',
          assumption: 'Giả định các phát hiện này phản ánh rủi ro còn mở.',
          missing: 'Mức độ hiệu quả kiểm soát bù trừ (compensating controls).',
          procedure: 'Mở rộng Risk Universe, gắn mã risk_id cho từng phát hiện và chấm lại rủi ro vốn có / còn lại.'
        });
      }

      // 2. Weak/missing root cause taxonomy -> systemic risk
      const rcCounts = {};
      fList.forEach((f) => {
        if (f.root_cause_cat) rcCounts[f.root_cause_cat] = (rcCounts[f.root_cause_cat] || 0) + 1;
      });
      Object.entries(rcCounts).forEach(([rc, cnt]) => {
        if (cnt >= 2) {
          suggestions.push({
            title: `Rủi ro hệ thống nhóm nguyên nhân ${rc} (${cnt} phát hiện liên quan)`,
            basis: `${cnt} phát hiện cùng mang mã ${rc}.`,
            reason: 'Nhiều sai sót ở các hồ sơ khác nhau chia sẻ cùng nguyên nhân gốc rễ là dấu hiệu rủi ro lan truyền liên phòng ban.',
            confidence: 'Trung bình–Cao',
            assumption: 'Mã RC đã được kiểm toán viên phân loại chính xác.',
            missing: 'Phạm vi toàn công ty của quy trình chịu ảnh hưởng.',
            procedure: 'Thực hiện kiểm tra xuyên suốt (end-to-end walkthrough) và đánh giá lại thiết kế kiểm soát (TOD).'
          });
        }
      });

      // 3. Fraud / Integrity signals from cases
      if ((cases || []).length > 0) {
        suggestions.push({
          title: `Rủi ro gian lận & xung đột lợi ích (${cases.length} vụ việc đã ghi nhận)`,
          basis: `${cases.length} hồ sơ trong phân hệ Vụ việc gian lận.`,
          reason: 'Tồn tại vụ việc gian lận là chỉ báo đỏ cho rủi ro quản trị và điểm mù kiểm soát.',
          confidence: 'Cao',
          assumption: 'Các vụ việc đang cần rà soát phòng ngừa tái diễn.',
          missing: 'Ước tính tổn thất gián tiếp và danh sách đại lý/nhân sự liên quan.',
          procedure: 'Quét tách lệnh né ngưỡng (Structuring Detector) và đối chiếu chéo toàn bộ chứng từ cùng đơn vị.'
        });
      }

      // 4. Unverified evidence pool
      const noHashDocs = (docs || []).filter((d) => !d.sha256).length;
      if (noHashDocs > 0) {
        suggestions.push({
          title: `Rủi ro toàn vẹn bằng chứng (${noHashDocs} chứng từ chưa có mã băm SHA-256)`,
          basis: `${noHashDocs}/${(docs || []).length} chứng từ thiếu hash SHA-256.`,
          reason: 'Không thể chứng minh chứng từ không bị chỉnh sửa sau khi tiếp nhận nếu thiếu mã băm toàn vẹn.',
          confidence: 'Cao',
          assumption: 'Chứng từ được dùng để hỗ trợ kết luận kiểm toán.',
          missing: 'Nguồn gốc phát hành độc lập từ bên thứ ba.',
          procedure: 'Chạy Kiểm tra SHA-256 ở tab Evidence Intelligence và thu thập lại bản gốc từ hệ thống nguồn.'
        });
      }
      return suggestions;
    }

    function runLatentRiskDiscovery() {
      const box = document.getElementById('riLatentBox');
      if (!box) return;
      const items = detectLatentRisks(APP.findings || [], APP.risk_universe || [], APP.documents || [], APP.cases || []);
      if (!items.length) {
        box.innerHTML = '<span style="color:var(--success); font-weight:600;">✓ Chưa phát hiện rủi ro tiềm ẩn mới ngoài danh mục hiện hữu.</span>';
        return;
      }
      box.innerHTML = items.map((s, idx) => `
        <div style="padding:9px 11px; margin-bottom:8px; border-radius:10px; border-left:3px solid #90b4d4; background:var(--surface-2);">
          <div style="font-weight:700; margin-bottom:4px;">${idx + 1}. ${esc(s.title)}</div>
          <div><strong>Căn cứ:</strong> ${esc(s.basis)}</div>
          <div><strong>Lý do:</strong> ${esc(s.reason)}</div>
          <div><strong>Độ tin cậy:</strong> ${esc(s.confidence)}</div>
          <div><strong>Giả định:</strong> ${esc(s.assumption)}</div>
          <div><strong>Thông tin còn thiếu:</strong> ${esc(s.missing)}</div>
          <div><strong>Thủ tục xác minh:</strong> ${esc(s.procedure)}</div>
        </div>`).join('');
    }

    function exportRiskIntelExcel() {
      if (typeof XLSX === 'undefined') return toast('Thư viện SheetJS chưa tải được.', 'warn');
      const thr = getRiskThresholds();
      const rows = (APP.risk_universe || []).map((r) => {
        const sc = (Number(r.prob) || 1) * (Number(r.impact) || 1);
        const res = r.residual_score ? Number(r.residual_score) : computeResidualScore(sc, r.control_eff);
        return {
          Ma_RR: r.code || r.id, Ten_Rui_Ro: r.title || r.name || '', Nhom: r.category || r.domain || '',
          Don_Vi: r.unit || r.process || '', KN: r.prob || 1, AH: r.impact || 1,
          Diem_Von_Co: sc, Muc_Von_Co: classifyRiskScore(sc, thr),
          Hieu_Qua_KS: r.control_eff || '', Diem_Con_Lai: res, Muc_Con_Lai: classifyRiskScore(res, thr),
          Chu_So_Huu: r.owner || '', Trang_Thai: r.status || ''
        };
      });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Ghi_Chu: 'Chưa có dữ liệu rủi ro' }]), 'Risk_Intelligence');
      XLSX.writeFile(wb, `AuditPro_Risk_Intelligence_${new Date().toISOString().slice(0,10)}.xlsx`);
      toast('Đã xuất báo cáo Risk Intelligence (.xlsx).', 'success');
    }

    // ---- MODULE 2: EVIDENCE INTELLIGENCE ----
    function evaluateEvidenceQuality8(doc) {
      const d = doc || {};
      const checks = [
        { k: 'Tính phù hợp', ok: !!(d.doc_type && d.audit_id) },
        { k: 'Tính đầy đủ', ok: !!(d.doc_number && d.doc_date && Number(d.total) > 0) },
        { k: 'Tính chính xác', ok: !!(d.vendor && d.tax_code) },
        { k: 'Tính xác thực (hash kỹ thuật)', ok: !!d.sha256 },
        { k: 'Tính độc lập nguồn', ok: /bên thứ ba|ngân hàng|thuế|hóa đơn điện tử|hệ thống/i.test(String(d.source || d.doc_type || '')) },
        { k: 'Tính kịp thời', ok: !!d.doc_date },
        { k: 'Khả năng tái kiểm tra', ok: !!(d.image_data || d.ocr_text || d.file_name) },
        { k: 'Truy xuất nguồn gốc', ok: !!(d.audit_id && (d.created_at || d.doc_date)) }
      ];
      const score = checks.filter((c) => c.ok).length;
      const rating = score >= 6 ? 'Mạnh' : (score >= 4 ? 'Trung bình' : 'Yếu');
      const missing = checks.filter((c) => !c.ok).map((c) => c.k);
      return { score, total: 8, rating, missing, note: 'Đánh giá dựa trên cấu trúc & metadata — không tự khẳng định tài liệu xác thực tuyệt đối.' };
    }

    function runEvidenceGapAnalysisLogic(docs, findings) {
      const dList = Array.isArray(docs) ? docs : [];
      const fList = Array.isArray(findings) ? findings : [];
      const docById = {};
      dList.forEach((d) => { docById[d.id] = d; });

      const noEvidenceHigh = fList.filter((f) => (f.risk === 'Cao' || f.risk === 'Nghiêm trọng') && (!Array.isArray(f.doc_refs) || !f.doc_refs.length));
      const weakEvidence = fList.filter((f) => Array.isArray(f.doc_refs) && f.doc_refs.length && f.doc_refs.every((id) => {
        const d = docById[id];
        return !d || evaluateEvidenceQuality8(d).rating === 'Yếu';
      }));
      const seenSig = {};
      const duplicates = [];
      dList.forEach((d) => {
        const sig = d.sha256 ? ('H:' + d.sha256) : (d.doc_number ? (`N:${String(d.doc_number).toLowerCase()}|${d.total || 0}|${String(d.vendor || '').toLowerCase()}`) : '');
        if (!sig) return;
        if (seenSig[sig]) duplicates.push(`${seenSig[sig].doc_number || seenSig[sig].id} ↔ ${d.doc_number || d.id}`);
        else seenSig[sig] = d;
      });
      const unhashed = dList.filter((d) => !d.sha256);
      const contradictions = typeof buildContradictionMatrix === 'function' ? buildContradictionMatrix(dList) : [];
      return { noEvidenceHigh, weakEvidence, duplicates, unhashed, contradictions };
    }

    function renderEvidenceIntelligence() {
      const docs = Array.isArray(APP.documents) ? APP.documents : [];
      const findings = Array.isArray(APP.findings) ? APP.findings : [];
      const scored = docs.map((d) => ({ doc: d, q: evaluateEvidenceQuality8(d) }));
      const strong = scored.filter((x) => x.q.rating === 'Mạnh').length;
      const weak = scored.filter((x) => x.q.rating === 'Yếu').length;
      const hashed = docs.filter((d) => !!d.sha256).length;

      const kpi = document.getElementById('eiKpiGrid');
      if (kpi) {
        kpi.innerHTML = [
          { lbl: 'Tổng bằng chứng', val: docs.length, cls: '' },
          { lbl: 'Chất lượng Mạnh', val: strong, cls: 'success' },
          { lbl: 'Chất lượng Yếu', val: weak, cls: 'danger' },
          { lbl: 'Đã gắn SHA-256', val: `${hashed}/${docs.length}`, cls: hashed === docs.length ? 'success' : 'warn' }
        ].map((k) => `<div class="kpi-card"><div class="kpi-val ${k.cls}">${k.val}</div><div class="kpi-lbl">${esc(k.lbl)}</div></div>`).join('');
      }

      const tbl = document.getElementById('eiTableBox');
      if (tbl) {
        if (!scored.length) {
          tbl.innerHTML = '<p class="text-sm text-muted mb-0">Chưa có chứng từ nào trong kho bằng chứng.</p>';
        } else {
          tbl.innerHTML = `<table><thead><tr><th>Mã / Chứng từ</th><th>Chất lượng (8 tiêu chí)</th><th>SHA-256</th><th>Liên kết phát hiện</th></tr></thead><tbody>` +
            scored.slice(0, 60).map(({ doc, q }) => {
              const linked = findings.filter((f) => Array.isArray(f.doc_refs) && f.doc_refs.includes(doc.id)).length;
              return `<tr>
                <td><strong>${esc(doc.doc_number || doc.id)}</strong><br/><span class="text-xs text-muted">${esc(doc.doc_type || '—')} • ${esc(doc.doc_date || '—')}</span></td>
                <td class="text-xs"><span class="badge ${q.rating === 'Mạnh' ? 'badge-success' : q.rating === 'Trung bình' ? 'badge-warn' : 'badge-danger'}">${q.rating} (${q.score}/8)</span>${q.missing.length ? `<br/><span class="text-muted">Thiếu: ${esc(q.missing.slice(0, 2).join(', '))}${q.missing.length > 2 ? '…' : ''}</span>` : ''}</td>
                <td class="mono text-xs">${doc.sha256 ? esc(String(doc.sha256).slice(0, 12) + '…') : '<span class="badge badge-warn">Chưa có</span>'}</td>
                <td class="text-xs">${linked} phát hiện</td>
              </tr>`;
            }).join('') + '</tbody></table>';
        }
      }
    }

    async function verifyAllEvidenceIntegrity() {
      const box = document.getElementById('eiGapBox');
      const docs = Array.isArray(APP.documents) ? APP.documents : [];
      if (!docs.length) return toast('Chưa có chứng từ để kiểm tra SHA-256.', 'warn');
      let okCount = 0, changed = 0, missing = 0;
      const changedList = [];
      for (const d of docs) {
        const payload = String(d.image_data || d.ocr_text || '');
        if (!d.sha256) { missing++; continue; }
        if (!payload || !crypto || !crypto.subtle) { okCount++; continue; }
        try {
          const buf = new TextEncoder().encode(payload);
          const digest = await crypto.subtle.digest('SHA-256', buf);
          const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
          if (hex === d.sha256) okCount++;
          else { changed++; changedList.push(d.doc_number || d.id); }
        } catch (e) { missing++; }
      }
      if (box) {
        box.innerHTML = `<div class="alert ${changed ? 'alert-danger' : (missing ? 'alert-warn' : 'alert-success')}">
          <strong>Kết quả kiểm tra toàn vẹn SHA-256:</strong> Khớp ${okCount} • Chưa có hash ${missing} • Cảnh báo thay đổi ${changed}${changedList.length ? ' (' + esc(changedList.join(', ')) + ')' : ''}.
        </div>`;
      }
      if (changed) await addLog('Cảnh báo SHA-256', `Phát hiện ${changed} tài liệu có hash thay đổi`, changedList.join(', '));
    }

    function runEvidenceGapAnalysis() {
      const box = document.getElementById('eiGapBox');
      if (!box) return;
      const g = runEvidenceGapAnalysisLogic(APP.documents || [], APP.findings || []);
      box.innerHTML = `<div class="alert ${(g.noEvidenceHigh.length || g.contradictions.length) ? 'alert-warn' : 'alert-success'}">
        <strong>Evidence Gap Analysis:</strong><br/>
        • Phát hiện Cao/Nghiêm trọng thiếu bằng chứng: <strong>${g.noEvidenceHigh.length}</strong><br/>
        • Phát hiện chỉ có bằng chứng Yếu: <strong>${g.weakEvidence.length}</strong><br/>
        • Tài liệu nghi trùng lặp: <strong>${g.duplicates.length}</strong>${g.duplicates.length ? ' (' + esc(g.duplicates.slice(0,3).join('; ')) + ')' : ''}<br/>
        • Tài liệu chưa có SHA-256: <strong>${g.unhashed.length}</strong><br/>
        • Mâu thuẫn chéo giữa các chứng từ: <strong>${g.contradictions.length}</strong>
      </div>`;
    }

    function exportEvidenceIntelExcel() {
      if (typeof XLSX === 'undefined') return toast('Thư viện SheetJS chưa tải được.', 'warn');
      const rows = (APP.documents || []).map((d) => {
        const q = evaluateEvidenceQuality8(d);
        return {
          Ma_CT: d.doc_number || d.id, Loai: d.doc_type || '', Ngay: d.doc_date || '',
          Nha_Cung_Cap: d.vendor || '', So_Tien: Number(d.total) || 0,
          Diem_CL: `${q.score}/8`, Xep_Loai: q.rating, Con_Thieu: q.missing.join('; '),
          SHA256: d.sha256 || 'Chưa có'
        };
      });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Ghi_Chu: 'Chưa có bằng chứng' }]), 'Evidence_Intel');
      XLSX.writeFile(wb, `AuditPro_Evidence_Intelligence_${new Date().toISOString().slice(0,10)}.xlsx`);
      toast('Đã xuất báo cáo Evidence Intelligence (.xlsx).', 'success');
    }

    // ---- MODULE 3: ROOT CAUSE ANALYSIS (5 Whys + Fishbone 6M + Fault Tree) ----
    function renderRcaModule() {
      const sel = document.getElementById('rcaFindingSelect');
      if (!sel) return;
      const cur = sel.value;
      const findings = Array.isArray(APP.findings) ? APP.findings : [];
      sel.innerHTML = findings.length
        ? findings.map((f) => `<option value="${esc(f.id)}">${esc(f.title || f.id)} (${esc(f.risk || '—')})</option>`).join('')
        : '<option value="">(Chưa có phát hiện nào)</option>';
      if (cur && findings.some((f) => f.id === cur)) sel.value = cur;
      loadRcaForSelectedFinding();
    }

    function loadRcaForSelectedFinding() {
      const sel = document.getElementById('rcaFindingSelect');
      const f = (APP.findings || []).find((x) => x.id === (sel && sel.value));
      const rca = (f && f.rca_analysis) || {};
      const whys = rca.whys || ['', '', '', '', ''];
      for (let i = 1; i <= 5; i++) {
        const el = document.getElementById('rcaWhy' + i);
        if (el) el.value = whys[i - 1] || (i === 1 && f ? (f.cause || '') : '');
      }
      const fb = rca.fishbone || {};
      [['fbPeople','people'],['fbProcess','process'],['fbTech','tech'],['fbData','data'],['fbMgmt','mgmt'],['fbEnv','env']].forEach(([id, k]) => {
        const el = document.getElementById(id);
        if (el) el.value = fb[k] || '';
      });
      const gate = document.getElementById('rcaFaultGate');
      if (gate) gate.value = rca.faultGate || 'OR';
      const branches = rca.faultBranches || [false, false, false, false, false, false];
      for (let i = 1; i <= 6; i++) {
        const el = document.getElementById('ftB' + i);
        if (el) el.checked = !!branches[i - 1];
      }
      renderFishboneSvg();
      evaluateFaultTreeUi();
    }

    function renderFishboneSvg() {
      const box = document.getElementById('rcaFishboneVisual');
      if (!box) return;
      const items = [
        ['Con người', (document.getElementById('fbPeople') && document.getElementById('fbPeople').value) || '—'],
        ['Quy trình', (document.getElementById('fbProcess') && document.getElementById('fbProcess').value) || '—'],
        ['Công nghệ', (document.getElementById('fbTech') && document.getElementById('fbTech').value) || '—'],
        ['Dữ liệu', (document.getElementById('fbData') && document.getElementById('fbData').value) || '—'],
        ['Quản lý', (document.getElementById('fbMgmt') && document.getElementById('fbMgmt').value) || '—'],
        ['Môi trường', (document.getElementById('fbEnv') && document.getElementById('fbEnv').value) || '—']
      ];
      box.innerHTML = `<div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:6px;">` +
        items.map(([k, v]) => `<div style="padding:7px 9px; border-radius:8px; border-left:3px solid ${v !== '—' ? 'var(--accent)' : 'var(--border)'}; background:var(--surface-2); font-size:11px;"><strong>${esc(k)}</strong><br/><span class="text-muted">${esc(v.slice(0, 60))}</span></div>`).join('') +
        `</div>`;
    }

    function computeFaultTreeOutcome(gate, branches) {
      const list = Array.isArray(branches) ? branches.map(Boolean) : [];
      const activeCount = list.filter(Boolean).length;
      const triggered = gate === 'AND' ? (list.length > 0 && activeCount === list.length) : activeCount > 0;
      return { gate: gate === 'AND' ? 'AND' : 'OR', activeCount, total: list.length, triggered };
    }

    function evaluateFaultTreeUi() {
      const out = document.getElementById('rcaFaultResult');
      if (!out) return;
      const gate = (document.getElementById('rcaFaultGate') && document.getElementById('rcaFaultGate').value) || 'OR';
      const branches = [1,2,3,4,5,6].map((i) => !!(document.getElementById('ftB' + i) && document.getElementById('ftB' + i).checked));
      const r = computeFaultTreeOutcome(gate, branches);
      out.className = 'alert text-xs mb-0 ' + (r.triggered ? 'alert-warn' : 'alert-info');
      out.textContent = r.triggered
        ? `Cổng ${r.gate}: KÍCH HOẠT SỰ KIỆN RỦI RO (${r.activeCount}/${r.total} nhánh lỗ hổng kiểm soát đang mở).`
        : `Cổng ${r.gate}: Chưa đủ điều kiện kích hoạt (${r.activeCount}/${r.total} nhánh được chọn).`;
    }

    async function saveRcaAnalysis() {
      const sel = document.getElementById('rcaFindingSelect');
      const f = (APP.findings || []).find((x) => x.id === (sel && sel.value));
      if (!f) return toast('Hãy chọn một phát hiện để lưu RCA.', 'warn');
      f.rca_analysis = {
        whys: [1,2,3,4,5].map((i) => (document.getElementById('rcaWhy' + i) && document.getElementById('rcaWhy' + i).value || '').trim()),
        fishbone: {
          people: (document.getElementById('fbPeople') && document.getElementById('fbPeople').value || '').trim(),
          process: (document.getElementById('fbProcess') && document.getElementById('fbProcess').value || '').trim(),
          tech: (document.getElementById('fbTech') && document.getElementById('fbTech').value || '').trim(),
          data: (document.getElementById('fbData') && document.getElementById('fbData').value || '').trim(),
          mgmt: (document.getElementById('fbMgmt') && document.getElementById('fbMgmt').value || '').trim(),
          env: (document.getElementById('fbEnv') && document.getElementById('fbEnv').value || '').trim()
        },
        faultGate: (document.getElementById('rcaFaultGate') && document.getElementById('rcaFaultGate').value) || 'OR',
        faultBranches: [1,2,3,4,5,6].map((i) => !!(document.getElementById('ftB' + i) && document.getElementById('ftB' + i).checked)),
        updated_at: new Date().toISOString()
      };
      await dbPut('findings', f);
      await addLog('Lưu RCA', f.title || f.id, 'Đã cập nhật 5 Whys / Fishbone 6M / Fault Tree');
      toast('Đã lưu phân tích nguyên nhân gốc rễ vào hồ sơ phát hiện.', 'success');
    }

    async function runAiRcaAssist() {
      const box = document.getElementById('rcaAiBox');
      const sel = document.getElementById('rcaFindingSelect');
      const f = (APP.findings || []).find((x) => x.id === (sel && sel.value));
      if (!box || !f) return toast('Chưa chọn phát hiện nào.', 'warn');
      if (!hasAnyAiKey()) {
        box.classList.remove('hidden');
        box.textContent = 'Chế độ ngoại tuyến: hãy điền lần lượt chuỗi 5 Whys, các nhánh Fishbone 6M và chọn lỗ hổng kiểm soát ở mục C. Thêm API key trong Cài đặt để AI gợi ý sâu hơn.';
        return;
      }
      const payload = JSON.stringify({ title: f.title, condition: f.condition, criteria: f.criteria, cause: f.cause, root_cause_cat: f.root_cause_cat, effect: f.effect }, null, 2);
      const inj = detectPromptInjection(payload);
      if (inj.detected) {
        box.classList.remove('hidden');
        box.textContent = '⚠️ Đã chặn gửi AI do phát hiện mẫu lệnh đáng ngờ: ' + inj.hits.join(', ');
        return;
      }
      box.classList.remove('hidden');
      box.textContent = '⏳ Đang phân tích 5 Whys & Fishbone 6M bằng AI...';
      try {
        const aiText = await callAI({
          system: 'Bạn là chuyên gia phân tích nguyên nhân gốc rễ (RCA) trong kiểm toán nội bộ. Không suy đoán động cơ cá nhân và không bịa bằng chứng. Trình bày ngắn gọn bằng tiếng Việt: (1) Gợi ý 5 Whys, (2) Phân loại theo Fishbone 6M, (3) Câu hỏi phỏng vấn để xác minh.',
          userText: maskSensitiveText(payload),
          imagesBase64: []
        });
        box.textContent = unmaskSensitiveText(aiText);
      } catch (err) {
        box.textContent = '⚠️ Không gọi được AI: ' + (err.message || err);
      }
    }

    function exportRcaExcel() {
      if (typeof XLSX === 'undefined') return toast('Thư viện SheetJS chưa tải được.', 'warn');
      const rows = (APP.findings || []).map((f) => {
        const rca = f.rca_analysis || {};
        const fb = rca.fishbone || {};
        const whys = rca.whys || [];
        return {
          Ma_PH: f.id, Tieu_De: f.title || '', Muc_Do: f.risk || '',
          Why_1: whys[0] || '', Why_5_Goc_Re: whys[4] || '',
          Con_Nguoi: fb.people || '', Quy_Trinh: fb.process || '', Cong_Nghe: fb.tech || '',
          Du_Lieu: fb.data || '', Quan_Ly: fb.mgmt || '', Moi_Truong: fb.env || '',
          Cong_Fault_Tree: rca.faultGate || '—'
        };
      });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Ghi_Chu: 'Chưa có dữ liệu RCA' }]), 'RCA_Report');
      XLSX.writeFile(wb, `AuditPro_RCA_${new Date().toISOString().slice(0,10)}.xlsx`);
      toast('Đã xuất báo cáo Root Cause Analysis (.xlsx).', 'success');
    }
