// GENERATED from Kiemtoan/js-input-rules.js. Do not edit.
// AuditPro · Đọc AGENTS.md trước khi sửa. AP02 · Dùng chung đầu vào với kế toán, kiểm toán và đối chiếu Telegram.
// AuditPro • Boundary between localized user input and canonical stored data.
// Never apply localized grouping to stored JSON numbers, dates or XML quantities.
const AuditInput = (() => {
  const limit=Number.MAX_SAFE_INTEGER;
  function decimal(raw) {
    if(typeof raw==='number')return Number.isFinite(raw)&&Math.abs(raw)<=limit?raw:NaN;
    if(typeof raw!=='string'||raw.length>128||/[\r\n\t]/.test(raw))return NaN;
    let t=raw.trim().replace(/[\u00a0\u202f]/g,' ').replace(/^−/,'-');
    const currency=/^(?:vnd|vnđ|đ|₫|đồng)\s*|\s*(?:vnd|vnđ|đồng|đ|₫)$/iu;
    const bare=t.replace(currency,'').trim();
    const paren=bare.startsWith('(')&&bare.endsWith(')');
    const negative=paren||bare.startsWith('-');
    t=paren?bare.slice(1,-1).trim():bare.replace(/^[+-]/,'').trim();
    if(paren&&bare===raw.trim().replace(/[\u00a0\u202f]/g,' '))t=t.replace(currency,'').trim();
    let canonical;
    if(/^\d+$/.test(t))canonical=t;
    else if(/^[1-9]\d{0,2}(?: \d{3})+(?:[.,]\d+)?$/.test(t))canonical=t.replace(/ /g,'').replace(',','.');
    else if(/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(t))canonical=t.replace(/\./g,'').replace(',','.');
    else if(/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(t))canonical=t.replace(/,/g,'');
    else if(/^\d+[.,]\d+$/.test(t))canonical=t.replace(',','.');
    else return NaN;
    const n=Number(canonical);
    if(!Number.isFinite(n)||n>limit)return NaN;
    // Refuse decimals that Number would silently promote to whole dong or round away.
    if(canonical.includes('.')){
      const [whole,fraction]=canonical.split('.');
      const f=fraction.replace(/0+$/,'');
      if(f&&(f.length>15||n.toFixed(f.length)!==Number(whole)+'.'+f))return NaN;
    }
    return negative&&n!==0?-n:n;
  }

  function vnd(raw){
    const n=decimal(raw);
    return Number.isSafeInteger(n)?n:NaN;
  }

  function isISO(value){
    if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value)||value.startsWith('00'))return false;
    const time=Date.parse(value);
    return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
  }

  function date(raw){
    if(typeof raw!=='string')return '';
    const t=raw.trim();
    const m=/^(\d{1,2})([\/-])(\d{1,2})\2(\d{4})$/.exec(t);
    const iso=m?m[4]+'-'+m[3].padStart(2,'0')+'-'+m[1].padStart(2,'0'):t;
    return isISO(iso)?iso:'';
  }

  function dateFromText(raw){
    const m=String(raw??'').match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[\/-]\d{1,2}[\/-]\d{4})\b|ngày\s*(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})\b/iu);
    return !m?'':date(m[1]?m[1]+'/'+m[2]+'/'+m[3]:m[0]);
  }

  // Whole, already isolated money phrase. Reject an unparsed suffix, a repeated
  // magnitude or a fractional dong rather than computing from a partial match.
  function phrase(raw){
    if(typeof raw==='number')return vnd(raw);
    if(typeof raw!=='string'||raw.length>160)return NaN;
    let s=raw.normalize('NFC').trim().toLowerCase();
    const negative=/^(?:[−-]|(?:âm|am|lỗ|lo)\s)/.test(s);
    if(negative)s=s.replace(/^(?:[−-]|(?:âm|am|lỗ|lo)\s)\s*/,'');
    const simple=vnd(s);
    if(Number.isFinite(simple))return negative?(simple>=0?-simple:NaN):simple;
    let prev=Infinity,total=0;
    while(s){
      const m=/^(\d[\d., \u00a0\u202f]*?)\s*(triệu|trieu|tr|củ|cu|tỷ|ty|tỉ|ti|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnđ|vnd|đ|₫)(?:\s*(rưỡi|ruoi))?(?=\s|\d|$)/u.exec(s);
      if(!m)return NaN;
      const scale=/^(?:tỷ|ty|tỉ|ti)$/.test(m[2])?1e9:/^(?:triệu|trieu|tr|củ|cu)$/.test(m[2])?1e6:/^(?:nghìn|nghin|ngàn|ngan|k)$/.test(m[2])?1e3:1;
      if(scale>=prev||(m[3]&&scale===1))return NaN;
      const amount=decimal(m[1]);
      if(!Number.isFinite(amount))return NaN;
      const scaled=amount*scale+(m[3]?scale/2:0);
      if(!Number.isSafeInteger(Math.round(scaled))||Math.abs(scaled-Math.round(scaled))>Math.min(1e-6,Number.EPSILON*scaled))return NaN;
      total+=Math.round(scaled);
      if(!Number.isSafeInteger(total))return NaN;
      prev=scale;
      s=s.slice(m[0].length).trim();
      if(scale>1&&/^(?:đồng|dong|vnđ|vnd|đ|₫)$/.test(s))s='';
    }
    return negative?-total:total;
  }
  // Extract exactly one amount. Mask only recognized context, never search
  // for a smaller valid suffix inside an invalid numeric token.
  function questionMoney(raw){
    let s=String(raw).normalize('NFC').toLowerCase();
    if(/[$€¥£]|\b(?:usd|eur|jpy|gbp|cny|aud|cad|sgd|krw|thb)\b/.test(s))return NaN;
    for(const m of s.matchAll(/\b(?:\d{4}-\d\d-\d\d|\d{1,2}[-/]\d{1,2}[-/]\d{4})\b/g)){
      if(!date(m[0]))return NaN;
      s=s.replace(m[0],' ');
    }
    s=s.replace(/(?:tháng|thang)\s*\d{1,2}(?:\/20\d\d)?\b|(?:năm|nam)\s+20\d\d\b|\b(?:20\d\d-\d\d|\d{1,2}\/20\d\d)\b/gu,' ')
       .replace(/(?:người phụ thuộc|nguoi phu thuoc|npt)\s*(?:là|:|=)?\s*\d+\b|\d+\s*(?:người phụ thuộc|nguoi phu thuoc|npt|con\b)/gu,' ');
    const m=/\d[\d., \u00a0\u202f]*\d|\d/u.exec(s);
    if(!m)return NaN;
    const left=s.slice(0,m.index),right=s.slice(m.index+m[0].length);
    if(/\d|[\p{L}.,/]$|(?:[-−(]|âm|lỗ)\s*$/u.test(left))return NaN;
    const tail=right.match(/^(?:\s*(?:triệu|trieu|tr|củ|cu|tỷ|ty|tỉ|ti|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnđ|vnd|đ|₫|rưỡi|ruoi)(?!\p{L})|\s*\d[\d.,]*\d|\s*\d)*/u)[0];
    if(!tail&&(/^\p{L}/u.test(right)||!Number.isSafeInteger(vnd(m[0]))||vnd(m[0])<1000))return NaN;
    if(/\d/.test(right.slice(tail.length))||/^[.,]\d/.test(right))return NaN;
    if(/(?:[., ]\d{3}){2}/.test(m[0])&&/^\s*(?:tr|tỷ|tỉ|ty|ti|ng|k|củ)/u.test(tail))return NaN;
    return phrase(m[0]+tail);
  }
  function normVi(raw){
    return String(raw??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[đĐ]/g,'d').replace(/\s+/g,' ').trim();
  }
  function paymentKind(method) {
    if (typeof method !== 'string' && !Number.isSafeInteger(method)) return 'pending';
    const s = normVi(method);
    if (/^(?:thanh toan )?khong dung tien mat[.]?$/.test(s)) return 'noncash';
    if (/\b(chua|khong|not|unpaid|pending|failed|cho|huy|loi|that bai|du kien|tu choi|se|tra sau|tra cham)\b/.test(s)) return 'pending';
    const bank = /\b(?:tk\s*)?112\d*\b|\bchuyen\s*khoan\b|\bngan\s*hang\b|\bbank\b|\bck\b/.test(s);
    const cash = /\b(?:tk\s*)?111\d*\b|\btm\b|\btien\s*mat\b|\bcash\b/.test(s);
    return bank === cash ? 'pending' : bank ? 'bank' : 'cash';
  }
  function invoiceKey(raw){
    const s=String(raw??'').trim().toLowerCase().replace(/\s+/g,'');
    return /^\d+$/.test(s)?s.replace(/^0+(?=\d)/,''):s;
  }
  function localDateISO(d){
    const t=d?new Date(d):new Date();
    const ms=t.getTime()+7*3600000;
    return Number.isFinite(ms)?new Date(ms).toISOString().slice(0,10):'';
  }
  function bhxhCap(isoDate){
    const d=String(isoDate??'').slice(0,10);
    // Trần tháng = 20 × lương cơ sở (NĐ 38/2019, 24/2023, 73/2024, 161/2026).
    if (d && d < '2023-07-01') return 29800000;
    if (d && d < '2024-07-01') return 36000000;
    return (d&&d<'2026-07-01')?46800000:50600000;
  }
  const taxRules=Object.freeze({
    vat8Start:'2025-07-01',
    vat8End:'2026-12-31',
    vat8WarnFrom:'2026-12-25',
    nonCashVatStart:'2025-07-01',
    nonCashVatThreshold:5000000,
    legacyCashThreshold:20000000
  });
  // Ngưỡng sàng lọc GTGT trên giá gồm thuế. TT 219/2013 Điều 15 và NĐ 181/2025 Điều 26.
  function vatCashLimit(day){
    if(!isISO(day))return null;
    return day<taxRules.nonCashVatStart?taxRules.legacyCashThreshold:taxRules.nonCashVatThreshold;
  }
  function isVat8Active(isoDate){
    const d=String(isoDate??'').slice(0,10);
    return isISO(d)&&d>=taxRules.vat8Start&&d<=taxRules.vat8End;
  }
  function isVat8Transition(isoDate){
    const d=String(isoDate??'').slice(0,10);
    return isISO(d)&&d>=taxRules.vat8WarnFrom&&d<=taxRules.vat8End;
  }
  function decimalRatio(x){
      const [mantissa,e='0']=String(x).split('e');
      const [whole,frac='']=mantissa.split('.');
      const scale=frac.length-Number(e);
      return [BigInt(whole+frac)*10n**BigInt(Math.max(0,-scale)),10n**BigInt(Math.max(0,scale))];
  }
  // Exact positive magnitude, nearest dong. Caller applies the direction of misstatement.
  function roundedProduct(value,multiplier,divisor=1){
    if(![value,multiplier,divisor].every(n=>Number.isFinite(n)&&n>=0&&n<=limit)||!divisor)return NaN;
    const [v,w]=decimalRatio(value),[m,n]=decimalRatio(multiplier),[d,e]=decimalRatio(divisor);
    const den=w*n*d;
    const result=Number((2n*v*m*e+den)/(2n*den));
    return Number.isSafeInteger(result)?result:NaN;
  }
  function projectError(error,sample,population){
    if(![error,sample,population].every(x=>typeof x==='number'||typeof x==='string'&&/^[+-]?\d+(?:\.\d+)?$/.test(x.trim()))||
       !(Number(sample)>0)||Number(sample)>Number(population))return null;
    const n=roundedProduct(Math.abs(Number(error)),Number(population),Number(sample));
    return Number.isSafeInteger(n)?(Number(error)<0&&n?-n:n):null;
  }
  // AP03. New files use OM. Preserve historic PM-based CTT until an explicit save.
  function materialityLevels(overall,pmRatio=.75,cttRatio=.05,basis='OM'){
    if(![overall,pmRatio,cttRatio].every(x=>typeof x==='number'||typeof x==='string'&&/^\d+(?:\.\d+)?$/.test(x.trim())))return null;
    const om=Math.round(Number(overall)),pmPct=Number(pmRatio),cttPct=Number(cttRatio);
    if(!Number.isSafeInteger(om)||om<1||pmPct<.1||pmPct>.95||cttPct<.01||cttPct>.25||!['OM','PM'].includes(basis))return null;
    const pm=roundedProduct(om,pmPct),ctt=roundedProduct(basis==='PM'?pm:om,cttPct);
    if(pm<1||ctt>pm)return null;
    return {om,pm,ctt,pmPct,cttPct,basis};
  }
  // AP02. VND, percentage points. Derived tax only. Keep declared tax and review mismatches.
  // Half up once on VAT, including for gross prices. Independent Worker uses identical vectors.
  function vatVnd(amount,rate,included=false){
    if(!Number.isFinite(amount)||amount<0||amount>Number.MAX_SAFE_INTEGER||
       !Number.isFinite(rate)||rate<0||rate>100||typeof included!=='boolean')return NaN;
    if(!amount||!rate)return 0;
    if(Number.isInteger(amount)&&Number.isInteger(rate)&&amount<=90000000000000)
      return Math.round(amount*rate/(included?100+rate:100));
    // Exact decimal ratios avoid binary drift at half a dong.
    const [a,b]=decimalRatio(amount),[r,s]=decimalRatio(rate);
    const den=b*(100n*s+(included?r:0n));
    return Number((2n*a*r+den)/(2n*den));
  }
  // A rounded amount can match multiple rates. A unique arithmetic match is only a hint.
  function inferVatRate(net,tax){
    if(!Number.isSafeInteger(net)||net<=0||!Number.isSafeInteger(tax)||tax<=0)return null;
    const matches=[0,5,8,10].filter(r=>vatVnd(net,r)===tax);
    return matches.length===1?matches[0]:null;
  }
  // Monthly resident payroll. TT 111/2013, NQ 954/2020, NQ 110/2025 and Law 109/2025.
  // Bracket widths, not cumulative ceilings. Company overrides come from computePayroll.
  const pitDefault=Object.freeze({personal:15500000,dependent:6200000});
  const pitOld=[[5000000,5],[5000000,10],[8000000,15],[14000000,20],[20000000,25],[28000000,30],[Infinity,35]];
  const pitCurrent=[[10000000,5],[20000000,10],[30000000,20],[40000000,30],[Infinity,35]];
  function monthlyPit(income,insurance,dependents,day,personal,dependent){
    if(!isISO(day))return {error:'Ngày tính thuế không hợp lệ.'};
    const old=day<'2026-01-01';
    if(personal===undefined)personal=old?11000000:pitDefault.personal;
    if(dependent===undefined)dependent=old?4400000:pitDefault.dependent;
    if(![income,insurance,personal,dependent,dependents].every(n=>Number.isFinite(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER)||
       !Number.isInteger(dependents)||dependents*dependent>Number.MAX_SAFE_INTEGER)
      return {error:'Kiểm tra thu nhập, bảo hiểm, giảm trừ và số người phụ thuộc.'};
    const taxable=Math.max(0,income-insurance-personal-dependents*dependent);
    let remaining=taxable,tax=0;
    for(const [width,pct] of old?pitOld:pitCurrent){
      if(remaining<=0)break;
      const part=Math.min(remaining,width);
      tax+=part*pct/100;
      remaining-=part;
    }
    return {taxable,tax:Math.round(tax)};
  }
  function voucherParty(v) {
    return String(v.sellerMst || v.taxCode || v.party || v.partner || '').normalize('NFC').toLowerCase().replace(/[\s.\-]/g,'');
  }
  function voucherIdentity(v) {
    const party = voucherParty(v);
    const series = String(v.series || v.docSerial || '').toLowerCase().replace(/[\s-]/g,'').replace(/^[12](?=[a-z]\d{2}[a-z])/,'');
    return JSON.stringify([v.type,party,series,invoiceKey(v.docNo || v.code),String(v.docDate).slice(0,4)]);
  }
  // Kết chuyển thuế GTGT còn được khấu trừ qua các kỳ trước kỳ đang mở (theo tháng; kỳ dài hơn 45 ngày thì theo quý).
  function vatCarryForward(state) {
    let credit = Math.max(0, Math.round(Number(state.openingVatCredit) || 0));
    const start = state.periodStart;
    if (!start || !isISO(start)) return credit;
    const quarterly = state.periodEnd && (Date.parse(state.periodEnd) - Date.parse(start)) > 45 * 86400000;
    // Apply exactly the same eligibility, adjustments and duplicate rules to past periods.
    const periods = new Map();
    for (const v of state.vouchers) {
      if (!v || v.voided || !isISO(v.docDate) || v.docDate >= start) continue;
      const month = Number(v.docDate.slice(5, 7));
      const key = v.docDate.slice(0, 5) + (quarterly ? Math.ceil(month / 3) : v.docDate.slice(5, 7));
      if (!periods.has(key)) periods.set(key, []);
      periods.get(key).push(v);
    }
    for (const key of [...periods.keys()].sort()) {
      credit = summarizeVat(periods.get(key), credit).vatCredit;
    }
    return credit;
  }

  // Canonical stored values only. Localized numbers are parsed at import.
  function vatCategory(v) {
    const code=String(v.vatCode||'').trim().toUpperCase();
    const rate=typeof v.vatRate==='string'?v.vatRate.trim().toUpperCase():'';
    return ['KCT','KKKNT'].includes(code)?code:['KCT','KKKNT'].includes(rate)?rate:'';
  }
  function vatDataError(v) {
    const present=x=>x!=null && x!=='';
    const numeric=x=>typeof x==='number'||(typeof x==='string' && /^\d+(?:\.\d+)?$/.test(x.trim()));
    const money=x=>numeric(x)&&Number.isSafeInteger(Number(x))&&Number(x)>=0&&Number(x)<=9e13;
    if (!money(v.amount)||Number(v.amount)===0) return 'Số tiền phải là số nguyên đồng dương trong giới hạn lưu trữ.';
    if ([v.vatAmount,v.amountExVat].some(x=>present(x)&&!money(x))) return 'Tiền hàng và VAT phải là số nguyên đồng không âm.';
    const category=vatCategory(v);
    const coded=category&&typeof v.vatRate==='string'&&v.vatRate.trim().toUpperCase()===category;
    if (present(v.vatRate)&&!coded&&(!numeric(v.vatRate)||Number(v.vatRate)<0||Number(v.vatRate)>100)) return 'Thuế suất không hợp lệ.';
    const rate=coded?0:Number(v.vatRate||0);
    if(category&&rate!==0||rate===0&&Number(v.vatAmount)>0)return 'Mã miễn kê khai, 0% hoặc thiếu thuế suất không khớp tiền thuế.';
    const flags=[v.vatIncluded,v.amountIncludesVat].filter(x=>x!=null);
    if (flags.some(x=>typeof x!=='boolean')||new Set(flags).size>1) return 'Cần xác nhận giá đã gồm hay chưa gồm VAT.';
    const amt=Number(v.amount), net=Number(v.amountExVat), tax=Number(v.vatAmount);
    if (present(v.vatAmount)&&tax>amt) return 'Thuế GTGT vượt số tiền chứng từ.';
    if (present(v.amountExVat)) {
      const excluded=flags[0]===false;
      const expected=excluded?net:net+(present(v.vatAmount)?tax:vatVnd(net,rate));
      const reason=typeof v.vatMismatchReason==='string' && v.vatMismatchReason.trim();
      if (!reason && (excluded||present(v.vatAmount)||present(v.vatRate)) && expected!==amt)
        return 'Tiền chưa VAT và thuế không khớp số tiền chứng từ.';
      if (!reason && net>amt) return 'Tiền hàng vượt tổng chứng từ.';
    }
    return '';
  }

  function summarizeVat(vouchers, openingVatCredit, start, end, schedule) {
    let unsupportedInputCount=0;
    let vatIn = 0, vatOut = 0, invalidCount = 0, ignoredTypeCount = 0, outOfPeriodCount = 0;
    // BUG-TAX-01 (v9.73): khử trùng hóa đơn theo (loại + đối tác + số HĐ) khi tính
    // bảng kê chính thức; bản trùng bị TẠM LOẠI khỏi VAT và liệt kê riêng.
    const _seenInv = new Set();
    const duplicateVouchers = [];
    const expired8PctVouchers = [];
    const transition8PctVouchers = [];
    const unusualRateVouchers = [];
    let duplicateVatIn = 0, duplicateVatOut = 0, nonDeductibleCashVatIn = 0, pendingPaymentVatIn = 0;
    const nonDeductibleCashVouchers = [], pendingPaymentVouchers = [];
    const byRate = { 'KCT':0, 'KKKNT':0, '0%': 0, '5%': 0, '8%': 0, '10%': 0, 'Khác': 0 };
    const vatInByRate = { 'KCT':0, 'KKKNT':0, '0%': 0, '5%': 0, '8%': 0, '10%': 0, 'Khác': 0 };
    const vatOutByRate = { 'KCT':0, 'KKKNT':0, '0%': 0, '5%': 0, '8%': 0, '10%': 0, 'Khác': 0 };
    const invalidVouchers = [];
    const cashByDay = new Map();
    const inputs = [];
    vouchers.filter((v) => v && !v.voided).forEach((v) => {
      const category=vatCategory(v), r=category?0:Number(v.vatRate||0);
      const amt = Number(v.amount);
      const dateOk=isISO(v.docDate);
      if (dateOk && ((start && v.docDate < start) || (end && v.docDate > end))) { outOfPeriodCount++; return; }
      const error=dateOk?vatDataError(v):'Ngày chứng từ không hợp lệ.';
      if (error) {
        invalidCount++;
        invalidVouchers.push({id:v.id,code:v.docNo||v.code||v.id||'Thiếu mã',error});
        return;
      }
      const isSaleAdj = (v.type === 'Hàng bán bị trả lại' || v.type === 'Giảm giá hàng bán');
      const isBuyAdj = (v.type === 'Hàng mua trả lại' || v.type === 'Hàng mua bị trả lại' || v.type === 'Giảm giá hàng mua');
      if (v.type !== 'Hóa đơn đầu vào' && v.type !== 'Hóa đơn đầu ra' && !isSaleAdj && !isBuyAdj) { if (r > 0) ignoredTypeCount += 1; return; }
      const key = category || ([0,5,8,10].includes(r) ? `${r}%` : 'Khác');
      if (r === 8 && v.docDate > taxRules.vat8End) { expired8PctVouchers.push({ id: v.id, code: v.docNo || v.code || '', docDate: v.docDate }); }
      if (r === 8 && isVat8Transition(v.docDate)) { transition8PctVouchers.push({ id: v.id, code: v.docNo || v.code || '', docDate: v.docDate }); }
      if (r !== 0 && r !== 5 && r !== 8 && r !== 10) { unusualRateVouchers.push({ id: v.id, code: v.docNo || v.code || '', docDate: v.docDate, vatRate: r }); }
      const hasExVat = v.amountExVat !== undefined && v.amountExVat !== null && v.amountExVat !== '' && Number.isFinite(Number(v.amountExVat));
      const hasVatAmt = v.vatAmount !== undefined && v.vatAmount !== null && v.vatAmount !== '' && Number.isFinite(Number(v.vatAmount)) && Number(v.vatAmount) >= 0;
      const vatAmt = hasVatAmt
        ? Math.round(Number(v.vatAmount))
        : hasExVat
          ? vatVnd(Number(v.amountExVat),r)
          : (v.vatIncluded === false || v.amountIncludesVat === false)
            ? vatVnd(amt,r)
            : vatVnd(amt,r,true);
      if(vatAmt>amt){invalidCount++;return;}
      const _invParty = voucherParty(v);
      const _invKey = invoiceKey(v.docNo || v.code) ? voucherIdentity(v) : '';
      const isAdjustment=isBuyAdj||isSaleAdj;
      const sign=isAdjustment?-1:1;
      const net=hasExVat?Math.round(Number(v.amountExVat)):(v.vatIncluded===false||v.amountIncludesVat===false)?amt:amt-vatAmt;
      const row=schedule&&{v,out:isSaleAdj||v.type==='Hóa đơn đầu ra',rate:category||r,net:sign*net,gross:sign*((v.vatIncluded===false||v.amountIncludesVat===false)?amt+vatAmt:amt),original:sign*vatAmt,
        included:sign*vatAmt,note:'',status:isAdjustment?'Đã trừ điều chỉnh':'Đã tính vào tổng VAT'};
      if(row)schedule.push(row);
      if (_invKey && _seenInv.has(_invKey)) {
        if(row)Object.assign(row,{included:0,status:'NGHI TRÙNG — ĐÃ TẠM LOẠI khỏi tổng VAT'});
        duplicateVouchers.push({ id: v.id, sourceCode:v.code||v.docNo||v.id, code: v.docNo || v.code || '', type: v.type, docDate: v.docDate, amount: Math.round(amt), vatAmt });
        if (isBuyAdj||v.type === 'Hóa đơn đầu vào') duplicateVatIn += vatAmt; else duplicateVatOut += vatAmt;
        return;
      }
      if (_invKey && (v.type!=='Hóa đơn đầu vào'||key!=='Khác')) _seenInv.add(_invKey);
      if (isSaleAdj) {
        vatOut -= vatAmt;
        byRate[key] -= vatAmt;
        vatOutByRate[key] -= vatAmt;
        return;
      }
      if (isBuyAdj) {
        vatIn -= vatAmt;
        byRate[key] -= vatAmt;
        vatInByRate[key] -= vatAmt;
        return;
      }
      if (v.type === 'Hóa đơn đầu vào') {
        // BUG-NV-002: Không cộng thuế suất bất hợp lệ (ngoài 0/5/8/10%) vào thuế GTGT đầu vào khấu trừ
        if (r !== 0 && r !== 5 && r !== 8 && r !== 10) {
          unsupportedInputCount++;
          if(row)Object.assign(row,{included:0,status:'CẦN XÁC NHẬN · Thuế suất chưa được tính'});
          return;
        }
        const pmRaw = String(v.paymentMethod || v.payMethod || v.paymentType || '').trim();
        const kind = paymentKind(pmRaw);
        const isBank = kind==='bank'||kind==='noncash', isCash = kind==='cash';
        const day = isCash && _invParty ? _invParty + '|' + v.docDate : '';
        const gross = (v.vatIncluded === false || v.amountIncludesVat === false) ? amt + vatAmt : amt;
        if (day) cashByDay.set(day, (cashByDay.get(day) || 0) + gross);
        inputs.push({ v, day, gross, amt, vatAmt, key, isCash, isBank, pmRaw, row });
      }
      if (v.type === 'Hóa đơn đầu ra') { vatOut += vatAmt; byRate[key] += vatAmt; vatOutByRate[key] += vatAmt; }
    });
    // Aggregate only unique cash invoices with a known supplier on the same day.
    for (const { v, day, gross, amt, vatAmt, key, isCash, isBank, pmRaw, row } of inputs) {
      const limit=vatCashLimit(v.docDate);
      if (vatAmt>0 && !isBank && (gross >= limit || (day && cashByDay.get(day) >= limit))) {
        if(row)Object.assign(row,{included:0,
          status:isCash?'Đã loại khỏi VAT khấu trừ':'Chờ xác nhận thanh toán, chưa tính khấu trừ',
          note:(day&&gross<limit?'Gộp tiền mặt cùng ngày và nhà cung cấp':'Tiền mặt/chưa rõ thanh toán')+' ≥ '+limit.toLocaleString('vi-VN')+'đ'+(v.docDate>=taxRules.nonCashVatStart?' (NĐ 181/2025)':'')});
        const detail = { id: v.id, sourceCode:v.code||v.docNo||v.id, dayTotal:day?cashByDay.get(day):gross, limit, code: v.docNo || v.code || '', docDate: v.docDate, amount: gross, vatAmt, vatRate:Number(v.vatRate), paymentMethod: pmRaw, payLabel:pmRaw || "Chưa ghi hình thức TT" };
        if (isCash) {
          nonDeductibleCashVatIn += vatAmt;
          nonDeductibleCashVouchers.push(detail);
        } else {
          pendingPaymentVatIn += vatAmt;
          pendingPaymentVouchers.push(detail);
        }
        continue;
      }
      vatIn += vatAmt; byRate[key] += vatAmt; vatInByRate[key] += vatAmt;
    }
    const balance = vatOut - vatIn - openingVatCredit;
    return { unsupportedInputCount, openingVatCredit, vatIn, vatOut, vatPayable: balance > 0 ? balance : 0, vatCredit: balance < 0 ? -balance : 0, byRate, vatInByRate, vatOutByRate, invalidCount, invalidVouchers, ignoredTypeCount, outOfPeriodCount, duplicateCount: duplicateVouchers.length, duplicateVouchers, duplicateVatIn, duplicateVatOut, expired8PctVouchers, transition8PctVouchers, unusualRateVouchers, nonDeductibleCashVatIn, nonDeductibleCashCount: nonDeductibleCashVouchers.length, nonDeductibleCashVouchers, pendingPaymentVatIn, pendingPaymentCount: pendingPaymentVouchers.length, pendingPaymentVouchers };
  }


  // Shared FE and Worker entry point. Input is the current company only.
  function taxSummary(state){
    return summarizeVat(state.vouchers,vatCarryForward(state),state.periodStart,state.periodEnd);
  }

  // Exact ceiling on decimal units. Only the final VND revenue is rounded.
  function breakEven(fixed,price,variable){
    const values=[fixed,price,variable];
    if(!values.every(x=>typeof x==='number'||typeof x==='string'&&/^[+-]?\d+(?:\.\d+)?$/.test(x.trim()))||
       !values.every(x=>Number.isFinite(Number(x))&&Math.abs(Number(x))<=limit))
      return {ok:false,note:'Cần nhập đủ ba số hợp lệ. Nhập 0 nếu không phát sinh chi phí.'};
    const [f,p,v]=values.map(Number);
    if(f<0||p<0||v<0)return {ok:false,note:'Định phí, giá bán và biến phí không được âm.'};
    if(p<=v)return {ok:false,note:'Giá bán phải lớn hơn biến phí đơn vị để đạt điểm hòa vốn.'};
    const [a,b]=decimalRatio(f),[c,d]=decimalRatio(p),[e,g]=decimalRatio(v);
    const margin=c*g-e*d,den=b*margin;
    const bepQty=Number((a*d*g+den-1n)/den);
    const bepRevenue=roundedProduct(bepQty,p);
    if(!Number.isSafeInteger(bepRevenue))return {ok:false,note:'Điểm hòa vốn vượt giới hạn tính toán.'};
    const cm=Number(margin)/Number(d*g);
    return {ok:true,cm,cmRatio:Number((cm/p*100).toFixed(1)),bepQty,bepRevenue};
  }

  // Tax simulation only. Both callers supply the period and the income basis explicitly.
  function citAmount(income,rate){
    if(!Number.isFinite(income)||!Number.isFinite(rate)||rate<0||rate>100)return NaN;
    return roundedProduct(Math.max(0,income),rate,100);
  }
  function corporateTax(profitBeforeTax,rev,_periodYear,policy,wholeYear){
    const rawPrevRev=policy.prevYearRevenue;
    const yearOK=policy.prevRevenueYear===undefined||policy.prevRevenueYear===_periodYear-1;
    const hasPrevRev=yearOK&&(typeof rawPrevRev==='number'||typeof rawPrevRev==='string'&&/^\d+$/.test(rawPrevRev))&&
      Number.isSafeInteger(Number(rawPrevRev))&&Number(rawPrevRev)>=0;
    const prevRev=hasPrevRev?Number(rawPrevRev):null;
    const _isCitExempt2026 = hasPrevRev && prevRev <= 1000000000 && _periodYear >= 2026;
    const defaultRate = hasPrevRev && _periodYear>=2025
      ? (_isCitExempt2026 ? 0 : (prevRev <= 3000000000 ? 15 : (prevRev <= 50000000000 ? 17 : 20)))
      : 20;
    const rawRate=policy.citRatePct;
    const manual=policy.citRateOverride===true&&(typeof rawRate==='number'||typeof rawRate==='string')&&
      /^\d+(?:\.\d{1,2})?$/.test(String(rawRate))&&Number(rawRate)>0&&Number(rawRate)<=50;
    const citRatePct=manual?Number(rawRate):defaultRate;
    const citTierLabel=manual?citRatePct+'% theo cấu hình thủ công':
      !hasPrevRev?'20% tạm tính, chưa có doanh thu hợp lệ của năm trước':
      citRatePct+'% ước tính theo doanh thu năm '+(_periodYear-1)+', cần xác minh điều kiện áp dụng';
    const citBeforeReduction=citAmount(profitBeforeTax,citRatePct);
    const citReductionEligibleYear = (_periodYear === 2026 || _periodYear === 2027);
    const isCit30Eligible = Boolean(wholeYear && citReductionEligibleYear && rev > 0 && rev <= 10000000000 && citBeforeReduction > 0 && citRatePct > 0);
    const citReduction30 = isCit30Eligible ? roundedProduct(citBeforeReduction,30,100) : 0;
    const citAfterReduction = citBeforeReduction - citReduction30;
    const estimatedCit = citAfterReduction;
    const citLegalBasis = isCit30Eligible
      ? 'Nghị định 398/2026/NĐ-CP (Điều 3, hiệu lực 29/10/2026) — giảm 30% thuế TNDN cho DT ≤ 10 tỷ đồng, kỳ 2026–2027'
      : (_isCitExempt2026 && citRatePct === 0
        ? 'Nghị định 141/2026/NĐ-CP (hiệu lực 01/01/2026) — miễn thuế TNDN (0%) cho DT năm trước ≤ 1 tỷ đồng'
        : _periodYear<2025?'Mô phỏng theo cấu hình kỳ trước 2025, cần kiểm tra căn cứ áp dụng.':'Luật Thuế TNDN 67/2025/QH15');
    return {rawPrevRev,hasPrevRev,prevRev,_isCitExempt2026,manual,citRatePct,citTierLabel,citBeforeReduction,citReductionEligibleYear,isCit30Eligible,citReduction30,citAfterReduction,estimatedCit,citLegalBasis};
  }

  // Equal whole-dong periods. Residual dong go to the final period.
  function allocationPlan(total,months){
    if(![total,months].every(x=>Number.isSafeInteger(x)&&x>=0)||!months||total>9e13)return null;
    const monthly=Math.floor(total/months);
    return {monthly,last:total-monthly*(months-1)};
  }
  function monthlyDepreciation(asset){
    const cost=Number(asset?.cost),salvage=Number(asset?.salvage??0),n=Number(asset?.lifeMonths);
    const accumulated=Number(asset?.accumulated??asset?.accumDep??0);
    if(![cost,salvage,accumulated].every(x=>Number.isSafeInteger(x)&&x>=0)||cost>9e13)return 0;
    const plan=allocationPlan(cost-salvage,n);
    if(!plan)return 0;
    const remain=cost-salvage-accumulated;
    if(remain<=0)return 0;
    if(Number(asset.depMonths)>=n-1||remain<=plan.last)return remain;
    return Math.min(remain,plan.monthly);
  }
  function prepaid242(amount,months,ym){
    const total=Number(amount),n=Number(months);
    const plan=allocationPlan(total,n);
    if(![amount,months].every(x=>['string','number'].includes(typeof x)&&/^\d+$/.test(String(x)))||
       !plan||total<=0||typeof ym!=='string'||!isISO(ym+'-01')||n>(10000-Number(ym.slice(0,4)))*12-Number(ym.slice(5))+1)
      return {ok:false,error:'Cần số tiền nguyên đồng dương, số tháng nguyên dương và kỳ YYYY-MM hợp lệ.',rows:[]};
    const base=plan.monthly;
    const rows = [];
    let allocated = 0;
    const y0 = Number(ym.slice(0, 4)), m0 = Number(ym.slice(5, 7));
    for (let i = 0; i < n; i++) {
      const amt = i === n - 1 ? plan.last : base;
      allocated += amt;
      const idx = (m0 - 1) + i;
      const y = y0 + Math.floor(idx / 12);
      const m = (idx % 12) + 1;
      rows.push({ ym: String(y).padStart(4,'0') + '-' + String(m).padStart(2, '0'), amount: amt, remain: total - allocated });
    }
    return { ok: true, total, months: n, monthly: base, rows };
  }



  function stockIssue(method,layers,first,qty,value,out,unit){
    let cost=0,need=out;
    if(method==='FIFO'){
      while(need>0&&first<layers.length){
        const layer=layers[first],take=Math.min(need,layer.qty);
        layer.qty-=take;
        if(!layer.qty)first++;
        need-=take;
        cost+=take*layer.unit;
      }
    }
    if(need>0)cost+=need*(method==='SPECIFIC'?unit:qty>0?value/qty:0);
    const depleted=method!=='SPECIFIC'&&Math.abs(qty-out)<=8*Number.EPSILON*out;
    if(depleted&&method==='FIFO')first=layers.length;
    const remaining=depleted?0:value-cost;
    return {first,remaining,amount:Math.round(value)-Math.round(remaining)};
  }
  function stockQuote(pairs,out,method='FIFO'){
    const valid=x=>['string','number'].includes(typeof x)&&/^\d+(?:\.\d+)?$/.test(String(x).trim())&&Number(x)<=limit;
    if(!['FIFO','AVG'].includes(method)||!valid(out)||!Array.isArray(pairs)||
       pairs.some(row=>!Array.isArray(row)||row.length!==2||!valid(row[0])||!valid(row[1])))
      return {error:'Kiểm tra lớp tồn kho và số lượng xuất.'};
    let qty=0,value=0;
    const layers=pairs.map(([q,p])=>{qty+=Number(q);value+=q*p;return {qty:Number(q),unit:Number(p)};});
    if(!Number.isSafeInteger(Math.round(value))||qty>limit)return {error:'Tồn kho vượt giới hạn.'};
    if(Number(out)>qty+Number.EPSILON*Math.max(qty,Number(out))*Math.max(1,layers.length))
      return {error:'Số lượng xuất vượt tồn kho'};
    const x=stockIssue(method,layers,0,qty,value,Math.min(qty,Number(out)));
    const left=Math.abs(qty-out)<=8*Number.EPSILON*out?[]:method==='FIFO'?layers.slice(x.first):[{qty:qty-out,unit:qty?value/qty:0}];
    return {cost:x.amount,remainValue:Math.round(x.remaining),remainLayers:left.filter(r=>r.qty>0)
      .map(r=>[Number(r.qty.toPrecision(15)),r.unit])};
  }

  // Ledger amounts are integer hundredths until the report boundary.
  const isWipCostAcc=code=>/^(621|622|623|627)/.test(code);
  function isClosingEntry(j){
    const lines=Array.isArray(j?.lines)?j.lines:[];
    const has=prefix=>lines.some(l=>String(l?.account??'').trim().startsWith(prefix));
    return has('911')||(j?.isClosing===true&&!(has('154')&&has('632')));
  }
  function addResultLine(totals,account,net){
    const code=String(account).trim();
    if(/^[57]/.test(code))totals.income-=net;
    if(/^[68]/.test(code)&&!isWipCostAcc(code))totals.expense+=net;
    if(/^821/.test(code))totals.tax+=net;
  }
  function financialResult({income,expense,tax}){
    const net=income-expense;
    if(![income,expense,tax,net,net+tax].every(Number.isSafeInteger))throw new RangeError('Kết quả kinh doanh vượt giới hạn chính xác.');
    return {revenue:income/100,expenses:expense/100,netProfit:net/100,profitBeforeTax:(net+tax)/100,incomeTaxExpense:tax/100};
  }
  function sharePercent(part,total){
    return total>0?roundedProduct(part,1000,total)/10:0;
  }
  return Object.freeze({corporateTax,citAmount,allocationPlan,monthlyDepreciation,prepaid242,stockIssue,stockQuote,isWipCostAcc,isClosingEntry,addResultLine,financialResult,sharePercent,taxSummary,summarizeVat,vatCategory,vatDataError,voucherIdentity,breakEven,roundedProduct,projectError,materialityLevels,vatVnd,inferVatRate,monthlyPit,pitDefault,questionMoney,decimal,vnd,isISO,date,dateFromText,phrase,normVi,paymentKind,invoiceKey,localDateISO,bhxhCap,taxRules,vatCashLimit,isVat8Active,isVat8Transition});
})();
