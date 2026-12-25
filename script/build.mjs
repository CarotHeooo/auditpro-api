// Ghép src/*.js (theo thứ tự tên file) thành worker.js. Thêm --check để chỉ kiểm tra worker.js có khớp src.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const out = readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js')).sort()
  .map((f) => readFileSync(new URL('src/' + f, root), 'utf8')).join('\n');
if (process.argv.includes('--check')) {
  if (out !== readFileSync(new URL('worker.js', root), 'utf8')) { console.error('worker.js KHÔNG khớp src/. Chạy: npm run build'); process.exit(1); }
  console.log('worker.js khớp src/');
} else { writeFileSync(new URL('worker.js', root), out); console.log('Đã tạo worker.js'); }
