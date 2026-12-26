// Ghép src/*.js (theo thứ tự tên file) thành worker.js. Thêm --check để chỉ kiểm tra worker.js có khớp src.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const root = new URL('../', import.meta.url);
// Các mảnh cũ, đã nằm trong 99-router.js: không ghép vào worker.js.
const OLD = new Set(['00-entry-auth.js', '01-telegram.js', '02-backup.js', '03-sync.js', '04-files.js', '05-ai-proxy.js']);
const out = readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js') && !OLD.has(f)).sort()
  .map((f) => readFileSync(new URL('src/' + f, root), 'utf8')).join('\n');
if (process.argv.includes('--check')) {
  if (out !== readFileSync(new URL('worker.js', root), 'utf8')) { console.error('worker.js KHÔNG khớp src/. Chạy: npm run build'); process.exit(1); }
  console.log('worker.js khớp src/');
} else { writeFileSync(new URL('worker.js', root), out); console.log('Đã tạo worker.js'); }
