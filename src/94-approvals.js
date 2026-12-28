// APPROVAL_TEAMS maps company identifiers to three distinct authenticated account IDs.
// All state transitions are single conditional statements. No bank or ledger writes.
async function paymentApprovals(request,env,account,url){
  const reply=(data,status=200)=>jsonResp(data,status,request,env);
  const deny=()=>reply({error:'Chưa được phân quyền duyệt chi cho công ty này.'},403);
  const actor=account.id;
  if(!actor||actor==='legacy'||!['user','admin'].includes(account.role))return deny();
  let config;
  try{config=JSON.parse(env.APPROVAL_TEAMS||'{}');}catch{return deny();}
  const teams=[];
  for(const [company,t] of Object.entries(config||{})){
    const roles=['maker','reviewer','payer'],ids=roles.map(k=>t?.[k]);
    if(!company.trim()||company.length>100||ids.some(x=>typeof x!=='string'||!x.trim())||new Set(ids).size!==3)continue;
    if(ids.includes(actor))teams.push({company,role:roles[ids.indexOf(actor)]});
  }
  const get=request.method==='GET';
  if(!get&&request.method!=='POST')return reply({error:'Sai phương thức'},405);
  const b=get?{}:await readJson(request,4096)||{};
  if(b.__bodyTooLarge)return reply({error:'Dữ liệu duyệt chi vượt 4096 byte.'},413);
  const company=get?url.searchParams.get('company'):b.company;
  if(get&&!company)return reply({teams,actor});
  const team=teams.find(x=>x.company===company);
  if(!team)return deny();
  const sql=s=>env.DB.prepare(s);
  const _reviewCols='id,company,ref,amount,party,status,maker,made,reviewer,reviewed,reason,payer,paid,proof';
  await sql(`CREATE TABLE IF NOT EXISTS payment_reviews(
    id INTEGER PRIMARY KEY,company TEXT NOT NULL,ref TEXT NOT NULL,amount INTEGER NOT NULL,party TEXT NOT NULL,
    status TEXT NOT NULL,maker TEXT NOT NULL,made TEXT NOT NULL,reviewer TEXT,reviewed TEXT,reason TEXT,
    payer TEXT,paid TEXT,proof TEXT, UNIQUE(company,ref), UNIQUE(company,proof))`).run();
  await sql(`CREATE TABLE IF NOT EXISTS payment_review_history(
    id INTEGER,company TEXT NOT NULL,ref TEXT NOT NULL,amount INTEGER NOT NULL,party TEXT NOT NULL,
    status TEXT NOT NULL,maker TEXT NOT NULL,made TEXT NOT NULL,reviewer TEXT,reviewed TEXT,reason TEXT,
    payer TEXT,paid TEXT,proof TEXT)`).run();
  if(get){
    const before=Number(url.searchParams.get('before')||Number.MAX_SAFE_INTEGER);
    if(!Number.isSafeInteger(before))return reply({error:'Sai trang'},400);
    const {results}=await sql('SELECT * FROM payment_reviews WHERE company=? AND id<? ORDER BY id DESC LIMIT 50').bind(company,before).all();
    return reply({rows:results,actor,role:team.role});
  }
  const clean=x=>typeof x==='string'?x.normalize('NFC').trim().replace(/\s+/g,' '):'';
  const key=x=>clean(x).replace(/\s/g,'').toUpperCase();
  const invalid=()=>reply({error:'CẦN XÁC NHẬN · Kiểm tra mã, đối tác, số tiền, lý do hoặc chứng từ.'},400);
  const ref=key(b.ref),party=clean(b.party),amount=b.amount,at=nowISO();
  if(!ref||ref.length>100||!party||party.length>160||!Number.isSafeInteger(amount)||amount<=0)return invalid();
  let result;
  if(team.role==='maker'&&b.action==='submit'){
    // Retain the rejected revision and reason in a separate audit trail.

    const old=await sql('SELECT * FROM payment_reviews WHERE company=? AND ref=?').bind(company,ref).first();
    if(old?.status==='rejected'&&old.maker===actor){
      if(b.made&&b.made!==old.made)return reply({error:'Phiên bản đã thay đổi.'},409);
      const made=new Date(Math.max(Date.parse(old.made)+1,Date.now())).toISOString();
      const cond=" WHERE id=? AND status='rejected' AND made=?";
      const args=[old.id,old.made];
      const saved=await env.DB.batch([
        sql('INSERT INTO payment_review_history('+_reviewCols+') SELECT '+_reviewCols+' FROM payment_reviews'+cond).bind(...args),
        sql("UPDATE payment_reviews SET amount=?,party=?,made=?,status='pending',reason=NULL,reviewer=NULL,reviewed=NULL"+cond).bind(amount,party,made,...args)
      ]);
      result=saved[1];
    }else{
      result=await sql("INSERT OR IGNORE INTO payment_reviews(company,ref,amount,party,status,maker,made) VALUES(?,?,?,?,'pending',?,?)").bind(company,ref,amount,party,actor,at).run();
    }
  }else if(team.role==='reviewer'&&['approve','reject'].includes(b.action)){
    const reason=clean(b.reason);
    if(reason.length>300||b.action==='reject'&&!reason)return invalid();
    result=await sql("UPDATE payment_reviews SET status=?,reviewer=?,reviewed=?,reason=? WHERE company=? AND ref=? AND amount=? AND party=? AND status='pending' AND maker<>? AND (made=? OR (?='' AND NOT EXISTS (SELECT 1 FROM payment_review_history h WHERE h.id=payment_reviews.id)))")
      .bind(b.action==='approve'?'approved':'rejected',actor,at,reason,company,ref,amount,party,actor,b.made||'',b.made||'').run();
  }else if(team.role==='payer'&&b.action==='paid'){
    const proof=key(b.proof);
    if(!proof||proof.length>100)return invalid();
    result=await sql("UPDATE OR IGNORE payment_reviews SET status='paid',payer=?,paid=?,proof=? WHERE company=? AND ref=? AND amount=? AND party=? AND status='approved' AND maker<>? AND reviewer<>?")
      .bind(actor,at,proof,company,ref,amount,party,actor,actor).run();
  }else return deny();
  return result.meta.changes===1?reply({ok:true}):reply({error:'Trùng mã hoặc dữ liệu đã thay đổi. Tải lại để đối chiếu.'},409);
}
