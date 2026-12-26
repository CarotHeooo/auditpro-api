
  // A dossier is a view of source records. Never sum alternative copies or post the supporting papers twice.
  const caseRoles = {vat_in:'invoice',vat_out:'invoice',einvoice:'invoice',sales_invoice:'invoice',
    stock_in:'stock',stock_out:'stock',payment_order:'payment',payment:'payment',receipt:'payment',
    payment_voucher:'payment',debit_note:'payment',credit_note:'payment',contract:'contract',bank_statement:'bank'};
  const roleNames = {invoice:'Hóa đơn',stock:'Phiếu kho',payment:'Thanh toán',contract:'Hợp đồng',bank:'Sao kê'};
  const cf = (r,k) => getFieldVal(r,k).trim();
  const refKey = s => String(s||'').trim().toUpperCase().replace(/\s/g,'');
  const taxKey = s => String(s||'').replace(/[.\s-]/g,'');
  const caseRole = r => caseRoles[r.docTypeId] || '';
  const caseMoney = (r,k) => {
    const v=cf(r,k);
    if(!/^(?:\d+|\d{1,3}(?:[., ]\d{3})+)$/.test(v)) return null;
    const n=Number(v.replace(/[., ]/g,''));
    return Number.isSafeInteger(n)?n:null;
  };
  const caseRecords = (owner=currentProfileId()) => (store.records||[]).filter(r=>r.profileId===owner && r.batchSource);
  const refNo = r => refKey(cf(r,'invoiceRef'));
  const evidenceLabel = r => r ? [r.title,cf(r,'docNo'),r.id].filter(Boolean).join(' · ') : 'CẦN XÁC NHẬN';
  const invoiceNumber = r => refKey(cf(r,'docNo'));
  const caseTypes = [
    [/^phieu nhap kho/,'stock_in'],[/^phieu xuat kho/,'stock_out'],[/^sao ke|^bank statement/,'bank_statement'],
    [/^uy nhiem chi/,'payment_order'],[/^phieu chi/,'payment'],[/^phieu thu/,'receipt'],[/^hop dong/,'contract'],
    [/^giay bao no/,'debit_note'],[/^giay bao co/,'credit_note'],[/^chung tu thanh toan/,'payment_voucher']
  ];
  function setCaseType(r,id){
    const t=DOC_TYPES.find(d=>d.id===id);
    if(t){ r.docTypeId=id;r.docTypeName=t.name; }
  }
  function learnedKey(r){
    const party=taxKey(cf(r,r.docTypeId==='vat_out'?'buyerMst':'sellerMst'));
    const first=normText((r.rawText||'').replace(/^\[(Trang|Tệp:)[^\]]*\]\s*/i,'').split('\n')[0]).slice(0,100);
    const own=taxKey(currentCompanyMst());
    return party && own && first ? JSON.stringify([currentProfileId(),own,party,first,global.AccountingPro?.getState()?.regime]) : '';
  }
  function labelPairs(r){
    return r.rawText.split(/\r?\n/).map(line=>line.match(/^([^:]{3,55}):\s*([\w.,\/-]{1,35})\s*$/))
      .filter(Boolean).map(m=>({label:normText(m[1]),value:m[2]}));
  }
  function learnLabels(r){
    const labels={};
    for(const k of ['docNo','series','subtotal','total','vatAmount']){
      if(!r.fields[k]?.verified || !cf(r,k))continue;
      const norm=v=>['docNo','series'].includes(k)?refKey(v):v.replace(/[., ]/g,'');
      const rows=labelPairs(r).filter(x=>norm(x.value)===norm(cf(r,k)));
      if(rows.length===1)labels[k]=rows[0].label;
    }
    return labels;
  }
  function prepareCase(r){
    if(!r.batchSource)return;
    if(r.xmlData){
      const xml=r.xmlData;
      for(const [k,v] of Object.entries({sellerMst:xml.sellerTax,buyerMst:xml.buyerTax,paymentMethod:xml.paymentMethod,series:xml.symbol})){
        if(v && !r.fields[k]?.verified)r.fields[k]=makeField(v,98,null,'xml');
      }
      if(!/<(?:\w+:)?TSuat[ >]/i.test(r.rawText) && !r.fields.vatRate?.verified)r.fields.vatRate=makeField('',0);
      const source=r.rawText.split('--- XML GỐC ---').pop();
      for(const [key,tag] of Object.entries({total:'TgTTTBSo',subtotal:'TgTCThue',vatAmount:'TgTThue'})){
        const raw=_xmlTag(source,tag);
        if(!raw && !r.fields[key]?.verified)r.fields[key]=makeField('',0);
        else if(/^[-(]/.test(raw))r.incomplete=true;
      }
      if(!/^\d+%$/.test(_xmlTag(source,'TSuat')) && !r.fields.vatRate?.verified)r.fields.vatRate=makeField('',0);
      if(xml.hasMixedRates||xml.currency!=='VND'||!_xmlTag(source,'DVTTe'))r.incomplete=true;
    }
    const body=String(r.rawText||'').replace(/^\[(Trang|Tệp:)[^\]]*\]\s*/i,'');
    const header=normText(body.split('\n')[0]);
    const hit=caseTypes.find(pair=>pair[0].test(header));
    const own=taxKey(currentCompanyMst());
    const sale=own && taxKey(cf(r,'sellerMst'))===own;
    const buy=own && taxKey(cf(r,'buyerMst'))===own;
    if(hit)setCaseType(r,hit[1]);
    else if(/^hoa don|^<\?xml|^<hdon/.test(header) || caseRole(r)==='invoice'){
      if(sale!==buy)setCaseType(r,sale?'vat_out':'vat_in');
      else if(!caseRole(r))setCaseType(r,'einvoice');
    }
    function capture(key,re){
      const m=body.match(re);
      if(m && !r.fields[key]?.userValue)r.fields[key]=makeField(m[1],85,null,'ocr');
    }
    capture('contractRef',/(?:số hợp đồng|hợp đồng số|mã hợp đồng)\s*[:#]?\s*([\w./-]+)/iu);
    capture('partnerTax',/(?:mst đối tác|mst nhà cung cấp|mst khách hàng)\s*[:#]?\s*([\d.-]+)/iu);
    if(caseRole(r)!=='invoice'){
      capture('invoiceRef',/(?:số hóa đơn|hóa đơn số|số hđơn|hóa đơn tham chiếu|tham chiếu hóa đơn|invoice no\.?)\s*[:#]?\s*([\w./-]+)/iu);
      capture('docNo',/(?:^|\n)\s*(?:số phiếu|số chứng từ|số hợp đồng|mã giao dịch|số sao kê|số)\s*[:#]\s*([\w./-]+)/iu);
      if(!cf(r,'total'))capture('total',/(?:giá trị hợp đồng|trị giá|tổng giá trị|thành tiền|số tiền giao dịch)\s*[:#]\s*([\d.,]+)/iu);
      if(r.bankTxs?.length===1){
        const tx=r.bankTxs[0];
        if(!cf(r,'total') && tx.amount)r.fields.total=makeField(String(tx.amount),80);
        if(!cf(r,'docNo') && tx.txCode)r.fields.docNo=makeField(tx.txCode,80);
      }
    }
    if(!cf(r,'docDate'))capture('docDate',/(?:ngày|ngày lập)\s*:?\s*(20\d\d-\d\d-\d\d)/iu);
    if(!cf(r,'vatAmount'))capture('vatAmount',/tiền thuế(?: gtgt)?\s*:\s*(0)\s*(?:đ|$)/imu);
    const rule=store.caseRules?.[learnedKey(r)];
    const source=rule&&store.records.find(x=>x.id===rule.source&&x.profileId===currentProfileId());
    const ledger=source&&global.AccountingPro?.getState();
    const proof=ledger?.journalEntries?.find(x=>x.id===source.linkedJournalId&&x.voucherId===source.linkedVoucherId&&!x.voided&&!x.reversedById&&x.status==='posted');
    const learned=proof&&ledger.vouchers.some(v=>v.id===source.linkedVoucherId&&v.sourceRef==='smartscan:'+source.id&&!v.voided)?rule:null;
    // Only reuse label positions, never a value from an earlier invoice.
    if(learned?.labels && learned.type===r.docTypeId){
      for(const [k,label] of Object.entries(learned.labels)){
        if(!['docNo','series','subtotal','total','vatAmount'].includes(k)||cf(r,k)||r.fields[k]?.verified)continue;
        const matches=labelPairs(r).filter(x=>x.label===label);
        if(matches.length===1){
          r.fields[k]=makeField(matches[0].value,65,null,'learned-label');
          r.learned=true;
        }
      }
    }

    if(learned && learned.type===r.docTypeId && !r.accountChoice){
      const items=x=>(x.lineItems||[]).map(i=>normText(i.name)).filter(Boolean).sort().join('|');
      if(items(source)===items(r)&&proof.lines.some(l=>l.account===learned.account)){
        r.accountChoice=learned.account;r.learned=true;
      }
    }
  }

  function caseSuggestion(r,s){
    if(!r.batchSource || !['vat_in','vat_out'].includes(r.docTypeId) || !s.lines?.length)return s;
    const sale=r.docTypeId==='vat_out';
    if(sale)s.party=cf(r,'buyerName');
    if(!sale && !r.accountChoice && /(?:^|\n)\s*(?:nhập kho hàng hóa|hàng hóa nhập kho)/iu.test(r.rawText))r.accountChoice='156';
    const allowed=sale?/^511/:/^(15[236]|2[14]|6[24])/;
    if(r.accountChoice && allowed.test(r.accountChoice)){
      const key=sale?'creditAccount':'debitAccount';
      const line=s.lines.find(l=>l.account===s[key] && l.side===(sale?'Có':'Nợ'));
      if(line){
        line.account=r.accountChoice;s[key]=r.accountChoice;
        const acc=global.AccountingPro?.getState()?.accounts?.find(x=>x.code===r.accountChoice);
        if(acc){
          s.description=s.description.replace(s.expenseItem,acc.name);
          s.expenseItem=acc.name;
          if(/^15/.test(r.accountChoice))s.costCenter='Kho hàng';
        }
      }
    }
    return s;
  }

  async function retainCaseSource(r,file){
    try{
      const bytes=await file.arrayBuffer();
      r.fileHash=await sha256Hex(new Uint8Array(bytes));
      const reader=new FileReader();
      const data=await new Promise((ok,fail)=>{reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsDataURL(file);});
      r.sourceSaved=await idbPutPageBlob({id:'case:'+r.id,originalDataUrl:data});
    }catch(e){r.sourceSaved=false;}
  }
  async function checkSource(r){
    try{
      const b=await idbGetPageBlob('case:'+r.id);
      if(!b?.originalDataUrl || !/^[a-f0-9]{64}$/i.test(r.fileHash))return false;
      return await sha256Hex(base64ToUint8(b.originalDataUrl.split(',')[1]))===r.fileHash;
    }catch(e){return false;}
  }
  function caseGroups(){
    const all=caseRecords(),primary=[],copies=[],unmatched=[],replaced=[];
    const hashes=new Map(),options=new Map();
    for(const r of all.slice().reverse()){
      if(r.replacedBy && all.some(x=>x.id===r.replacedBy)){replaced.push(r);continue;}
      if(r.fileHash && hashes.has(r.fileHash)){copies.push([r,hashes.get(r.fileHash)]);continue;}
      if(r.fileHash)hashes.set(r.fileHash,r);
      primary.push(r);
    }
    const groups=primary.filter(r=>caseRole(r)==='invoice').map(root=>({root,docs:[root]}));
    for(const r of primary.filter(x=>caseRole(x)!=='invoice')){
      const ref=refNo(r),contract=refKey(cf(r,'contractRef'));
      let matches=groups.filter(({root})=>ref?invoiceNumber(root)===ref:contract && refKey(cf(root,'contractRef'))===contract);
      if(matches.length>1){
        const party=taxKey(cf(r,'partnerTax')||cf(r,'sellerMst'));
        const narrower=matches.filter(({root})=>party && [taxKey(cf(root,'sellerMst')),taxKey(cf(root,'buyerMst'))].includes(party));
        if(narrower.length===1) matches=narrower;
      }
      // A contract can link an invoice and evidence that only names that contract.
      if(!matches.length && !ref && contract){
        const anchors=new Set(primary.filter(x=>refNo(x)&&refKey(cf(x,'contractRef'))===contract).map(refNo));
        if(anchors.size===1)matches=groups.filter(g=>anchors.has(invoiceNumber(g.root)));
      }
      const refs=Array.from(String(r.rawText||'').matchAll(/(?:số hóa đơn|hóa đơn số|tham chiếu hóa đơn|invoice no\.?)\s*[:#]?\s*(\d{1,8})(?!\d)/giu),m=>m[1]);
      const multi=new Set(refs).size>1||/(?:số hóa đơn|hóa đơn số)\s*[:#]?\s*\d+\s*[,;+&]\s*\d+/iu.test(r.rawText||'');
      if(matches.length===1 && caseRole(r)&&!multi)matches[0].docs.push(r);
      else {
        unmatched.push(r);
        if(!['bank','payment'].includes(caseRole(r)))continue;
        const partner=taxKey(cf(r,'partnerTax')||cf(r,'sellerMst'));
        const amount=caseMoney(r,'total'),day=cf(r,'docDate');
        const choices=groups.filter(({root:x})=>{
          const party=taxKey(cf(x,x.docTypeId==='vat_out'?'buyerMst':'sellerMst'));
          if(!partner||partner!==party||!amount||!day||cf(x,'docDate')>day)return false;
          if(contract&&cf(x,'contractRef')&&contract!==refKey(cf(x,'contractRef')))return false;
          if(multi)return refs.includes(invoiceNumber(x));
          if(ref&&ref!==invoiceNumber(x))return false;
          return caseMoney(x,'total')===amount;
        });
        if(choices.length)options.set(r.id,choices.map(({root:x})=>[cf(x,'series'),invoiceNumber(x),cf(x,'docDate'),fmt(caseMoney(x,'total')),x.id].join(' · ')));
      }
    }
    return {groups,copies,unmatched,replaced,options};
  }


  function uncertainFields(r){
    return Object.entries(r.fields||{}).filter(([k,f])=>f?.bbox?.confidence<60&&!f.verified&&
      ['docNo','series','docDate','sellerMst','buyerMst','total','vatAmount','vatRate','subtotal'].includes(k)).map(([k])=>k);
  }
  function inspectCase(g,groups,account,report,ledgerCurrent,reused){
    const {root:r,docs}=g;
    const issues=[],sale=r.docTypeId==='vat_out',own=taxKey(currentCompanyMst());
    const party=taxKey(cf(r,sale?'buyerMst':'sellerMst'));
    const total=caseMoney(r,'total'),base=caseMoney(r,'subtotal'),vat=caseMoney(r,'vatAmount'),rate=caseMoney(r,'vatRate');
    const date=cf(r,'docDate'),series=refKey(cf(r,'series'));
    function flag(d,k,actual,expected,action,impact=null){
      issues.push({key:d.id+'|'+k,source:evidenceLabel(d),field:k,actual:String(actual??'CẦN XÁC NHẬN'),
        expected:String(expected??'CẦN XÁC NHẬN'),action,impact});
    }
    const need=(d,k,reason)=>flag(d,k,null,reason,'Bổ sung bản gốc hoặc xác nhận lại trường dữ liệu.');
    const amountCheck=(d,k,a,b)=>{
      if(a===null||b===null)need(d,k,'Số tiền rõ ràng');
      else if(a!==b)flag(d,k,a,b,'Đối chiếu chứng từ gốc trước khi điều chỉnh.',Math.abs(a-b));
    };
    // Allow split transfers only when each leg has one unique opposite bank evidence.
    const payments=docs.filter(d=>caseRole(d)==='payment');
    const banks=docs.filter(d=>caseRole(d)==='bank');
    const split=payments.length>1&&banks.length===payments.length&&[payments,banks].every(rows=>new Set(rows.map(invoiceNumber)).size===rows.length);
    const settlement=d=>['payment','bank'].includes(caseRole(d));
    if(split){
      const byAmount=new Map();
      for(const rows of [payments,banks]){
        const seen=new Set();
        let sum=0;
        for(const d of rows){
          const n=caseMoney(d,'total');
          if(!n||!refNo(d)||refNo(d)!==invoiceNumber(r))need(d,'Thanh toán từng phần','Có số tiền dương và số hóa đơn trực tiếp');
          else sum+=n;
          if(seen.has(n))need(d,'Trùng số tiền từng phần','Kiểm tra mã giao dịch để phân biệt các khoản bằng nhau');
          seen.add(n);
          if(rows===payments)byAmount.set(n,d);
          else if(!byAmount.delete(n))flag(d,'Sao kê không khớp lần thanh toán',n,'Một chứng từ thanh toán cùng số tiền','Kiểm tra từng giao dịch.',n);
        }
        if(rows.length)amountCheck(r,rows===payments?'Cộng thanh toán':'Cộng sao kê',Number.isSafeInteger(sum)?sum:null,total);
      }
      for(const d of byAmount.values())need(d,'Thiếu dòng sao kê','Có sao kê đối ứng cùng số tiền');
    }
    for(const role of Object.keys(roleNames)){
      const rows=docs.filter(d=>caseRole(d)===role);
      if(!rows.length)need(r,roleNames[role],'Một chứng từ tham chiếu rõ');
      if(rows.length>1&&!(split&&['payment','bank'].includes(role)))for(const d of rows)flag(d,'Nhiều chứng từ '+roleNames[role],rows.length,1,'Kiểm tra trả nhiều đợt, bản thay thế hoặc trùng. Không tự cộng.');
    }
    if(!invoiceNumber(r)||!series||!/^\d{1,8}$/.test(invoiceNumber(r)))need(r,'Số và ký hiệu','Đủ số, ký hiệu hóa đơn');
    if(!['vat_in','vat_out'].includes(r.docTypeId) || !own || taxKey(cf(r,sale?'sellerMst':'buyerMst'))!==own)
      need(r,'Hướng mua/bán','MST công ty khớp đúng bên');
    if(!/^\d{10}(\d{3})?$/.test(party)||party===own||!cf(r,sale?'buyerName':'sellerName'))need(r,'Đối tác','Tên và MST đối tác riêng biệt');
    if(!total||!base||vat===null||rate===null||![0,5,8,10].includes(rate))need(r,'VAT','Đủ tiền hàng, thuế suất và tiền thuế');
    if(vat!==null && base!==null && rate!==null)amountCheck(r,'Tiền thuế',vat,Math.round(base*rate/100));
    if(base!==null&&vat!==null)amountCheck(r,'Tổng sau thuế',total,base+vat);
    if(!/^(chuyen khoan|ck|bank transfer)$/.test(normText(cf(r,'paymentMethod'))))
      need(r,'Hình thức thanh toán','Chuyển khoản xác định, có sao kê đối ứng');
    const siblings=groups.filter(({root:x})=>x!==r && taxKey(cf(x,'sellerMst'))===taxKey(cf(r,'sellerMst')));
    for(const {root:x} of siblings){
      if(invoiceNumber(x)===invoiceNumber(r)&&refKey(cf(x,'series'))===series && cf(x,'docDate').slice(0,4)===date.slice(0,4))
        flag(x,'Nghi trùng hóa đơn',invoiceNumber(x),evidenceLabel(r),'Xác minh bản gốc. Không ghi trùng.',total);
    }
    const sameDay=[r,...siblings.map(x=>x)].filter(x=>cf(x,'docDate')===date && /^(tm|tien mat)$/.test(normText(cf(x,'paymentMethod'))));
    const sum=sameDay.reduce((s,x)=>s+(caseMoney(x,'total')||0),0);
    if(!sale && sameDay.includes(r) && sum>=5000000)
      flag(r,'Rủi ro thanh toán tiền mặt',sameDay.map(x=>evidenceLabel(x)+' '+caseMoney(x,'total')).join(', '),'Cộng ngày '+date+' = '+sum,'Kiểm tra điều kiện khấu trừ theo thời điểm. Chưa kết luận gian lận.',vat);
    if(account?.taxCode && taxKey(account.taxCode)!==own)need(r,'Công ty','MST trong hồ sơ kế toán khớp Smart Scan');
    if(account && (date<account.periodStart || date>account.periodEnd || (!r.linkedJournalId && global.AccountingPro.isPeriodLocked(date))))
      need(r,'Kỳ kế toán','Mở đúng kỳ của hóa đơn');
    if(rate===8 && date>='2027-01-01')need(r,'Thuế suất 8%','Kiểm tra hiệu lực theo ngày lập');
    if(caseRole(r)==='invoice' && (r.quality?.checks||[]).some(x=>x.status==='fail'))
      for(const x of r.quality.checks.filter(x=>x.status==='fail'))flag(r,x.name,x.msg,'Kiểm tra đạt','Đối chiếu bản gốc.');
    for(const [i,line] of (r.lineItems||[]).entries()){
      amountCheck(r,'Thành tiền dòng '+(i+1)+' '+line.name,line.amount,Math.round(line.qty*line.unitPrice));
    }
    if(r.lineItems?.length)amountCheck(r,'Cộng dòng hàng',r.lineItems.reduce((n,x)=>n+x.amount,0),base);
    for(const item of docs){
      const match=reused.get(item);
      if(match)flag(item,'Dùng lại mã thanh toán',evidenceLabel(match),invoiceNumber(item),'Đối chiếu giao dịch với ngân hàng.',caseMoney(item,'total'));
    }
    for(const d of docs){
      const role=caseRole(d),dt=cf(d,'docDate');
      if(!d.sourceSaved||d.incomplete||!d.rawText)need(d,'Bản gốc','Tệp nguyên vẹn và nội dung đã đọc đầy đủ');
      if(dt>todayISO())flag(d,'Ngày tương lai',dt,todayISO(),'Kiểm tra ngày lập.');
      if(!global.AccountingPro?.isValidIsoDate(dt))need(d,'Ngày lập','Ngày hợp lệ');
      if(d.hybridDiff?.length)need(d,'OCR và AI','Xử lý trường đọc khác nhau');
      if((d.rawText.match(/(?:số hóa đơn|hóa đơn số)\s*[:#]?\s*[0-9]+/giu)||[]).length>1)
        need(d,'Nhiều tham chiếu','Tách riêng từng hóa đơn để kiểm chứng');
      for(const k of uncertainFields(d))need(d,'Đọc lại '+k,'Xác nhận vùng chữ trên ảnh');
      if(d.ocrUncertain)need(d,'Chất lượng OCR','Quét lại bản rõ hơn');
      if(d===r)continue;
      if(role==='stock' && (r.lineItems?.length||d.lineItems?.length)){
        const items=x=>(x.lineItems||[]).map(i=>normText(i.name)+' '+i.qty+' '+normText(i.unit)).sort().join(' · ');
        if(items(d)!==items(r))flag(d,'Mặt hàng và số lượng',items(d),items(r),'Đối chiếu biên bản giao nhận.');
      }
      if(role==='stock' && sale && !/gia ban|don gia ban/.test(normText(d.rawText)))
        need(d,'Cơ sở giá xuất','Tách giá bán khỏi giá vốn, không đồng nhất hai giá');
      if(!cf(d,'docNo') || (!d.fields.docNo?.userValue && cf(d,'docNo')===cf(d,'invoiceRef')))need(d,'Số chứng từ','Số riêng của tài liệu');
      const partner=taxKey(cf(d,'partnerTax') || cf(d,sale?'buyerMst':'sellerMst'));
      if(!partner||partner!==party)flag(d,'MST đối tác',partner||null,party,'Xác minh người nhận và người chuyển.');
      if(cf(d,'contractRef')&&cf(r,'contractRef')&&refKey(cf(d,'contractRef'))!==refKey(cf(r,'contractRef')))
        flag(d,'Hợp đồng',cf(d,'contractRef'),cf(r,'contractRef'),'Kiểm tra số hợp đồng.');
      if(role==='stock' && d.docTypeId!==(sale?'stock_out':'stock_in'))flag(d,'Chiều kho',d.docTypeName,sale?'Xuất':'Nhập','Kiểm tra mua/bán.');
      if(role==='payment' && (sale?['payment_order','debit_note','payment']:['receipt','credit_note']).includes(d.docTypeId))
        flag(d,'Chiều tiền',d.docTypeName,sale?'Thu':'Chi','Xác nhận chiều thanh toán.');
      if(role==='contract' ? dt>date : dt!==date)
        flag(d,'Ngày lập',dt,date,'Đối chiếu kỳ và điều khoản. Ngày khác có thể hợp lệ, chưa tự đóng.');
      const basis=role==='stock'?(sale?'Giá bán trước thuế':'Giá trị kho trước thuế'):'Số tiền';
      if(!(split&&settlement(d))&&(role!=='stock'||!sale||/gia ban/.test(normText(d.rawText))))amountCheck(d,basis,caseMoney(d,'total'),role==='stock'?base:total);
      if(cf(d,'vatAmount'))amountCheck(d,'Thuế GTGT',caseMoney(d,'vatAmount'),vat);
      if(cf(d,'vatRate')&&caseMoney(d,'vatRate')!==rate)flag(d,'Thuế suất',cf(d,'vatRate'),rate,'Kiểm tra thuế suất.');
      if(role==='bank'){
        const tx=d.bankTxs||[],text=normText(d.rawText);
        const direction=tx.length===1?tx[0].direction:/ghi no/.test(text)&&!/ghi co/.test(text)?'debit':/ghi co/.test(text)&&!/ghi no/.test(text)?'credit':'unknown';
        if(tx.length>1||direction!==(sale?'credit':'debit'))need(d,'Dòng sao kê',sale?'Một dòng ghi Có':'Một dòng ghi Nợ');
        if(tx.length===1){
          amountCheck(d,'Dòng ngân hàng',tx[0].amount??(tx[0].debit||tx[0].credit),split?caseMoney(d,'total'):total);
          const txDate=tx[0].date.split(/[/-]/).reverse().join('-');
          if(txDate!==date)flag(d,'Ngày giao dịch',txDate,date,'Đối chiếu ngày trên sao kê.');
        }
      }
    }
    const suggestion=caseSuggestion(r,suggestAccountingEntry(r));
    const expected=suggestion.lines.map(l=>({account:l.account,debit:l.side==='Nợ'?l.amount:0,credit:l.side==='Có'?l.amount:0}));
    const view=lines=>(lines||[]).map(l=>l.account+' '+l.debit+'/'+l.credit).sort().join(' · ');
    if(!suggestion.lines.length || (sale?!/^511/.test(suggestion.creditAccount):!/^15[236]/.test(suggestion.debitAccount)))
      need(r,'Tài khoản','Kiểm tra tài khoản hàng tồn kho hoặc doanh thu với phiếu kho');
    if((sale?suggestion.debitAccount:suggestion.creditAccount)!=='1121')need(r,'Tài khoản tiền','1121 khớp sao kê');
    const vouchers=(account?.vouchers||[]).filter(v=>!v.voided);
    const v=vouchers.find(v=>v.sourceRef==='smartscan:'+r.id);
    const other=vouchers.find(x=>x!==v&&refKey(x.docNo)===invoiceNumber(r)&&taxKey(x.sellerMst)===taxKey(cf(r,'sellerMst'))&&refKey(x.series)===series&&String(x.docDate).slice(0,4)===date.slice(0,4));
    if(other)flag(r,'Trùng kho chứng từ',other.id,invoiceNumber(r),'Đối chiếu chứng từ đã có, không ghi lại.',total);
    // A single 1121 posting on invoice date cannot represent a later settlement.
    for(const issue of issues)if(issue.field==='Ngày lập'&&docs.some(d=>settlement(d)&&issue.key===d.id+'|Ngày lập'))
      issue.action='Kiểm tra công nợ '+(sale?'131':'331')+' và ghi nhận TK 1121 theo ngày giao dịch thực tế.';
    if(account&&!ledgerCurrent)need(r,'Phiên kế toán','Tải lại dữ liệu mới nhất');
    const ready=issues.length===0;
    const je=account?.journalEntries||[];
    const linked=v?je.filter(j=>j.voucherId===v.id&&!j.voided&&(!j.status||j.status==='posted')):[];
    const j=linked[0];
    if(!v||!j||j.reversedById||linked.length!==1||v.id!==r.linkedVoucherId||j.id!==r.linkedJournalId||r.status!=='posted')
      need(r,'Liên kết sổ','Một chứng từ và một bút toán đã ghi, đúng mã nguồn');
    if(v){
      amountCheck(r,'Chứng từ '+v.id+' tổng',v.amount,total);
      amountCheck(r,'Chứng từ '+v.id+' VAT',v.vatAmount??(vat===0?0:null),vat);
      for(const [k,target] of Object.entries({docNo:cf(r,'docNo'),series:cf(r,'series'),docDate:date,sellerMst:cf(r,'sellerMst'),buyerMst:cf(r,'buyerMst'),vatRate:rate,amountExVat:base,type:sale?'Hóa đơn đầu ra':'Hóa đơn đầu vào',party:suggestion.party,paymentMethod:cf(r,'paymentMethod')}))
        if(String(v[k])!==String(target))flag(r,'Chứng từ '+v.id+' '+k,v[k],target,'Đối chiếu bản gốc, không ghi đè chứng từ đã ghi.');
    }
    if(j){
      if(j.date!==date||date<account.periodStart||date>account.periodEnd)flag(r,'Kỳ ghi sổ '+j.code,j.date,date,'Chọn đúng kỳ để đối chiếu.');
      if(view(j.lines)!==view(expected)){
        const delta=new Map();
        for(const [lines,sign] of [[expected,1],[j.lines,-1]])for(const l of lines)delta.set(l.account,(delta.get(l.account)||0)+sign*(l.debit-l.credit));
        const adjustment=[...delta].filter(([,n])=>n).map(([k,n])=>(n>0?'Nợ ':'Có ')+k+' '+fmt(Math.abs(n))).join(', ');
        const changed=[...delta].filter(([,n])=>n);
        const balances=global.AccountingPro.computeAccountBalances();
        const projected=changed.map(([code,n])=>{
          const row=balances.find(x=>x.code===code);
          if(!row||!Number.isSafeInteger(row.closeD-row.closeC+n))return null;
          const balance=x=>(x<0?'Có ':x>0?'Nợ ':'')+fmt(Math.abs(x));
          const start=row.closeD-row.closeC;
          return 'TK '+code+' '+balance(start)+' → '+balance(start+n);
        });
        const valid=changed.length&&changed.every(([,n])=>Number.isSafeInteger(n))&&changed.reduce((s,[,n])=>s+n,0)===0&&
          !j.reversedById&&linked.length===1&&j.date===date&&date>=account.periodStart&&date<=account.periodEnd&&projected.every(Boolean);
        const proposal=valid?'Mô phỏng riêng bút toán này, chưa ghi sổ. '+adjustment+'. Số dư cuối kỳ dự kiến · '+projected.join(' · '):'CẦN XÁC NHẬN · Kiểm tra kết cấu từng dòng, kỳ và liên kết trước khi mô phỏng.';
        flag(r,'Định khoản '+j.code,view(j.lines),view(expected),proposal,changed.reduce((n,[,v])=>n+Math.max(0,v),0));
      }
      for(const code of new Set(expected.map(l=>l.account))){
        const row=report?.tb?.find(x=>x.code===code);
        const lines=je.filter(x=>!x.voided&&(!x.status||x.status==='posted')&&x.date>=account.periodStart&&x.date<=account.periodEnd).flatMap(x=>x.lines).filter(l=>l.account===code);
        for(const [field,side] of [['perD','debit'],['perC','credit']])
          amountCheck(r,'Bảng phát sinh '+code+' '+field,row?.[field]??null,lines.reduce((s,l)=>s+l[side],0));
      }
      if(!report?.summary||report.summary.totalPerD!==report.summary.totalPerC||!report.allPassed)
        flag(r,'Báo cáo',(report?.gates||[]).filter(g=>!g.ok).map(g=>g.detail).join(' ')||null,'Đủ kiểm tra báo cáo','Đối chiếu sổ và báo cáo kỳ.');
      const detail=report?.postedEntries?.filter(x=>x.id===j.id)||[];
      if(detail.length!==1||detail[0].date!==date||view(detail[0].lines)!==view(expected))
        flag(r,'Dòng báo cáo '+j.code,detail.length?view(detail[0].lines):null,view(expected),'Kiểm tra nguồn bút toán và kỳ.');
      const tax=report?.caseTax || global.AccountingPro.computeTaxSummary();
      for(const [field,key] of [['vatInput','vatIn'],['vatOutput','vatOut'],['vatPayable','vatPayable']])
        amountCheck(r,'Báo cáo thuế '+field,report?.tax?.[field]??null,tax[key]);
      if([...(tax.duplicateVouchers||[]),...(tax.pendingPaymentVouchers||[]),...(tax.nonDeductibleCashVouchers||[])].some(x=>x.id===v.id))
        need(r,'Bảng kê','Xác minh hóa đơn bị loại khỏi khấu trừ');
      const vatLines=report?.tb?.filter(x=>x.code.startsWith(sale?'3331':'133'))||[];
      const net=vatLines.reduce((s,x)=>s+(sale?x.perC-x.perD:x.perD-x.perC),0);
      amountCheck(r,'Sổ thuế '+(sale?'3331':'133')+' so với bảng kê',net,sale?tax.vatOut:tax.vatIn);
    }
    return {root:r,docs,issues,ready,closed:!issues.length,expected,je:j?.code,voucher:v?.id,total};
  }


  const verifiedSources=new Map();
  const canPostCase=Symbol('reviewed');
  let caseBusy=false;
  function readCases(){
    if(!store)loadStore();
    const set=caseGroups(),api=global.AccountingPro;
    let report=null,account=api?.getState();
    if(set.groups.some(g=>g.root.linkedJournalId)||account?.vouchers?.some(v=>v.sourceRef?.startsWith('smartscan:'))){
      try{report={...api.buildLiveSignableReportData(),caseTax:api.computeTaxSummary()};}catch(e){report=null;}
    }
    const ledgerCurrent=api?.ledgerIsCurrent?.();
    const first=new Map(),reused=new Map();
    for(const group of set.groups)for(const item of group.docs){
      if(!['bank','payment'].includes(caseRole(item))||!invoiceNumber(item))continue;
      const key=caseRole(item)+'|'+invoiceNumber(item)+'|'+cf(item,'docDate');
      const prev=first.get(key);
      if(prev){reused.set(item,prev);reused.set(prev,item);}
      else first.set(key,item);
    }
    set.cases=set.groups.map(g=>{
      const c=inspectCase(g,set.groups,account,report,ledgerCurrent,reused);
      const lastVerified=[...(c.root.caseHistory||[])].reverse().find(x=>x.closed);
      if(lastVerified && c.docs.some(d=>lastVerified.ids.includes(d.id) && d.fields && Object.values(d.fields).some(f=>f?.history?.some(edit=>edit.ts>lastVerified.at)))){
        c.closed=false;
        c.issues.push({key:c.root.id+'|edited',source:evidenceLabel(c.root),field:'Bằng chứng đã sửa sau đối chiếu',actual:'Đã thay đổi thủ công',expected:'Bản bổ sung có thể kiểm chứng',action:'Quét chứng từ thay thế và đối chiếu lại.',impact:null});
      }
      if(c.docs.some(d=>verifiedSources.get(d.id)!==d.fileHash||!d.fileHash)){
        c.closed=false;
        c.issues.push({key:c.root.id+'|source',source:evidenceLabel(c.root),field:'Kiểm chứng tệp gốc',actual:'CẦN XÁC NHẬN',expected:'Đủ mã băm',action:'Kiểm tra lại các tệp trên thiết bị.',impact:null});
      }
      return c;
    });
    return set;
  }
  function recordCaseHistory(set){
    for(const c of set.cases){
      const r=c.root,history=r.caseHistory||(r.caseHistory=[]),prev=history.at(-1);
      const ids=c.docs.map(d=>d.id);
      const signature=JSON.stringify([ids,c.issues.map(i=>[i.key,i.actual,i.expected]),c.je,c.voucher,c.total,c.expected]);
      if(prev?.signature===signature)continue;
      const state=c.closed?'Đã đối chiếu':prev?.closed?'Mở lại':'CẦN XÁC NHẬN';
      history.push({at:new Date().toISOString(),signature,closed:c.closed,state,ids,issues:c.issues});
      r.updatedAt=history.at(-1).at;
    }
  }
  function caseHtml(set,interactive){
    const button=(id,label)=>interactive?'<button type="button" class="ssa-btn" data-ssa-open="'+esc(id)+'">'+esc(label)+'</button>':'';
    const details=d=>[['Số HĐ',caseRole(d)==='invoice'?cf(d,'docNo'):refNo(d)],['HĐKT',cf(d,'contractRef')],['MST',cf(d,'partnerTax')||[cf(d,'sellerMst'),cf(d,'buyerMst')].filter(Boolean).join(' / ')],['Tiền hàng',cf(d,'subtotal')],['VAT',cf(d,'vatAmount')]].filter(x=>x[1]).map(x=>esc(x.join(' '))).join(' · ');
    const line=d=>'<li><b>'+esc(d.docTypeName)+'</b> '+esc(evidenceLabel(d))+' · '+esc(cf(d,'docDate')||'CẦN XÁC NHẬN')+' · '+esc(cf(d,'total')||'CẦN XÁC NHẬN')+' VND · '+details(d)+' '+button(d.id,'Mở')+
      (interactive?'<button type="button" class="ssa-btn" data-original="'+esc(d.id)+'">Tệp gốc</button>':'<small> · SHA-256 '+esc(d.fileHash||'CẦN XÁC NHẬN')+'</small>')+'</li>';
    const risk=i=>i.impact>0||/MST|trùng|Định khoản|Dùng lại|sau đối chiếu/.test(i.field)?'Cao':'Cần kiểm tra';
    const finding=i=>'<li><b>'+risk(i)+' · '+esc(i.field)+'</b> · '+esc(i.source)+'<br>'+esc(i.actual)+' → '+esc(i.expected)+
      ' · <b>'+(i.impact===null?'Ảnh hưởng CẦN XÁC NHẬN':esc(fmt(i.impact)))+'</b><br>'+esc(i.action)+'</li>';
    return set.cases.map(c=>{
      const h=c.root.caseHistory||[];
      const codes=Array.from(new Set(c.expected.map(l=>l.account)));
      const trace=c.je?' · Bảng phát sinh TK '+codes.join(', '):'';
      return '<section><h3>Hóa đơn '+esc(cf(c.root,'docNo')||c.root.id)+' · '+(c.closed?'Đã đối chiếu hồ sơ và sổ':h.some(x=>x.closed)?'MỞ LẠI':'CẦN XÁC NHẬN')+'</h3>'+
        '<p><b>Kế toán</b> · '+esc(c.voucher||'Chưa liên kết')+' → '+esc(c.je||'Chưa ghi sổ')+esc(trace)+' · '+esc(cf(c.root,'total')||'—')+' VND</p>'+
        '<p>Đề xuất '+esc(c.expected.map(l=>(l.debit?'Nợ ':'Có ')+l.account+' '+fmt(l.debit||l.credit)).join(' · '))+'</p>'+
        '<ul>'+c.docs.map(line).join('')+'</ul><b>Kiểm toán · '+c.issues.length+' điểm cần xử lý</b><ol>'+c.issues.map(finding).join('')+'</ol>'+
        (h.length?'<details><summary>Lịch sử đối chiếu ('+h.length+')</summary>'+h.map(x=>'<p>'+esc(x.at)+' · '+esc(x.state)+' · '+esc(x.ids.join(', '))+'</p><ul>'+x.issues.map(finding).join('')+'</ul>').join('')+'</details>':'')+'</section>';
    }).join('')+
    (set.unmatched.length?'<h4>CẦN XÁC NHẬN · Chưa ghép được</h4><ul>'+set.unmatched.map(d=>{
      const choices=set.options.get(d.id);
      return line(d)+(choices?'<li><b>CẦN XÁC NHẬN · Đối chiếu tham chiếu và phân bổ trước khi ghép</b><ul>'+choices.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></li>':'');
    }).join('')+'</ul>':'')+
    set.copies.map(([d,x])=>'<p><b>Trùng tệp, chỉ tính một lần</b> · '+esc(evidenceLabel(d))+' = '+esc(evidenceLabel(x))+'</p>').join('')+
    set.replaced.map(d=>'<p>Đã thay thế · '+esc(evidenceLabel(d))+' → '+esc(d.replacedBy)+' '+button(d.id,'Xem')+'</p>').join('');
  }
  function renderCases(){
    if(!caseRecords().length)return '';
    return '<details class="ssa-card" style="overflow-wrap:anywhere" '+(uiView==='home'?'open':'')+'><summary><b>Đối chiếu hồ sơ và kiểm toán</b></summary>'+
      '<p>Đối chiếu từng hóa đơn với phiếu kho, hợp đồng và các cặp thanh toán – sao kê cùng ngày. Khoản chi liên quan nhiều hóa đơn cần xác nhận phân bổ.</p>'+
      '<button type="button" class="ssa-btn" id="approveCases">Duyệt hóa đơn đủ điều kiện</button>'+
      ((store.ruleUndo||[]).some(x=>x.owner===currentProfileId())?'<button type="button" class="ssa-btn" id="undoRule">Hoàn tác lần học gần nhất</button>':'')+
      '<button type="button" id="checkCases" class="ssa-btn">Kiểm tra lại và tải báo cáo</button>'+caseHtml(readCases(),true)+'</details>';
  }
  function exportCases(set){
    const html='<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AuditPro · Đối chiếu</title>'+
      '<style>body{font:15px/1.55 Georgia,serif;color:#273e42;background:#f6f6f1;max-width:850px;margin:auto;padding:4%;overflow-wrap:anywhere}h1,h3,b{color:#204e49}section{border-top:1px solid #a5b6ab;margin:1em 0}li{margin:.55em 0}small{display:block}li{break-inside:avoid}</style>'+
      '<h1>Đối chiếu chứng từ và kiểm toán</h1><p>'+esc(currentCompanyMst())+' · '+esc(new Date().toISOString())+
      ' · VND</p><p>Phạm vi hồ sơ đã ghép, số tiền, VAT và phát sinh theo tài khoản. Chưa xác thực chữ ký, tình trạng MST hoặc giá vốn thực tế. Chênh lệch có thể chồng lặp. Nghi vấn cần xác minh, chưa kết luận gian lận.</p>'+caseHtml(set,false)+'</html>';
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
    a.download='AuditPro-doi-chieu-'+todayISO()+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  async function reviewBatch(download){
    if(!store)loadStore();
    const owner=currentProfileId(),queue=store;
    const pending=caseRecords();
    async function verifyNext(){
      while(pending.length){
        const d=pending.pop();
        if(await checkSource(d))verifiedSources.set(d.id,d.fileHash);
        else verifiedSources.delete(d.id);
      }
    }
    await Promise.all([verifyNext(),verifyNext()]);
    if(queue!==store||owner!==currentProfileId())throw Error('Đã đổi công ty hoặc phiên đăng nhập.');
    const set=readCases();
    if(!scanIsCurrent()||!global.AccountingPro?.ledgerIsCurrent?.())throw Error('Dữ liệu thay đổi. Tải lại đúng công ty trước khi đối chiếu.');
    recordCaseHistory(set);
    if(!saveStore())throw Error('Chưa lưu được lịch sử. Kiểm tra dung lượng.');
    if(download)exportCases(set);
    return set;
  }

  function learnApproved(r){
    const key=learnedKey(r),labels=learnLabels(r);
    if(!key||!(r.typeCorrected||r.accountEdited||Object.keys(labels).length))return;
    store.caseRules ||= {};
    store.ruleUndo ||= [];
    store.ruleUndo.push({key,owner:currentProfileId(),previous:store.caseRules[key]||null,source:r.id});
    store.caseRules[key]={account:r.accountChoice||'',type:r.docTypeId,source:r.id,labels:{...store.caseRules[key]?.labels,...labels}};
  }
  function undoRule(){
    const stack=store.ruleUndo||[];
    const index=stack.map(x=>x.owner).lastIndexOf(currentProfileId());
    if(index<0||caseBusy)return false;
    const item=stack[index],current=store.caseRules[item.key];
    if(!current||current.source!==item.source)return false;
    if(item.previous)store.caseRules[item.key]=item.previous;
    else delete store.caseRules[item.key];
    stack.splice(index,1);
    const reset=caseRecords().filter(r=>!r.linkedJournalId&&r.learned&&!r.accountEdited&&learnedKey(r)===item.key);
    for(const r of reset){
      r.accountChoice='';r.learned=false;
      for(const [k,x] of Object.entries(r.fields))if(x.source==='learned-label'&&!x.verified)r.fields[k]=makeField('',0);
      prepareCase(r);r.quality=validateOcrQuality(r);r.suggestion=caseSuggestion(r,suggestAccountingEntry(r));
    }
    if(!saveStore()){loadStore();return false;}
    logAudit('undo_rule',item.source,'Hoàn tác gợi ý, giữ nguyên bút toán đã ghi.');
    return true;
  }
  function eligible(c){
    return !c.root.linkedJournalId && c.ready && c.docs.every(d=>d.fileHash&&verifiedSources.get(d.id)===d.fileHash);
  }
  function casePreview(c){
    return 'HĐ '+cf(c.root,'docNo')+' · '+cf(c.root,'series')+' · '+cf(c.root,'docDate')+' · '+(cf(c.root,c.root.docTypeId==='vat_in'?'sellerName':'buyerName')||'CẦN XÁC NHẬN')+
     '\n'+c.expected.map(l=>(l.debit?'Nợ ':'Có ')+l.account+' '+fmt(l.debit||l.credit)).join(' · ')+
     c.docs.filter(d=>caseRole(d)==='payment').map(d=>'\n'+cf(d,'docNo')+' · '+cf(d,'docDate')+' · '+fmt(caseMoney(d,'total'))).join('');
  }
  function confirmLedgerList(message){
    if(message.length<1400 || !global.document || !document.createElement('dialog').showModal)return global.confirm(message);
    return new Promise(resolve=>{
      const dialog=document.createElement('dialog');
      dialog.style.cssText='max-width:min(92vw,640px);max-height:85vh;background:#f0f4f1;color:#24413c;border:1px solid #73938b;border-radius:12px';
      const text=document.createElement('pre');
      text.style.cssText='white-space:pre-wrap;overflow:auto;max-height:58vh;font:14px/1.55 system-ui';
      text.textContent=message;dialog.append(text);
      for(const [label,value] of [['Hủy','cancel'],['Xác nhận ghi sổ','ok']]){
        const button=document.createElement('button');button.type='button';button.textContent=label;
        button.style.cssText='background:#294f47;color:white;padding:12px;border-radius:9px;margin:4px';
        button.onclick=()=>dialog.close(value);dialog.append(button);
      }
      dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='ok');};
      document.body.append(dialog);dialog.showModal();
    });
  }
  async function approveCases(single){
    if(caseBusy)return {ok:false,error:'Đang đối chiếu.'};
    if(['viewer','readonly','read_only'].includes(global.getCloudSession?.()?.user?.role))
      return {ok:false,error:'Tài khoản chỉ có quyền xem.'};
    caseBusy=true;
    const owner=currentProfileId(),api=global.AccountingPro;
    const caseUser=()=>{const u=global.getCloudSession?.()?.user;return u?.id||u?.username||'local';};
    const approvalUser=caseUser(),ledger=api?.getState();
    let count=0;
    try{
      const set=await reviewBatch(false);
      const targets=set.cases.filter(c=>(!single||c.root===single)&&eligible(c));
      if(!targets.length)return {ok:false,error:'CẦN XÁC NHẬN · Chưa có hóa đơn đủ điều kiện ghi sổ.'};
      const evidenceKey=cases=>JSON.stringify(cases.map(c=>c.docs.map(d=>[d.id,d.fileHash,d.fields,d.lineItems,d.bankTxs])));
      const reviewed=evidenceKey(targets);
      const preview=targets.map(casePreview).join('\n\n');
      const message='Duyệt '+targets.length+' hóa đơn sau khi kiểm tra bản gốc và định khoản? Các ngoại lệ còn lại giữ nguyên.\n\n'+preview;
      if(!await confirmLedgerList(message))return {ok:false,error:'Chưa xác nhận.'};
      if(owner!==currentProfileId()||api.getState()!==ledger||approvalUser!==caseUser())throw Error('Đã đổi công ty.');
      const current=readCases().cases.filter(c=>(!single||c.root===single)&&eligible(c));
      if(!scanIsCurrent()||evidenceKey(current)!==reviewed||current.length!==targets.length||current.some((c,i)=>c.root!==targets[i].root)||current.map(casePreview).join('\n\n')!==preview)
        throw Error('Hồ sơ đã thay đổi. Đối chiếu lại trước khi duyệt.');
      let last;
      const errors=[];
      let processed=0;
      const progress=hostEl?.querySelector('#approveCases');
      for(const c of targets){
        const r=c.root;
        if(!eligible(c))continue;
        // The ledger commits each voucher and journal with its original idempotency key.
        // Checkpoint the larger OCR queue separately, leaving the ledger recoverable by sourceRef.
        deferScanSave=targets.length>1;
        try{last=confirmAndPostToAccounting(r,canPostCase);}
        finally{deferScanSave=false;}
        processed++;
        if(last.journalOk){
          count++;learnApproved(r);
          if(!last.storeSaved)throw Error('Không lưu được liên kết, kiểm tra lại sổ.');

        }else errors.push(cf(r,'docNo')+' · '+(last.error||last.journalError||'CẦN XÁC NHẬN'));
        if(targets.length>1 && (processed%10===0 || processed===targets.length)){
          if(!saveStore())throw Error('Không thể lưu hàng đợi. Dừng sau '+processed+' hóa đơn.');
          if(progress)progress.textContent='Đã xử lý '+processed+'/'+targets.length;
        }
      }
      await reviewBatch(true);
      if(single)return last||{ok:false,error:'Chứng từ đã thay đổi.'};
      return {ok:!errors.length,count,error:errors.join(' | '),pending:set.cases.filter(c=>!c.root.linkedJournalId).length};
    }catch(e){return {ok:false,count,error:(count?'Đã ghi '+count+' hóa đơn. Kiểm tra sổ trước khi thử lại. ':'')+'CẦN XÁC NHẬN · '+e.message};}
    finally{caseBusy=false;}
  }
  function confirmCase(r){return r?approveCases(r):Promise.resolve({ok:false,error:'Thiếu chứng từ.'});}

  function caseControls(r,sug){
    if(!r.batchSource)return '';
    let html='';
    if(caseRole(r)==='invoice'){
      const sale=r.docTypeId==='vat_out',chosen=sale?sug.creditAccount:sug.debitAccount;
      const rows=global.AccountingPro?.getState().accounts||[];
      html='<label>TK '+(sale?'doanh thu':'hàng mua')+(r.learned?' · Gợi ý từ lần xác nhận trước':'')+
        '<select id="caseAccount"><option value="">Theo OCR</option>'+rows.filter(x=>x.active!==false&&(sale?/^511/:/^(15[236]|2[14]|6[24])/).test(x.code)).map(x=>'<option value="'+esc(x.code)+'" '+(chosen===x.code?'selected':'')+'>'+esc(x.code+' '+x.name)+'</option>').join('')+'</select></label>';
    }
    const old=caseRecords().filter(d=>!r.linkedJournalId && d!==r && !d.linkedJournalId && !d.replacedBy && !r.replacedBy && caseRole(d)===caseRole(r) &&
      cf(r,'docNo') && invoiceNumber(d)===invoiceNumber(r) && refNo(d)===refNo(r) && d.fileHash!==r.fileHash && d.createdAt<r.createdAt);
    return html+old.map(d=>'<button type="button" class="ssa-btn" data-replace="'+esc(d.id)+'">Dùng bản này thay '+esc(d.title)+' · '+esc(d.id)+'</button>').join('');
  }
  function bindCaseControls(){
    const approve=hostEl.querySelector('#approveCases');
    if(approve)approve.onclick=async()=>{
      if(caseBusy)return;
      approve.disabled=true;
      const res=await approveCases(null);
      statusMessage=(res.count!=null?'Đã ghi '+res.count+' hóa đơn. ':'')+(res.error||'')+(res.pending?' Chờ xử lý '+res.pending+' hồ sơ.':'');
      render();
    };
    const undo=hostEl.querySelector('#undoRule');
    if(undo)undo.onclick=()=>{statusMessage=undoRule()?'Đã hoàn tác gợi ý gần nhất.':'CẦN XÁC NHẬN · Chưa hoàn tác.';render();};
    const btn=hostEl.querySelector('#checkCases');
    if(btn)btn.onclick=async()=>{try{await reviewBatch(true);statusMessage='Đã đối chiếu lại.';}catch(e){statusMessage=e.message;}render();};
    const select=hostEl.querySelector('#caseAccount');
    if(select)select.onchange=()=>{
      const r=ensureActiveRecord();if(r.linkedJournalId)return;
      r.accountChoice=select.value;r.accountEdited=true;r.learned=false;
      r.suggestion=caseSuggestion(r,suggestAccountingEntry(r));saveStore();render();
    };
    hostEl.querySelectorAll('[data-original]').forEach(b=>b.onclick=async()=>{
      const r=caseRecords().find(x=>x.id===b.dataset.original);
      if(!r||!await checkSource(r)){statusMessage='CẦN XÁC NHẬN · Không tìm thấy bản gốc khớp.';render();return;}
      const data=await idbGetPageBlob('case:'+r.id);
      const a=document.createElement('a');a.download=r.title;a.href=URL.createObjectURL(new Blob([base64ToUint8(data.originalDataUrl.split(',')[1])],{type:'application/octet-stream'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    });
    hostEl.querySelectorAll('[data-replace]').forEach(b=>b.onclick=async()=>{
      const old=caseRecords().find(d=>d.id===b.dataset.replace),r=ensureActiveRecord();
      if(!old||old.linkedJournalId||r.linkedJournalId||old.profileId!==r.profileId||old.replacedBy||r.replacedBy||!await checkSource(r)||!global.confirm('Xác nhận tài liệu thay thế đúng bản gốc? Giữ lại lịch sử và kiểm tra lại toàn bộ hồ sơ.'))return;
      old.replacedBy=r.id;
      logAudit('replace_evidence',old.id,r.id);
      try{await reviewBatch(true);}catch(e){statusMessage=e.message;}
      render();
    });
  }
  async function ingestPhotos(pages,first){
    for(const [i,page] of pages.entries()){
      const r=i===0&&!first.rawText&&!first.pages.length&&!first.linkedJournalId?first:newScanRecord('Ảnh '+(i+1));
      if(r!==first)store.records.unshift(r);
      if(r.profileId!==first.profileId||currentProfileId()!==first.profileId)throw Error('Đã đổi công ty.');
      activeRecordId=r.id;r.batchSource=true;r.title=r.id+'.jpg';r.pages=[page];r.activePageIdx=0;r.dHash=page.dHash;
      const original=page.originalDataUrl||'';
      if(original)await retainCaseSource(r,new Blob([base64ToUint8(original.split(',')[1])],{type:'image/jpeg'}));
      await autoProcessRecord(r);
    }
    try{await reviewBatch(true);uiView='home';statusMessage='Đã kiểm tra '+pages.length+' ảnh.';}catch(e){statusMessage=e.message;}
    render();
  }
