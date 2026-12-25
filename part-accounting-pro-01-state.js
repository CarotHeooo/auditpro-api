
  const AUTO_BACKUP_KEY = 'auditpro_accounting_auto_backups_v1';
  function autoBackupKeyForWorkspace(wsId) {
    const id = String(wsId || getActiveWorkspaceId() || 'default').trim() || 'default';
    return id === 'default' ? AUTO_BACKUP_KEY : `${AUTO_BACKUP_KEY}_ws_${id}`;
  }
  function r2KeyForWorkspace(wsId) {
    const raw = String(wsId || getActiveWorkspaceId() || 'default').trim() || 'default';
    const id = /^[a-zA-Z0-9_-]{1,64}$/.test(raw) ? raw : 'default';
    return id === 'default' ? 'accounting-pro/state-latest.json' : `accounting-pro/ws_${id}/state-latest.json`;
  }
  function getStorage() {
    try { return global.localStorage || (typeof localStorage !== 'undefined' ? localStorage : null); } catch (e) { return null; }
  }
  const SCHEMA_VERSION = 1;

  const VOUCHER_TYPES = [
    'Phiếu thu', 'Phiếu chi', 'Giấy báo Nợ', 'Giấy báo Có', 'Ủy nhiệm chi',
    'Hóa đơn đầu vào', 'Hóa đơn đầu ra', 'Phiếu nhập kho', 'Phiếu xuất kho',
    'Biên bản giao nhận', 'Chứng từ tiền lương', 'Chứng từ tài sản cố định',
    'Chứng từ phân bổ', 'Chứng từ kết chuyển', 'Chứng từ điều chỉnh', 'Chứng từ khác'
  ];

  const REGIMES = {
    TT99_2025: {
      id: 'TT99_2025',
      label: 'Thông tư 99/2025/TT-BTC (DN lớn/tiêu chuẩn)',
      note: 'Áp dụng cho chế độ kế toán doanh nghiệp thay thế TT 200/2014 theo cấu hình người dùng. Có thể khóa/bổ sung tài khoản chi tiết phù hợp đơn vị.'
    },
    TT133_2016: {
      id: 'TT133_2016',
      label: 'Thông tư 133/2016/TT-BTC (DN nhỏ & vừa)',
      note: 'Phù hợp doanh nghiệp nhỏ và vừa. Không tự ý gộp chung với chế độ TT 99/2025.'
    },
    TT200_2014: {
      id: 'TT200_2014',
      label: 'Thông tư 200/2014/TT-BTC (Kế toán DN — đối chiếu kỳ cũ)',
      note: 'Dùng đối chiếu sổ sách, báo cáo tài chính các kỳ trước khi chuyển sang TT 99/2025/TT-BTC.'
    },
    TT132_2018: {
      id: 'TT132_2018',
      label: 'Thông tư 132/2018/TT-BTC (DN siêu nhỏ)',
      note: 'Hướng dẫn chế độ kế toán đơn giản áp dụng cho doanh nghiệp siêu nhỏ.'
    },
    TT88_2021: {
      id: 'TT88_2021',
      label: 'Thông tư 88/2021/TT-BTC (Hộ kinh doanh, cá nhân KD)',
      note: 'Chế độ kế toán áp dụng cho hộ kinh doanh, cá nhân kinh doanh nộp thuế theo phương pháp kê khai.'
    },
    TT90_2026: {
      id: 'TT90_2026',
      label: 'Thông tư 90/2026/TT-BTC (Đăng ký thuế — từ 01/07/2026)',
      note: 'Thay thế TT 86/2024/TT-BTC, bãi bỏ Điều 10 TT 40/2025/TT-BTC. Đối chiếu MST 10/13 số, số định danh cá nhân (VNeID), TMĐT/NCCNN, trạng thái 09 & 52 biểu mẫu mới (01-ĐKT, 03-ĐKT, 08-MST...).'
    },
    TT45_2013: {
      id: 'TT45_2013',
      label: 'Thông tư 45/2013/TT-BTC (Quản lý & khấu hao TSCĐ)',
      note: 'Hướng dẫn chế độ quản lý, sử dụng và trích khấu hao tài sản cố định phục vụ đối chiếu nguyên giá & thời gian khấu hao.'
    },
    TT08_2021: {
      id: 'TT08_2021',
      label: 'Thông tư 08/2021/TT-BTC (Chuẩn mực KTNB Việt Nam)',
      note: 'Chuẩn mực kiểm toán nội bộ Việt Nam hướng dẫn thi hành NĐ 05/2019/NĐ-CP về nguyên tắc đạo đức, tính độc lập và thực hiện kiểm toán nội bộ.'
    },
    CUSTOM: {
      id: 'CUSTOM',
      label: 'Chế độ tùy chỉnh theo chính sách đơn vị',
      note: 'Cho phép doanh nghiệp tự thiết lập và kiểm soát danh mục tài khoản riêng.'
    }
  };

  function seedAccountsForRegime(regimeId) {
    const base = [
      { code: '111', name: 'Tiền mặt', group: '1', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '1111', name: 'Tiền Việt Nam', group: '1', level: 2, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '112', name: 'Tiền gửi ngân hàng', group: '1', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '1121', name: 'Tiền Việt Nam tại NH', group: '1', level: 2, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '131', name: 'Phải thu của khách hàng', group: '1', level: 1, nature: 'B', active: true, openD: 0, openC: 0 },
      { code: '133', name: 'Thuế GTGT được khấu trừ', group: '1', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '1331', name: 'Thuế GTGT được khấu trừ của HHDV', group: '1', level: 2, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '141', name: 'Tạm ứng', group: '1', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '152', name: 'Nguyên liệu, vật liệu', group: '1', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '154', name: 'Chi phí SXKD dở dang', group: '1', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '155', name: 'Thành phẩm', group: '1', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '156', name: 'Hàng hóa', group: '1', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '211', name: 'Tài sản cố định hữu hình', group: '2', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '214', name: 'Hao mòn tài sản cố định', group: '2', level: 1, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '242', name: 'Chi phí trả trước', group: '2', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '331', name: 'Phải trả cho người bán', group: '3', level: 1, nature: 'B', active: true, openD: 0, openC: 0 },
      { code: '333', name: 'Thuế và các khoản phải nộp NN', group: '3', level: 1, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '3331', name: 'Thuế GTGT phải nộp', group: '3', level: 2, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '3334', name: 'Thuế thu nhập doanh nghiệp', group: '3', level: 2, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '3335', name: 'Thuế thu nhập cá nhân', group: '3', level: 2, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '334', name: 'Phải trả người lao động', group: '3', level: 1, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '338', name: 'Phải trả, phải nộp khác', group: '3', level: 1, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '3382', name: 'Kinh phí công đoàn', group: '3', level: 2, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '3383', name: 'Bảo hiểm xã hội', group: '3', level: 2, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '3388', name: 'Phải trả, phải nộp khác', group: '3', level: 2, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '3384', name: 'Bảo hiểm y tế', group: '3', level: 2, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '3386', name: 'Bảo hiểm thất nghiệp', group: '3', level: 2, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '341', name: 'Vay và nợ thuê tài chính', group: '3', level: 1, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '411', name: 'Vốn đầu tư của chủ sở hữu', group: '4', level: 1, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '421', name: 'Lợi nhuận sau thuế chưa phân phối', group: '4', level: 1, nature: 'B', active: true, openD: 0, openC: 0 },
      { code: '511', name: 'Doanh thu bán hàng và CCDV', group: '5', level: 1, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '515', name: 'Doanh thu hoạt động tài chính', group: '5', level: 1, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '632', name: 'Giá vốn hàng bán', group: '6', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '635', name: 'Chi phí tài chính', group: '6', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '711', name: 'Thu nhập khác', group: '7', level: 1, nature: 'C', active: true, openD: 0, openC: 0 },
      { code: '811', name: 'Chi phí khác', group: '8', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '821', name: 'Chi phí thuế TNDN', group: '8', level: 1, nature: 'D', active: true, openD: 0, openC: 0 },
      { code: '911', name: 'Xác định kết quả kinh doanh', group: '9', level: 1, nature: 'B', active: true, openD: 0, openC: 0 }
    ];
    if (regimeId === 'TT133_2016') {
      base.push({ code: '642', name: 'Chi phí quản lý kinh doanh', group: '6', level: 1, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '6421', name: 'Chi phí bán hàng', group: '6', level: 2, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '6422', name: 'Chi phí quản lý doanh nghiệp', group: '6', level: 2, nature: 'D', active: true, openD: 0, openC: 0 });
    } else {
      base.push({ code: '621', name: 'Chi phí NVL trực tiếp', group: '6', level: 1, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '622', name: 'Chi phí nhân công trực tiếp', group: '6', level: 1, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '627', name: 'Chi phí sản xuất chung', group: '6', level: 1, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '641', name: 'Chi phí bán hàng', group: '6', level: 1, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '642', name: 'Chi phí quản lý doanh nghiệp', group: '6', level: 1, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '6421', name: 'Chi phí nhân viên quản lý', group: '6', level: 2, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '6422', name: 'Chi phí vật liệu quản lý', group: '6', level: 2, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '6423', name: 'Chi phí đồ dùng văn phòng', group: '6', level: 2, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '6424', name: 'Chi phí khấu hao TSCĐ', group: '6', level: 2, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '6427', name: 'Chi phí dịch vụ mua ngoài', group: '6', level: 2, nature: 'D', active: true, openD: 0, openC: 0 });
      base.push({ code: '6428', name: 'Chi phí bằng tiền khác', group: '6', level: 2, nature: 'D', active: true, openD: 0, openC: 0 });
    }
    if (regimeId === 'TT99_2025') {
      // AP-20: Đồng bộ tên đổi & bổ sung các TK mới theo Phụ lục II Thông tư 99/2025/TT-BTC (hiệu lực 01/01/2026)
      const renames = {
        '112': 'Tiền gửi không kỳ hạn',
        '155': 'Sản phẩm',
        '242': 'Chi phí chờ phân bổ'
      };
      base.forEach((a) => { if (renames[a.code]) a.name = renames[a.code]; });
      const extra99 = [
        { code: '158', name: 'Nguyên liệu, vật tư tại kho bảo thuế', group: '1', level: 1, nature: 'D' },
        { code: '215', name: 'Tài sản sinh học', group: '2', level: 1, nature: 'D' },
        { code: '2295', name: 'Dự phòng tổn thất tài sản sinh học', group: '2', level: 2, nature: 'C' },
        { code: '2413', name: 'Sửa chữa, bảo dưỡng định kỳ TSCĐ', group: '2', level: 2, nature: 'D' },
        { code: '2414', name: 'Nâng cấp, cải tạo TSCĐ', group: '2', level: 2, nature: 'D' },
        { code: '244', name: 'Ký quỹ, ký cược', group: '2', level: 1, nature: 'D' },
        { code: '332', name: 'Phải trả cổ tức, lợi nhuận', group: '3', level: 1, nature: 'C' },
        { code: '419', name: 'Cổ phiếu mua lại của chính mình', group: '4', level: 1, nature: 'D' }
      ];
      extra99.forEach((x) => {
        if (!base.some((a) => a.code === x.code)) {
          base.push(Object.assign({}, x, { active: true, openD: 0, openC: 0 }));
        }
      });
    }
    return base.sort((a, b) => a.code.localeCompare(b.code));
  }

  function lastDayOfMonth(ym) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
    if (!m) return String(ym || '') + '-28';
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = new Date(y, mo, 0).getDate();
    return `${m[1]}-${m[2]}-${String(d).padStart(2, '0')}`;
  }

  const MAX_SAFE_MONEY = 9e13; // 90 nghìn tỷ (x100 <= MAX_SAFE_INTEGER)

  function isValidIsoDate(str) {
    const s = String(str || '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return false;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === mo && dt.getUTCDate() === d;
  }

  function isSafeMoneyAmount(val) {
    const n = Number(val);
    return Number.isFinite(n) && Math.abs(n) <= MAX_SAFE_MONEY;
  }

  function toMinor(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.round((n + Math.sign(n) * Number.EPSILON) * 100);
  }

  function fromMinor(minor) {
    return Math.round(minor) / 100;
  }

  function isPeriodLocked(dateOrYm) {
    if (!state) return false;
    const ym = String(dateOrYm || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) return false;
    return Array.isArray(state.lockedPeriods) && state.lockedPeriods.some((p) => p && p.period === ym);
  }

  function lockPeriod(ym, actor) {
    if (!state) loadState();
    const p = String(ym || '').slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p)) return { ok: false, error: 'Kỳ kế toán không đúng định dạng YYYY-MM (tháng 01-12).' };
    if (!Array.isArray(state.lockedPeriods)) state.lockedPeriods = [];
    if (isPeriodLocked(p)) return { ok: false, error: `Kỳ ${p} đã bị khóa trước đó.` };
    const closing = computeClosingChecklist(p);
    if (!closing.readyToLock) return { ok: false, error: `Chưa thể khóa kỳ ${p}: còn ${closing.failCount} mục lỗi nặng trong checklist khóa sổ.`, checklist: closing };
    createAutoBackup('Trước khi khóa kỳ ' + p);
    const entry = { period: p, lockedBy: String(actor || 'Người dùng').trim(), lockedAt: new Date().toISOString() };
    state.lockedPeriods.push(entry);
    addAccLog('Khóa kỳ kế toán', `Đã khóa kỳ ${p} bởi ${entry.lockedBy}`);
    if (!saveState()) { state.lockedPeriods = state.lockedPeriods.filter((x) => x !== entry); return { ok: false, error: 'Không lưu được trạng thái khóa kỳ (bộ nhớ đầy).' }; }
    return { ok: true, lock: entry };
  }

  function unlockPeriod(ym, actor, reason) {
    if (!state) loadState();
    const p = String(ym || '').slice(0, 7);
    const r = String(reason || '').trim();
    if (!r) return { ok: false, error: 'Bắt buộc nhập lý do mở khóa kỳ kế toán để lưu vết kiểm toán.' };
    if (!Array.isArray(state.lockedPeriods)) state.lockedPeriods = [];
    const idx = state.lockedPeriods.findIndex((x) => x && x.period === p);
    if (idx < 0) return { ok: false, error: `Kỳ ${p} hiện chưa bị khóa.` };
    createAutoBackup('Trước khi mở khóa kỳ ' + p);
    const removed = state.lockedPeriods.splice(idx, 1)[0];
    addAccLog('Mở khóa kỳ kế toán', `Đã mở khóa kỳ ${p} bởi ${String(actor || 'Người dùng').trim()} • Lý do: ${r}`);
    if (!saveState()) { state.lockedPeriods.splice(idx, 0, removed); return { ok: false, error: 'Không lưu được trạng thái mở khóa (bộ nhớ đầy).' }; }
    return { ok: true, period: p };
  }

  function setActivePeriod(ym) {
    if (!state) loadState();
    const p = String(ym || '').trim();
    if (!/^\d{4}-\d{2}$/.test(p)) return { ok: false, error: 'Định dạng kỳ kế toán phải là YYYY-MM (VD: 2026-12).' };
    const start = p + '-01';
    const end = lastDayOfMonth(p);
    if (!isValidIsoDate(start) || !isValidIsoDate(end)) return { ok: false, error: 'Kỳ kế toán không hợp lệ: ' + p };
    const before={periodLabel:state.periodLabel,periodStart:state.periodStart,periodEnd:state.periodEnd,logs:state.logs.slice()};
    const prev = state.periodLabel;
    state.periodLabel = p;
    state.periodStart = start;
    state.periodEnd = end;
    addAccLog('Đổi kỳ kế toán', `${prev || '—'} → ${p} (${start} đến ${end})`);
    if (!saveState()) { Object.assign(state,before); return {ok:false,error:'Chưa đổi kỳ. Kiểm tra dung lượng và tải lại dữ liệu.'}; }
    return { ok: true, period: p, periodStart: start, periodEnd: end };
  }

  function defaultState() {
    const today = todayISO();
    const period = today.slice(0, 7);
    return {
      schemaVersion: SCHEMA_VERSION,
      regime: 'TT99_2025',
      periodStart: period + '-01',
      periodEnd: lastDayOfMonth(period),
      periodLabel: period,
      lockedPeriods: [],
      invMethod: 'AVG', // AVG | FIFO | SPECIFIC
      invMethodLocked: false,
      agingBuckets: [30, 60, 90],
      payrollPolicy: {
        effectiveDate: '2026-01-01',
        empBhxhPct: 8, empBhytPct: 1.5, empBhtnPct: 1,
        orgBhxhPct: 17.5, orgBhytPct: 3, orgBhtnPct: 1,
        personalDeduction: 15500000,
        dependentDeduction: 6200000,
        region: 'I',
        insCapBhxhBhyt: 50600000,
        insCapBhtn: 106200000,
        bhtnCapsByEffectiveDate: [
          { from: '2026-01-01', I: 106200000, II: 94600000, III: 82800000, IV: 74000000 },
          { from: '2027-01-01', I: 114000000, II: 101600000, III: 89000000, IV: 80800000 }
        ],
        note: 'Giảm trừ gia cảnh từ kỳ tính thuế 2026: 15,5tr bản thân, 6,2tr/người phụ thuộc (NQ 110/2025/UBTVQH15; Luật TNCN 109/2025/QH15). Trần BHTN = 20x lương tối thiểu vùng (2026 theo NĐ 293/2025/NĐ-CP; từ 01/01/2027 tăng theo vùng).'
      },
      taxPolicy: {
        citRatePct: 20,
        effectiveDate: '2026-01-01',
        note: 'Thuế suất TNDN phổ thông 20%; DN doanh thu năm trước liền kề <=3 tỷ: 15%, >3-50 tỷ: 17% (Luật TNDN 67/2025/QH15, từ kỳ 2025). Cần chuyên gia thuế xác nhận chi phí không được trừ và ưu đãi.'
      },
      accounts: seedAccountsForRegime('TT99_2025'),
      vouchers: [],
      journalEntries: [],
      bankAccounts: [{ id: 'ba_1', name: 'Tài khoản thanh toán chính', bank: 'Vietcombank', number: '0011000000001', glCode: '1121' }],
      bankStatements: [],
      arApItems: [],
      inventoryItems: [],
      inventoryTxns: [],
      fixedAssets: [],
      payrollRows: [],
      costingRuns: [],
      mgmtEntries: [],
      auditLinks: [],
      workingPapers: [],
      logs: [],
      selfReview: {},
      lastAutoBackupAt: '',
      updatedAt: ''
    };
  }

  let state = null;
  let activeModule = 'overview';
  let searchQuery = '';
  let aiChatHistory = [];
  let aiChatBusy = false;
  let aiUseLocalOnly = false;

  const MODULES = [
    { id: 'overview', ico: '📊', title: 'Tổng quan', sub: 'KPI, tìm kiếm & lối tắt' },
    { id: 'ai', ico: '🤖', title: 'AI Kế toán', sub: 'Chẩn đoán & cầu nối AuditPro' },
    { id: 'smart_scan', ico: '📷', title: 'Smart Scan', sub: 'Quét, OCR, kiểm tra & gợi ý ĐK' },
    { id: 'coa', ico: '🗂️', title: 'Tài khoản (CoA)', sub: 'Hệ thống TK Loại 0–9' },
    { id: 'vouchers', ico: '🧾', title: 'Chứng từ', sub: '16 loại, lọc & kiểm tra' },
    { id: 'journal', ico: '⚖️', title: 'Hạch toán Nợ/Có', sub: 'Bút toán kép & mẫu nhanh' },
    { id: 'cashbank', ico: '🏦', title: 'Tiền & Ngân hàng', sub: 'Quỹ, NH & đối chiếu sao kê' },
    { id: 'arap', ico: '🤝', title: 'Công nợ & Aging', sub: 'Phải thu 131 / Phải trả 331' },
    { id: 'inventory', ico: '📦', title: 'Hàng tồn kho', sub: 'BQGQ, FIFO, Đích danh' },
    { id: 'assets', ico: '🏢', title: 'Tài sản cố định', sub: 'Ghi tăng/giảm & khấu hao' },
    { id: 'payroll', ico: '👥', title: 'Tiền lương', sub: 'BHXH/BHYT/BHTN & TNCN' },
    { id: 'tax', ico: '🧮', title: 'Thuế', sub: 'GTGT, TNDN, TNCN & nguồn' },
    { id: 'costing', ico: '🏭', title: 'Giá thành', sub: '621/622/627 & WIP' },
    { id: 'ledgers', ico: '📚', title: 'Sổ kế toán', sub: 'NKC, Sổ cái, Quỹ, Kho' },
    { id: 'reports', ico: '📈', title: 'BCTC', sub: 'CĐPS, CĐKT, KQKD, LCTT' },
    { id: 'auditmatrix', ico: '🧭', title: 'Ma trận kiểm toán', sub: 'Assertions • Trọng yếu • Cỡ mẫu • Ký soát xét' },
    { id: 'mgmt', ico: '🎯', title: 'QT & Hòa vốn', sub: 'Bộ phận, biên LN & BEP' }
  ];

