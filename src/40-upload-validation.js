
const ALLOWED_UPLOAD_EXTS = new Set([
  '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif',
  '.xlsx', '.xls', '.csv', '.xml', '.doc', '.docx', '.txt', '.json'
]);
const ALLOWED_EXT_MIMES = {
  '.pdf': new Set(['application/pdf']),
  '.png': new Set(['image/png']),
  '.jpg': new Set(['image/jpeg']),
  '.jpeg': new Set(['image/jpeg']),
  '.webp': new Set(['image/webp']),
  '.gif': new Set(['image/gif']),
  '.xlsx': new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  '.xls': new Set(['application/vnd.ms-excel']),
  '.csv': new Set(['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel']),
  '.xml': new Set(['application/xml', 'text/xml', 'text/plain']),
  '.docx': new Set(['application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  '.doc': new Set(['application/msword']),
  '.txt': new Set(['text/plain']),
  '.json': new Set(['application/json', 'text/plain']),
};
function verifyUploadBytes(name, contentType, bin) {
  const lower = String(name || '').toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  if (!ALLOWED_UPLOAD_EXTS.has(ext)) return { ok: false, error: 'Đuôi file không được phép: ' + (ext || '(không có)') };
  const CANONICAL_EXT_MIME = {
    '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.gif': 'image/gif',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.xls': 'application/vnd.ms-excel', '.csv': 'text/csv', '.xml': 'application/xml',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.doc': 'application/msword', '.txt': 'text/plain', '.json': 'application/json',
  };
  let ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  const validMimes = ALLOWED_EXT_MIMES[ext];
  if (!ct || ct === 'application/octet-stream') {
    // iPhone Safari / Telegram đôi khi gửi MIME rỗng hoặc octet-stream -> suy từ đuôi file + magic bytes.
    ct = CANONICAL_EXT_MIME[ext] || '';
  } else if (!validMimes || !validMimes.has(ct)) {
    return { ok: false, error: `MIME type "${ct}" không khớp với đuôi file ${ext}.` };
  }
  if(ext==='.csv'&&ct==='application/vnd.ms-excel')ct='text/csv';
  if (!bin || bin.length === 0) return { ok: false, error: 'File rỗng.' };
  if (bin.length > MAX_UPLOAD_BYTES) return { ok: false, error: 'File vượt giới hạn 10 MB.' };
  const head = Array.from(bin.slice(0, 12));
  const startsWith = (sig) => sig.every((b, i) => head[i] === b);
  const textHead = new TextDecoder('utf-8', { fatal: false }).decode(bin.slice(0, 512)).trimStart().toLowerCase();
  if(ext==='.xml'){
    const xml=new TextDecoder().decode(bin);
    if(xml.includes('\0')||/<\s*(?:[\w.-]+:)?(?:svg|script|html|iframe|object|embed)\b|<!doctype\b|<\?xml-stylesheet\b/i.test(xml))
      return {ok:false,error:'XML chứa nội dung không được hỗ trợ.'};
  }
  // Chặn tuyệt đối HTML / SVG / script giả mạo
  if (/^<!doctype\s+html|^<html|^<script|^<svg|^<\?php/.test(textHead)) {
    return { ok: false, error: 'Nội dung file chứa mã HTML/SVG/script bị chặn.' };
  }
  if (ext === '.pdf' && !startsWith([0x25, 0x50, 0x44, 0x46])) return { ok: false, error: 'File PDF không đúng magic bytes (%PDF).' };
  if (ext === '.png' && !startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ok: false, error: 'File PNG không đúng magic bytes.' };
  if ((ext === '.jpg' || ext === '.jpeg') && !startsWith([0xff, 0xd8, 0xff])) return { ok: false, error: 'File JPEG không đúng magic bytes.' };
  if (ext === '.gif' && !(startsWith([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))) return { ok: false, error: 'File GIF không đúng magic bytes.' };
  if (ext === '.webp' && !(startsWith([0x52, 0x49, 0x46, 0x46]) && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50)) return { ok: false, error: 'File WebP không đúng magic bytes.' };
  if ((ext === '.xlsx' || ext === '.docx') && !startsWith([0x50, 0x4b, 0x03, 0x04])) return { ok: false, error: 'File Office (.xlsx/.docx) không đúng chữ ký ZIP.' };
  if ((ext === '.xls' || ext === '.doc') && !startsWith([0xd0, 0xcf, 0x11, 0xe0])) return { ok: false, error: 'File Office cũ (.xls/.doc) không đúng chữ ký OLE2.' };
  return { ok: true, ext, contentType: ct };
}


// ---------- Telegram ----------
function appUrl(env) { return (env.APP_URL || 'https://carotheooo.github.io/Kiemtoan/').trim(); }
