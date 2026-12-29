// Immutable, account and workspace scoped objects. The existing D1 revision
// comparison is the only publication point. Staged blocks never replace a book.
function journalKey(account,ws,hash){
  if(!/^[a-zA-Z0-9_-]{1,48}$/.test(ws)||!/^[a-f0-9]{64}$/.test(hash))throw Error('Invalid block');
  return 'journals/'+account.id+'/'+ws+'/'+hash;
}
async function journalDigest(text){
  return sha256BytesHex(new TextEncoder().encode(text));
}
async function fetchJournalBlock(env,account,ws,hash){
  const obj=await env.FILES.get(journalKey(account,ws,hash));
  if(!obj||obj.size>4100000)throw Error('Missing block');
  const text=await obj.text();
  if(await journalDigest(text)!==hash)throw Error('Checksum mismatch');
  const rows=JSON.parse(text);
  if(!Array.isArray(rows)||!rows.length)throw Error('Empty block');
  return rows;
}
async function journalRoute(request,env,account,ws,hash){
  const reply=(data,status=200)=>jsonResp(data,status,request,env);
  const key=journalKey(account,ws,hash);
  if(request.method==='GET'){
    try{return reply({rows:await fetchJournalBlock(env,account,ws,hash)});}
    catch{return reply({error:'Không đọc được phần nhật ký hoặc sai SHA-256.'},409);}
  }
  if(request.method!=='POST'||readOnlyAccount(account))return reply({error:'Không có quyền ghi.'},403);
  const body=await readJson(request,MAX_JSON_BYTES);
  if(body?.__bodyTooLarge)return reply({error:'Phần nhật ký quá lớn.'},413);
  if(!Array.isArray(body?.rows)||!body.rows.length)return reply({error:'Thiếu nhật ký.'},400);
  const text=JSON.stringify(body.rows);
  if(new TextEncoder().encode(text).length>4100000||await journalDigest(text)!==hash)
    return reply({error:'Phần nhật ký quá lớn hoặc sai SHA-256.'},400);
  const old=await env.FILES.get(key);
  if(!old||await journalDigest(await old.text())!==hash)
    await guardedBucketPut(env,key,text,{httpMetadata:{contentType:'application/json'}});
  return reply({ok:true,hash});
}
async function* journalPages(env,account,ws,state){
  if(!Object.hasOwn(state,'journalPack')){yield state.journalEntries||[];return;}
  const pack=state.journalPack;
  if(!pack||pack.ws!==ws||pack.version!==1||Object.hasOwn(state,'journalEntries')||
    !Array.isArray(pack.parts)||!pack.parts.length||pack.parts.length>42||
    new Set(pack.parts).size!==pack.parts.length||!Number.isSafeInteger(pack.count)||pack.count>150000)
    throw Error('Invalid journal manifest');
  let count=0;
  for(const hash of pack.parts){
    const rows=await fetchJournalBlock(env,account,ws,hash);
    count+=rows.length;
    if(count>pack.count)throw Error('Too many rows');
    yield rows;
  }
  if(count!==pack.count)throw Error('Incomplete journal');
}
async function checkJournalPack(env,account,it){
  if(it.store!=='app_state'||it.deleted)return true;
  if(it.id==='accounting_state_v1')return !Object.values(it.data?.states||{}).some(s=>s?.journalPack);
  if(!String(it.id).startsWith('accounting_state_ws_'))return true;
  const st=it.data?.state;
  if(!st)return !it.data?.journalPack;
  if(!Object.hasOwn(st,'journalPack'))return !st.bookV2;
  const ws=it.id.slice(20);
  if(ws!==it.data.workspaceId||!Array.isArray(st.accounts)||!Array.isArray(st.vouchers))return false;
  const ids=new Set(),codes=new Set(),accounts=new Set(st.accounts.map(a=>a.code));
  for await(const rows of journalPages(env,account,ws,st)){
    for(const j of rows){
      const id=String(j?.id??'').trim(),code=String(j?.code??'').trim();
      if(!id||ids.has(id)||!isIsoDateTg(j.date)||!Array.isArray(j.lines)||j.lines.length<2)return false;
      ids.add(id);
      if(!j.voided&&code){if(codes.has(code))return false;codes.add(code);}
      if(!['','posted','draft','void'].includes(j.status??''))return false;
      let debit=0,credit=0;
      for(const l of j.lines){
        const d=l.debit??0,c=l.credit??0;
        if(!accounts.has(l.account)||![d,c].every(v=>typeof v==='number'&&v>=0&&v<=9e13&&Math.round(v*100)/100===v)||(d>0)===(c>0))return false;
        debit+=Math.round(d*100);credit+=Math.round(c*100);
      }
      if(!Number.isSafeInteger(debit)||debit!==credit)return false;
      if([j.totalDebit,j.totalCredit].some(x=>x!=null&&Math.round(Number(x)*100)!==debit))return false;
    }
  }
  return true;
}
// Batch the retained entries independently of the transport block boundaries.
// Preserve order. Even an unexplained reorder of a locked period requires review.
async function retainedJournal(env,account,ws,st,months){
  const digests=[];
  let chunk=[];
  for await(const rows of journalPages(env,account,ws,st)){
    for(const j of rows){
      if(![j.date,j.docDate,j.postingDate,j.postDate,j.period,j.periodLabel,j.month].some(v=>v&&months.has(evidenceMonth(v))))continue;
      chunk.push(j);
      if(chunk.length===512){
        digests.push(await journalDigest(JSON.stringify(chunk)));
        chunk=[];
      }
    }
  }
  digests.push(await journalDigest(JSON.stringify(chunk)));
  return digests.join(':');
}
