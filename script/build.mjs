import {checkRules} from '../audit-rules.mjs';
checkRules('BE');
// Required sources must survive partial uploads. A new numbered module is still
// discovered automatically. Add it here when other modules depend on it.
import {readFileSync,readdirSync,renameSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=new URL('../',import.meta.url);
const old=new Set(['00-entry-auth.js','01-telegram.js','02-backup.js','03-sync.js','04-files.js','05-ai-proxy.js']);
const required=[
  '00-config.js','10-http-security.js','20-database.js','30-ratelimit-session.js',
  '40-upload-validation.js','50-telegram-api.js','60-telegram-screens.js',
  '69-shared-formulas.js','70-telegram-accounting.js','80-telegram-webhook.js','90-auth-admin.js',
  '94-approvals.js','95-ai-providers.js','96-file-locks.js','97-legal-watch.js',
  '98-journal-blocks.js','99-router.js'
];
// Explicit sync only. Standalone CI builds the committed snapshot without network or FE.
const sources=['Kiemtoan-main','Kiemtoan'].map(n=>new URL('../'+n+'/js-input-rules.js',root)).filter(x=>existsSync(x));
const sync=process.argv.includes('--sync-formulas');
if(sync&&process.argv.includes('--check'))throw Error('Không đồng bộ khi đang kiểm tra.');
if(sync||sources.length){
  if(sources.length!==1)throw Error('Cần đúng một kho Kiemtoan hoặc Kiemtoan-main bên cạnh API.');
  const source=readFileSync(sources[0],'utf8').replace(/\r\n/g,'\n');
  if(!source.includes('function taxSummary(state)'))throw Error('Thiếu bộ công thức chung.');
  const file=new URL('src/69-shared-formulas.js',root);
  const snapshot='// GENERATED from Kiemtoan/js-input-rules.js. Do not edit.\n'+source;
  if(sync)writeFileSync(file,snapshot);
  else if(!existsSync(file)||readFileSync(file,'utf8').replace(/\r\n/g,'\n')!==snapshot)
    throw Error('Công thức FE và API lệch nhau. Đối chiếu nguồn rồi chạy npm run build -- --sync-formulas.');
}
const names=readdirSync(new URL('src/',root)).filter(f=>f.endsWith('.js')&&!old.has(f)).sort();
const files=new Map(names.map(name=>[name,readFileSync(new URL('src/'+name,root),'utf8')]));
const missing=required.filter(f=>!files.get(f)?.trim());
if(missing.length)throw Error('Thiếu hoặc rỗng '+missing.map(f=>'src/'+f).join(', ')+'. Khôi phục nguồn trước khi build.');
for(const name of names){
  if(!/^\d\d[a-z]?-[a-z0-9-]+\.js$/.test(name)||!files.get(name).trim())
    throw Error('Kiểm tra tên hoặc nội dung src/'+name);
}
const target=new URL('worker.js',root);
const output=[...files.values()].join('\n');
if(process.argv.includes('--check')){
  const current=existsSync(target)?readFileSync(target,'utf8'):'';
  if(current!==output){
    let offset=0;
    for(const [name,part] of files){
      if(!current.startsWith(part,offset)||current[offset+part.length]!==output[offset+part.length]){
        console.error('worker.js KHÔNG khớp src/. Kiểm tra từ src/'+name+' và thứ tự ghép.');break;
      }
      offset+=part.length+1;
    }
    console.error('Đối chiếu nguồn, chạy npm run build và cập nhật worker.js cùng src/.');
    process.exitCode=1;
  }else console.log('worker.js khớp src/');
}else{
  const tmp=new URL('.worker-'+process.pid+'.mjs',root);
  writeFileSync(tmp,output,{flag:'wx'});
  try{
    const result=spawnSync(process.execPath,['--check',fileURLToPath(tmp)],{stdio:'inherit'});
    if(result.status!==0)throw result.error||Error('Lỗi cú pháp. Giữ nguyên worker.js.');
    renameSync(tmp,target);
    console.log('Đã tạo worker.js');
  }finally{if(existsSync(tmp))unlinkSync(tmp);}
}
