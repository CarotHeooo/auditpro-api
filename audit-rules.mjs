// AuditPro • AP01–AP09. This is a build-time guard, never served by the app.
import {readFileSync,existsSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('./',import.meta.url));
const read=name=>readFileSync(join(root,name),'utf8').replace(/\r\n/g,'\n');
const fail=message=>{throw Error('AuditPro · '+message)};
export function checkRules(role){
  const fe=role==='FE';
  if(!fe&&role!=='BE') fail('Chọn đúng kho FE hoặc BE.');
  const rules=read('AGENTS.md');
  for(const id of ['AP01','AP02','AP03','AP04','AP05','AP06','AP07','AP08','AP09']){
    if(rules.split('## '+id+' · ').length!==2)fail('Thiếu hoặc trùng mục '+id+' trong AGENTS.md');
  }
  for(const item of ['AuditInput','signedProjected','trivial','Smart Scan','Telegram','CORE_ASSETS','HANDOVER.md','CHƯA TEST']){
    if(!rules.includes(item))fail('AGENTS.md thiếu '+item);
  }
  for(const file of ['GEMINI.md','CLAUDE.md','.github/copilot-instructions.md']){
    if(!read(file).includes('AGENTS.md'))fail(file+' phải trỏ tới AGENTS.md');
  }
  const expected=fe?['quality/run.mjs','quality/contracts.test.mjs','quality/browser.py','quality/inventory.mjs','quality/cases.js','quality/policy.py']:['script/build.mjs','test/api.test.mjs'];
  for(const path of expected){
    if(!read(path).trim())fail('Tệp rỗng '+path);
    const base=path.split('/').pop();
    if(existsSync(join(root,base)))fail('Sai vị trí '+base+'. Kiểm tra '+path+' trước khi xử lý bản trùng.');
  }
  const required=fe?{
    'index.html':['AGENTS.md'],
    'part-accounting-pro-00-workspaces.js':['AGENTS.md','AP02'],
    'part-smart-scan-accounting-00-utils.js':['AGENTS.md','AP05'],
    'part-init-00-startup.js':['AGENTS.md','AP06'],
    'quality/run.mjs':['quality/contracts.test.mjs','quality/browser.py','verify.mjs'],
    'quality/browser.py':['check_policy,','restore_checks'],
    'quality/policy.py':['computePayroll','suggestAccountingEntry','computeMateriality','queryAiLocal']
  }:{'src/00-config.js':['AGENTS.md','AP05']};
  for(const [file,markers] of Object.entries(required)){
    const source=read(file);
    for(const marker of markers)if(!source.includes(marker))fail(file+' thiếu '+marker+'. Xác minh quy tắc hoặc ca thử tương đương.');
  }
  if(!fe){
    const pkg=JSON.parse(read('package.json'));
    if(pkg.scripts.test!=='node script/build.mjs --check && node --test test/api.test.mjs')fail('Kiểm tra npm test và đường dẫn bộ thử API.');
    for(const file of readdirSync(root)){
      if(/^\d\d[a-z]?-.+\.js$/.test(file))fail('Kiểm tra vị trí src/'+file);
    }
  }
  console.log('AuditPro '+role+' · AP01–AP09 và cấu trúc nguồn OK');
}
