    function goHome(e) {
      if (e && e.preventDefault) e.preventDefault();
      if (APP.liveStream && typeof stopLiveCamera === 'function') stopLiveCamera();
      switchTab('dashboard');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function switchTab(tabName) {
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
      const target = document.getElementById('view-' + tabName);
      if (target) target.classList.add('active');

      document.querySelectorAll('.tab-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === tabName);
      });

      window.scrollTo({ top: 0, behavior: 'instant' });
      if (tabName === 'dashboard') { refreshDashboard(); if (typeof renderSmartAlerts === 'function') renderSmartAlerts(); }
      if (tabName === 'audits') renderAudits();
      // Ensure every secondary view has an X close button back to dashboard
      if (tabName !== 'dashboard' && tabName !== 'accounting') {
        const _activeView = document.getElementById('view-' + tabName);
        if (_activeView && !_activeView.querySelector('.view-close-x')) {
          const _sh = _activeView.querySelector('.section-head');
          const _btnX = document.createElement('button');
          _btnX.type = 'button';
          _btnX.className = 'view-close-x';
          _btnX.setAttribute('aria-label', 'Đóng và về Tổng quan');
          _btnX.title = 'Đóng';
          _btnX.textContent = '✕';
          _btnX.onclick = () => switchTab('dashboard');
          if (_sh) {
            _sh.classList.add('section-head-with-close');
            _sh.appendChild(_btnX);
          } else {
            const _row = document.createElement('div');
            _row.style.cssText = 'display:flex;justify-content:flex-end;margin-bottom:8px;';
            _row.appendChild(_btnX);
            _activeView.insertBefore(_row, _activeView.firstChild);
          }
        }
      }
      if (tabName === 'accounting') {
        if (window.AccountingPro && typeof window.AccountingPro.render === 'function') {
          try {
            window.AccountingPro.render();
          } catch (accErr) {
            const apRoot = document.getElementById('accountingProRoot');
            if (apRoot) {
              apRoot.innerHTML = '<div style="padding:16px;border:1px solid #9fa8da;border-radius:12px;background:rgba(220,38,38,0.1);font-size:14px">'
                + '<strong>Lỗi hiển thị Accounting Pro:</strong> ' + esc(String(accErr && accErr.message || accErr)) + '</div>';
            }
          }
        } else {
          const apRoot = document.getElementById('accountingProRoot');
          if (apRoot) {
            apRoot.innerHTML = '<div style="padding:18px;border:1px solid #90b4d4;border-radius:12px;background:rgba(144,180,212,0.12);font-size:14px;line-height:1.5">'
              + '<strong>Chưa nạp được module Accounting Pro.</strong><br/>'
              + 'Nguyên nhân thường gặp: (1) chưa tải đủ file <code>accounting-pro.js</code> / <code>smart-scan-accounting.js</code> lên GitHub, hoặc (2) trình duyệt còn giữ cache cũ.<br/>'
              + '<button type="button" data-ap-act="reload" style="margin-top:10px;padding:10px 14px;border-radius:10px;background:#0f766e;color:#fff;font-weight:700;border:none">Tải lại bản mới nhất</button>'
              + '</div>';
          }
        }
      }
      if (tabName === 'scan') {
        if (typeof switchScanTab === 'function') switchScanTab('capture');
        populateAuditSelects();
        renderDocs();
        renderCrossCheckPicker();
      }
      if (tabName === 'findings') renderFindings();
      if (tabName === 'settings') renderSettings();
      if (tabName === 'intelligence') renderIntelligenceHub();
    }

    function switchScanTab(sub) {
      document.querySelectorAll('[data-scantab]').forEach((b) => {
        b.classList.toggle('active', b.dataset.scantab === sub);
      });
      ['capture', 'docs', 'crosscheck', 'anomaly', 'analytics', 'summarize', 'assistant'].forEach((t) => {
        const el = document.getElementById('scantab-' + t);
        if (el) el.classList.toggle('hidden', t !== sub);
      });
      if (sub === 'docs') renderDocs();
      if (sub === 'crosscheck') renderCrossCheckPicker();
      if (sub === 'anomaly') runAnomalyScan();
      if (sub === 'assistant') renderAssistantChat();
    }

    /* -------------------- Dashboard & Charts -------------------- */
    async function onRefreshDashboardClick(btn) {
      const el = btn || document.getElementById('btnRefreshDash');
      if (el && el.dataset.busy === '1') return;
      if (el) {
        el.dataset.busy = '1';
        el.disabled = true;
        el.textContent = 'Đang tải…';
      }
      try {
        refreshDashboard();
        let syncedCloud = false;
        let aiReadyCount = 0;
        if (typeof _hasCloudSessionReady === 'function' && _hasCloudSessionReady()) {
          if (typeof APP !== 'undefined' && APP && APP._cloudAiStatus) {
            APP._cloudAiStatus.checkedAt = 0;
          }
          const jobs = [];
          if (typeof checkCloudAiStatus === 'function') {
            jobs.push(checkCloudAiStatus().then((st) => {
              if (st && st.ok && Array.isArray(st.ready)) aiReadyCount = st.ready.length;
            }).catch(() => {}));
          }
          if (typeof cloudSyncPull === 'function') {
            jobs.push(Promise.resolve(cloudSyncPull(false, { silent: true })).then(() => {
              syncedCloud = true;
            }).catch(() => {}));
          }
          if (jobs.length) await Promise.all(jobs);
          refreshDashboard();
          updateHeaderStatus();
        }
        if (typeof toast === 'function') {
          if (syncedCloud || aiReadyCount > 0) {
            toast(`Đã làm mới${aiReadyCount ? ` • AI Cloud (${aiReadyCount})` : ''}`, 'success');
          } else {
            toast('Đã làm mới tổng quan', 'success');
          }
        }
      } catch (err) {
        if (typeof toast === 'function') toast('Không thể làm mới: ' + (err && err.message ? err.message : err), 'error');
      } finally {
        if (el) {
          el.disabled = false;
          el.dataset.busy = '0';
          el.textContent = 'Làm mới';
        }
      }
    }

    function refreshDashboard() {
      window.AuditProExperts?.renderBrief?.();
      const totalAudits = APP.audits.length;
      const inProgress = APP.audits.filter((a) => ['Thực địa', 'Soát xét', 'Báo cáo'].includes(a.status)).length;
      const completed = APP.audits.filter((a) => a.status === 'Hoàn thành').length;
      const openFindings = APP.findings.filter((f) => f.status !== 'Đã đóng');
      const highFindings = openFindings.filter((f) => f.risk === 'Cao').length;
      const overdueFindings = APP.findings.filter(isOverdue);

      document.getElementById('kpiGrid').innerHTML = `
        <div class="kpi navy">
          <div class="kpi-label">Cuộc kiểm toán</div>
          <div class="kpi-val">${totalAudits}</div>
          <div class="kpi-sub">${completed} hoàn thành • ${inProgress} đang chạy</div>
        </div>
        <div class="kpi warning">
          <div class="kpi-label">Phát hiện đang mở</div>
          <div class="kpi-val">${openFindings.length}</div>
          <div class="kpi-sub">${highFindings} mức rủi ro Cao</div>
        </div>
        <div class="kpi danger">
          <div class="kpi-label">Kiến nghị quá hạn</div>
          <div class="kpi-val">${overdueFindings.length}</div>
          <div class="kpi-sub">Cần đôn đốc xử lý</div>
        </div>
        <div class="kpi success">
          <div class="kpi-label">Chứng từ đã lưu</div>
          <div class="kpi-val">${APP.documents.length}</div>
          <div class="kpi-sub">Bằng chứng trong IndexedDB</div>
        </div>
      `;

      const avgProgress = totalAudits
        ? Math.round(APP.audits.reduce((s, a) => s + (Number(a.progress) || 0), 0) / totalAudits)
        : 0;
      document.getElementById('annualProgressText').textContent = avgProgress + '%';
      document.getElementById('annualProgressBar').style.width = avgProgress + '%';
      document.getElementById('annualProgressDesc').textContent =
        `Trung bình tiến độ ${totalAudits} cuộc kiểm toán trong kế hoạch năm 2026.`;

      renderCharts();
      renderOverdueList(overdueFindings);
    }

    function renderCharts() {
      if (typeof Chart === 'undefined') return;
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark' ||
        (!document.documentElement.getAttribute('data-theme') && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      const tickColor = isDark ? '#cbd5e1' : '#475569';
      const gridColor = isDark ? 'rgba(148,163,184,0.16)' : 'rgba(15,23,42,0.08)';

      const statuses = ['Lập kế hoạch', 'Thực địa', 'Soát xét', 'Báo cáo', 'Hoàn thành'];
      const statusCounts = statuses.map((s) => APP.audits.filter((a) => a.status === s).length);

      const ctx1 = document.getElementById('chartAuditStatus');
      if (ctx1) {
        if (APP.charts.status) APP.charts.status.destroy();
        APP.charts.status = new Chart(ctx1, {
          type: 'doughnut',
          data: {
            labels: statuses,
            datasets: [{
              data: statusCounts,
              backgroundColor: ['#64748b', '#2563eb', '#90b4d4', '#0284c7', '#059669'],
              borderWidth: 2,
              borderColor: isDark ? '#111c30' : '#ffffff'
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'bottom', labels: { color: tickColor, boxWidth: 12, font: { size: 11 } } }
            },
            cutout: '58%'
          }
        });
      }

      const risks = ['Cao', 'Trung bình', 'Thấp'];
      const riskCounts = risks.map((r) => APP.findings.filter((f) => f.risk === r).length);
      const ctx2 = document.getElementById('chartFindingRisk');
      if (ctx2) {
        if (APP.charts.risk) APP.charts.risk.destroy();
        APP.charts.risk = new Chart(ctx2, {
          type: 'bar',
          data: {
            labels: risks,
            datasets: [{
              label: 'Số phát hiện',
              data: riskCounts,
              backgroundColor: ['#9fa8da', '#90b4d4', '#059669'],
              borderRadius: 8,
              maxBarThickness: 54
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { ticks: { color: tickColor }, grid: { display: false } },
              y: { beginAtZero: true, ticks: { stepSize: 1, color: tickColor }, grid: { color: gridColor } }
            }
          }
        });
      }
    }

    function renderOverdueList(overdueFindings) {
      const box = document.getElementById('overdueList');
      const soon = APP.findings.filter((f) => f.status !== 'Đã đóng' && !isOverdue(f))
        .sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'))
        .slice(0, 2);
      const combined = [...overdueFindings, ...soon].slice(0, 3);

      if (!combined.length) {
        box.innerHTML = '<div class="empty">Không có kiến nghị quá hạn hoặc sắp đến hạn.</div>';
        return;
      }
      box.innerHTML = combined.map((f) => {
        const od = isOverdue(f);
        const rClass = f.risk === 'Cao' ? 'badge-cao' : f.risk === 'Trung bình' ? 'badge-tb' : 'badge-thap';
        return `
          <div class="chk-row" style="cursor:pointer;" data-ap-act="openFindingModal" data-ap-a1="${escJs(f.id)}">
            <div>
              <div style="font-weight:700; font-size:14px;">${esc(f.title)}</div>
              <div class="text-xs text-muted mt-2">${esc(f.owner || 'Chưa phân công')} • Hạn: ${fmtDate(f.due_date)}</div>
            </div>
            <div style="display:flex; flex-direction:column; align-items:flex-end; gap:4px; flex-shrink:0;">
              <span class="badge ${od ? 'badge-cao' : 'badge-info'}">${od ? 'Quá hạn' : f.status}</span>
              <span class="badge ${rClass}">${esc(f.risk)}</span>
            </div>
          </div>
        `;
      }).join('');
    }

    /* -------------------- Audits Module -------------------- */
    function statusBadgeClass(st) {
      if (st === 'Hoàn thành') return 'badge-thap';
      if (st === 'Soát xét') return 'badge-tb';
      if (st === 'Thực địa') return 'badge-navy';
      if (st === 'Báo cáo') return 'badge-info';
      return 'badge-muted';
    }
