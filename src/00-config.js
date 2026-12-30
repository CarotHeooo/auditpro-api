// AuditPro · Đọc AGENTS.md trước khi sửa. AP05–06 · Quyền, khóa kỳ, độ tin cậy AI và đồng bộ. Sửa src/*.js rồi npm run build.
// Repo: CarotHeooo/auditpro-api | File: worker.js
// AuditPro Backend v2.4.40 — Security Hardened (Bao mat #4-#11), tai khoan do admin tao.
// Du lieu Cloudflare D1/R2 tach rieng theo account_id. Admin khong doc du lieu user khac.
// Bien Cloudflare: AUTH_TOKEN, ALLOWED_ORIGIN, TELEGRAM_BOT_TOKEN,
// TELEGRAM_WEBHOOK_SECRET (BAT BUOC), APP_URL (tuy chon).
// AUTH_TOKEN chi dung mot lan de tao admin dau tien va thao tac webhook ky thuat.
// KHONG ghi token vao file nay / wrangler.toml (repo Public).

const VERSION = '2.4.40';
const ALLOWED_STORES = new Set([
  'audits', 'findings', 'documents', 'logs', 'risk_universe',
  'annual_plan', 'reviews', 'samples', 'rcm', 'employees',
  'cases', 'library', 'procedures', 'app_state'
]);
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_JSON_BYTES = 5 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const R2_QUOTA_BYTES = 10000000000; // 10 GB, shared bucket target, not a billing guarantee
const R2_HARD_STOP_PCT = 95; // Chặn upload mới ở 95% (9,5 GB) cho kho dùng chung
const R2_WARN_70_PCT = 70;
const R2_WARN_85_PCT = 85;
const R2_CAT_EVIDENCE_BYTES = 7 * 1024 * 1024 * 1024;
const R2_CAT_DOCS_BYTES = 1 * 1024 * 1024 * 1024;
const R2_CAT_BACKUP_BYTES = Math.floor(1.5 * 1024 * 1024 * 1024);
const D1_QUOTA_BYTES = 500 * 1024 * 1024; // 500 MB / DB free tier
const SESSION_DAYS = 14;
const PBKDF2_ITERATIONS = 100000; // Cloudflare Workers cap PBKDF2 at 100000 iterations
const _schemaReadyDbs = new WeakSet();
