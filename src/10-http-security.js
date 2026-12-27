
function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGIN || 'https://carotheooo.github.io').trim().replace(/\/+$/, '');
  const isLocal = env && env.ALLOW_LOCALHOST === '1' && (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:'));
  const allowOrigin = (origin === allowed || isLocal) ? origin : allowed;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}
function jsonResp(data, status, request, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...corsHeaders(request, env), ...(status===429&&data?.retry_after?{'Retry-After':String(data.retry_after)}:{}) },
  });
}
function timingSafeEqualStr(a, b) {
  const sa = String(a || ''); const sb = String(b || '');
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}
function bearerToken(request) {
  const auth = request.headers.get('Authorization') || '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}
function isAuthToken(request, env) {
  const expected = (env.AUTH_TOKEN || '').trim();
  return Boolean(expected) && timingSafeEqualStr(bearerToken(request), expected);
}
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
function bytesToBase64(bytes) {
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}
function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function randomToken(bytes) {
  const arr = new Uint8Array(bytes || 32);
  crypto.getRandomValues(arr);
  return bytesToBase64(arr).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function randomId(prefix) { return `${prefix}_${Date.now().toString(36)}_${randomToken(9)}`; }
async function hashPassword(password, saltB64, iterations) {
  const salt = saltB64 ? base64ToBytes(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: Math.min(Number(iterations) || PBKDF2_ITERATIONS, 100000) }, key, 256);
  return { hash: bytesToBase64(new Uint8Array(bits)), salt: bytesToBase64(salt), iterations: Math.min(Number(iterations) || PBKDF2_ITERATIONS, 100000) };
}
async function verifyPassword(password, account) {
  if (!account || !account.password_hash || !account.password_salt) return false;
  const got = await hashPassword(password, account.password_salt, Number(account.password_iterations) || PBKDF2_ITERATIONS);
  return timingSafeEqualStr(got.hash, account.password_hash);
}
function safeFileName(name) {
  const clean = String(name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (clean.length<=80) return clean;
  const ext = clean.match(/\.[a-zA-Z0-9]{1,10}$/)?.[0] || '';
  return clean.slice(0,80-ext.length)+ext;
}
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function nowISO() { return new Date().toISOString(); }

function formatDateTimeVN(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 19).replace('T', ' ');
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(d);
    const p = {};
    parts.forEach((part) => { p[part.type] = part.value; });
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
  } catch (e) {
    return raw.slice(0, 19).replace('T', ' ');
  }
}
function publicUser(a) {
  if (!a) return null;
  return {
    id: a.id, username: a.username, display_name: a.display_name || a.username,
    role: a.role, must_change_password: Boolean(a.must_change_password),
    disabled: Boolean(a.disabled), created_at: a.created_at, last_login_at: a.last_login_at || null,
  };
}
function validUsername(u) { return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(String(u || '')); }
function validPassword(p) { return String(p || '').length >= 8 && String(p || '').length <= 128; }
