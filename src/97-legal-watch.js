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
    const response=await fetch(url,{redirect:'error',signal:controller.signal,cf:{cacheTtl:21600,cacheEverything:true}});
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
    const date=text.slice(pos).match(/(?:Ngày có hiệu lực|Hiệu lực)\s*:?\s*(\d{2}[-/]\d{2}[-/]\d{4})/i)?.[1];
    if(!date)throw Error();
    const files=Array.from(html.matchAll(/href=["']([^"'?#]+\.pdf)/gi),m=>m[1]).sort();
    return {code,url,read:true,effective:date.replace(/-/g,'/'),fingerprint:await sha256Hex(JSON.stringify([title,date,files]))};
  }catch{return {code,url,read:false};}
  finally{clearTimeout(timer);controller.abort();}
}
function lawWatch(){
 if(!lawCache||Date.now()>=lawCache.until){
   const checkedAt=new Date().toISOString();
   const promise=Promise.all(lawSources.map(lawMetadata)).then(rows=>({checkedAt,rows}));
   lawCache={until:Date.now()+21600000,promise};
 }
 return lawCache.promise;
}
