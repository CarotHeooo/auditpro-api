// Periods come from the account's persisted D1 books, never from DELETE parameters.
function readProtectedBook(raw){
  try{
    const value=JSON.parse(raw);
    if(value&&typeof value==='object'&&!Array.isArray(value))return value;
  }catch{ /* stop destructive operations on corrupted evidence */ }
  throw Object.assign(Error('Book unreadable'),{code:'BOOK_UNREADABLE'});
}
function periodBooks(row) {
  const data=readProtectedBook(row.data);
  if(row.id==='accounting_state_v1')return Object.entries(data.states||{default:data.state||data});
  return [[row.id.slice('accounting_state_ws_'.length),data.state||data]];
}
function lockedMonths(book) {
  const months=new Set();
  for(const item of book.lockedPeriods??[]){
    const period=typeof item==='string'?item:item?.period;
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))throw Error('Invalid period lock');
    months.add(period);
  }
  return months;
}
async function lockedBooks(db,id){
  const rows=(await db.prepare("SELECT id,data FROM records WHERE account_id=? AND deleted=0 AND store='app_state' AND (id='accounting_state_v1' OR substr(id,1,20)='accounting_state_ws_')").bind(id).all()).results;
  const books=[];
  for(const row of rows)for(const [ws,state] of periodBooks(row)){
    const months=lockedMonths(state);
    if(months.size)books.push({ws,state,months});
  }
  return books;
}
  const evidenceMonth=value=>{
    const raw=String(value).trim();
    if(/^\d{4}-(0[1-9]|1[0-2])$/.test(raw))return raw;
    const vn=raw.match(/^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/);
    const date=vn?[vn[4],vn[3].padStart(2,'0'),vn[1].padStart(2,'0')].join('-'):raw.split('T')[0];
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||
       new Date(date).toISOString().slice(0,10)!==date)return null;
    return date.slice(0,7);
  };

// A valid sync revision cannot change entries that remain in a locked month.
// Sort JSON object keys so re-serializing a book does not look like an edit.
function protectedRows(book,months) {
  const result=[];
  if(!months.size)return result;
  // Opening balances feed every locked month. New zero-balance accounts remain allowed.
  function opening(group,id,...values){
    const amounts=values.map(v=>v==null||v===''?0:Number(v));
    if(!amounts.every(Number.isFinite))throw Error('Invalid opening balance');
    if(amounts.some(x=>x!==0))result.push(JSON.stringify([group,id,...amounts]));
  }
  opening('VAT','',book.openingVatCredit);
  // Annual CIT inputs affect each month in the same financial year.
  for(const year of new Set([...months].map(m=>m.slice(0,4)))){
    const tax=book.taxPolicy||{};
    const p=tax.byYear?.[year]??tax;
    if([p.prevRevenueYear,p.prevYearRevenue,p.citRateOverride,p.citRatePct].every(v=>v==null))continue;
    result.push(JSON.stringify(['CIT',year,p.prevRevenueYear,p.prevYearRevenue,p.citRateOverride,p.citRatePct]));
  }
  for(const a of book.accounts??[])opening('account',a.code,a.openD,a.openC);
  for(const i of book.inventoryItems??[])opening('inventory',i.id??i.code,i.openQty,i.openVal);
  for(const group of ['journalEntries','vouchers','inventoryTxns','bankStatements','payrollRows']){
    const rows=book[group]??[];
    if(!Array.isArray(rows))throw Error('Invalid book');
    for(const row of rows) {
      const dates=[row.date,row.docDate,row.postingDate,row.postDate,row.period,row.periodLabel,row.month]
        .filter(Boolean).map(evidenceMonth);
      if(!dates.some(m=>months.has(m)))continue;
      result.push(group+':'+JSON.stringify(row,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)
        ?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x));
    }
  }
  return result.sort();
}

// A stale sync, tombstone or partial backup must not silently remove a lock.
async function checkLockRevision(db,account,it,env){
  if(it.store!=='app_state'||!(it.id==='accounting_state_v1'||String(it.id).startsWith('accounting_state_ws_')))return true;
  if(it.id!=='accounting_state_v1' && it.data?.workspaceId!==undefined &&
     it.data.workspaceId!==it.id.slice('accounting_state_ws_'.length))return null;
  const row=await db.prepare("SELECT id,data FROM records WHERE account_id=? AND store='app_state' AND id=? AND deleted=0").bind(account.id,String(it.id)).first();
  const next=new Map(it.deleted?[]:periodBooks({id:String(it.id),data:JSON.stringify(it.data||{})}));
  try {
    const previous=new Map(row?periodBooks(row):[]);
    for(const [ws,state] of next){
      const locks=state.lockedPeriods??[];
      if(!Array.isArray(locks)||lockedMonths(state).size!==locks.length)return null;
      const old=new Map((previous.get(ws)?.lockedPeriods??[]).map(x=>[typeof x==='string'?x:x.period,x]));
      for(const lock of locks){
        const period=typeof lock==='string'?lock:lock.period;
        const before=old.get(period),e=lock.evidence;
        // Preserve legacy locks already stored, including their original evidence.
        if(before){
          const stable=x=>JSON.stringify(x,(_,o)=>o&&typeof o==='object'&&!Array.isArray(o)
            ?Object.fromEntries(Object.keys(o).sort().map(k=>[k,o[k]])):o);
          if(stable(before)!==stable(lock))return false;
          continue;
        }
        if(e===undefined&&!state.periodLabel&&!lock.lockedAt)continue;
        const [year,month]=period.split('-').map(Number);
        const end=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
        if(!e||e.start!==period+'-01'||e.end!==end||e.workspace!==ws||
           !Array.isArray(e.items)||!e.items.length||
           ['tb','je','voucher','bank','arap','cash','tax','backup'].some(id=>!e.items.some(x=>x?.id===id))||
           e.items.some(x=>!x?.id||!['pass','warn'].includes(x.status))||
           (e.items.some(x=>x.status==='warn')&&!(typeof e.reason==='string'&&e.reason.trim())))return null;
      }
    }
  } catch { return null; }
  if(!row)return true;
  for(const [ws,prev] of periodBooks(row)){
    let fresh=next.get(ws);
    // Compact manifests may replace a legacy aggregate only after the dedicated book exists.
    if(!fresh&&it.id==='accounting_state_v1'&&it.data?.dedicated===true&&!it.deleted){
      const saved=await db.prepare("SELECT data FROM records WHERE account_id=? AND store='app_state' AND id=? AND deleted=0")
        .bind(account.id,'accounting_state_ws_'+ws).first();
      if(!saved)return false;
      fresh=readProtectedBook(saved.data).state;
    }
    const prior=lockedMonths(prev);
    if(!prior.size)continue;
    if(!fresh)return false;
    const retained=lockedMonths(fresh);
    const shared=new Set([...prior].filter(p=>retained.has(p)));
    if(shared.size){
      try {
        const packed=prev.journalPack||fresh.journalPack;
        if(packed&&await retainedJournal(env,account,ws,prev,shared)!==await retainedJournal(env,account,ws,fresh,shared))return false;
        const a=protectedRows(packed?{...prev,journalEntries:[]}:prev,shared);
        const b=protectedRows(packed?{...fresh,journalEntries:[]}:fresh,shared);
        if(a.length!==b.length||a.some((line,i)=>line!==b[i]))return false;
      }catch{return null;}
    }
    for(const period of prior){
      if(retained.has(period))continue;
      const priorIds=new Set((prev.logs||[]).map(l=>l.id));
      if(['readonly','viewer','read_only'].includes(account.role)||!fresh.logs?.some(l=>
        l.id&&!priorIds.has(l.id)&&l.action==='Mở khóa kỳ kế toán'&&
        l.detail?.startsWith('Đã mở khóa kỳ '+period+' bởi ')&&/• Lý do:\s*\S/.test(l.detail)))return false;
    }
  }
  return true;
}
async function protectedEvidence(db,accountId,key,sha,env){
  const books=await lockedBooks(db,accountId);
  if(!books.length)return false;
  const refs=(x)=>!!x&&typeof x==='object'&&Object.values(x).some(v=>
    typeof v==='object'?refs(v):v===key||Boolean(sha&&v===sha));
  const dates=x=>[x.period,x.periodLabel,x.docDate,x.postDate,x.postingDate,x.date,x.doc_date,x.document_date,
    x.fields?.docDate?.userValue,x.fields?.docDate?.value].filter(Boolean).map(evidenceMonth);
  const raw=await db.prepare("SELECT data FROM records WHERE account_id=? AND store='app_state' AND id='smart_scan_queue_v1' AND deleted=0").bind(accountId).first();
  const scans=[];
  if(raw){
    // Unknown queue formats cannot rule out links to locked evidence.
    let queue;
    try{queue=JSON.parse(raw.data)?.queue;}catch{return true;}
    const lists=Array.isArray(queue)?[queue]:[queue?.records,queue?.docs].filter(x=>x!=null);
    if(!lists.length||!lists.every(Array.isArray))return true;
    for(const list of lists)for(const row of list){
      if(!row||typeof row!=='object'||Array.isArray(row))return true;
      if(refs(row))scans.push(row);
    }
  }
  const docs=(await db.prepare("SELECT data FROM records WHERE account_id=? AND store='documents' AND (instr(data,?)>0 OR (?<>'' AND instr(data,?)>0))").bind(accountId,key,sha||'',sha||'').all()).results.map(r=>readProtectedBook(r.data)).filter(refs);
  let identified=false;
  for(const {ws,state,months} of books){
    const applies=r=>!(r.profileId||r.workspaceId)||(r.profileId||r.workspaceId)===ws;
    const matches=[...scans,...docs].filter(applies);
    const ids=new Set(matches.map(r=>r.id).filter(Boolean));
    const linked=r=>refs(r)||ids.has(r.documentId)||ids.has(String(r.sourceRef||'').replace(/^smartscan:/,''));
    const vouchers=(state.vouchers||[]).filter(linked);
    const voucherIds=new Set(vouchers.map(v=>v.id).filter(Boolean));
    const journals=[];
    try{
      for await(const rows of journalPages(env,{id:accountId},ws,state))
        for(const j of rows)if(linked(j)||voucherIds.has(j.voucherId))journals.push(j);
    }catch{return true;}
    for(const row of [...matches,...vouchers,...journals]){
      identified=true;
      const periods=dates(row);
      if(!periods.length||periods.some(m=>!m||months.has(m)))return true;
    }
    if(refs(state)&&!vouchers.length&&!journals.length)return true;
  }
  // Unclassified legacy objects may predate period metadata. Require an identifiable
  // source before physical deletion while the account has a locked book.
  return !identified&&![...docs,...scans].some(r=>r.profileId||r.workspaceId);
}
