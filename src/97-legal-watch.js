// Public document metadata only. No tenant data or credentials leave this Worker.
const lawSources=[
 ['174/2025/NĐ-CP','https://vanban.chinhphu.vn/?classid=1&docid=214310&pageid=27160&typegroupid=4'],
 ['204/2025/QH15','https://vanban.chinhphu.vn/default.aspx?docid=214209&pageid=27160'],
 ['99/2025/TT-BTC','https://congbao.chinhphu.vn/van-ban/thong-tu-so-99-2025-tt-btc-46529/59652.htm']
];
let lawCache;
async function lawMetadata([code,url]){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
    let target=new URL(url),response;
    for(let hop=0;hop<=3;hop++){
      response=await fetch(target.href,{redirect:'manual',signal:controller.signal,cache:'no-store'});
      if(![301,302,303,307,308].includes(response.status))break;
      const location=response.headers.get('location');
      if(!location)throw Error();
      const next=new URL(location,target);
      if(next.origin!==target.origin||next.username||next.password)throw Error();
      await response.body?.cancel();
      target=next;
    }
    if(!response.ok||!response.headers.get('content-type')?.includes('text/html'))throw Error();
    const stream=response.body.getReader(),decoder=new TextDecoder();
    let html='',size=0;
    for(;;){
      const {done,value}=await stream.read();
      if(done)break;
      size+=value.length;
      if(size>1500000)throw Error();
      html+=decoder.decode(value,{stream:true});
    }
    html+=decoder.decode();
    const title=html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1].replace(/\s+/g,' ').trim();
    const text=html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>|&nbsp;/g,' ').replace(/\s+/g,' ');
    const pos=text.indexOf(code);
    if(!title||pos<0||!title.includes(code))throw Error();
    const section=text.slice(pos,pos+1800).split(/\b\d+\/\d{4}\/[A-ZĐ]{2,}(?:-[A-ZĐ]+)?/i).slice(1);
    const date=section[0]?.match(/(?:Ngày có hiệu lực|Hiệu lực)\s*:?\s*(\d{2}[-/]\d{2}[-/]\d{4})/i)?.[1];
    if(!date)throw Error();
    const iso=date.split(/[-/]/).reverse().join('-');
    if(!isIsoDateTg(iso))throw Error();
    const files=Array.from(html.matchAll(/href=["']([^"'?#]+\.pdf)/gi),m=>m[1]).sort();
    const bodyDigest=await sha256Hex(String(section[0]||'').replace(/\s+/g,' ').trim());
    return {code,url,read:true,effective:date.replace(/-/g,'/'),fingerprint:await sha256Hex(JSON.stringify([title,date,files,bodyDigest]))};
  }catch{return {code,url,read:false};}
  finally{clearTimeout(timer);controller.abort();}
}
function lawWatch(){
  if(lawCache && Date.now()<lawCache.until)return lawCache.promise;
  // Share the pending request. Start the TTL only after all sources settle.
  const entry={until:Infinity};
  entry.promise=Promise.all(lawSources.map(lawMetadata)).then(rows=>{
    const completed=Date.now();
    entry.until=completed+(rows.every(row=>row.read)?6*60*60*1000:60*1000);
    return {checkedAt:new Date(completed).toISOString(),rows};
  }).catch(error=>{
    if(lawCache===entry)lawCache=undefined;
    throw error;
  });
  lawCache=entry;
  return entry.promise;
}
