const CACHE_NAME = 'auditpro-cache-v12.00';
const CORE_ASSETS = [
  './',
  './index.html',
  './accounting-pro.css?v=1200',
  './accounting-pro.js?v=1099',
  './smart-scan-accounting.css?v=1200',
  './smart-scan-accounting.js?v=1200',
  './expert-system.css?v=1200',
  './expert-system.js?v=1108',
  './expert-library.css?v=1200',
  './expert-library.js?v=1099',
  './js-core-state.js?v=1097',
  './js-core-utils.js?v=1097',
  './js-data-db.js?v=1097',
  './js-data-sample-data.js?v=1097',
  './js-ui-navigation-dashboard.js?v=1083',
  './js-auditing-audits-findings.js?v=1069',
  './js-smart-scan-camera.js?v=1097',
  './js-smart-scan-import-image.js?v=1100',
  './js-smart-scan-ocr-extraction.js?v=1104',
  './js-documents-documents.js?v=1104',
  './js-auditing-data-quality.js?v=1069',
  './js-auditing-anomaly.js?v=1069',
  './js-ai-assistant.js?v=1069',
  './js-ui-settings.js?v=1097',
  './js-auditing-phase2-views.js?v=1069',
  './js-auditing-procedures.js?v=1069',
  './js-auditing-sampling.js?v=1069',
  './js-reports-reviews-reports.js?v=1069',
  './js-auditing-risk-planning.js?v=1069',
  './js-documents-contract-crop-search.js?v=1069',
  './js-security-pin-roles.js?v=1095',
  './js-auditing-finding-qa.js?v=1097',
  './js-auditing-analytics-rcm.js?v=1097',
  './js-modules-programs-staff-cases-library.js?v=1097',
  './js-ai-providers.js?v=1097',
  './js-data-excel-backup.js?v=1097',
  './js-documents-pdf-zip-sla.js?v=1069',
  './js-auditing-rootcause-minutes.js?v=1069',
  './js-data-legal-library.js?v=1069',
  './js-ui-smart-alerts-tabbar.js?v=1097',
  './js-auditing-enterprise-detectors.js?v=1069',
  './js-auditing-intelligence.js?v=1200',
  './js-auditing-traceability.js?v=1069',
  './js-cloud-cloud-core.js?v=1095',
  './js-cloud-cloud-sync.js?v=1095',
  './js-cloud-r2-files.js?v=1097',
  './js-data-guide-autobackup.js?v=1095',
  './js-app-init.js?v=1095',
  './js-event-bindings.js?v=1104',
  './css-main.css?v=1200',
  './css-findings-compact.css?v=1200',
  './design-system.css?v=1200',
  './emerald-theme.css?v=1200',
  './emerald-shell.js?v=1105',
  './manifest.json',
  './og-share-tu-v921.jpg',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Từng asset riêng: 1 file thiếu (VD icon) không làm hỏng toàn bộ precache offline
      return Promise.allSettled(CORE_ASSETS.map((u) => cache.add(u)))
        .then((rs) => {
          const failed = rs.filter((r) => r.status === 'rejected').length;
          if (failed) console.warn('[AuditPro SW] Precache thiếu ' + failed + '/' + CORE_ASSETS.length + ' asset');
        });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Không cache các lời gọi API AI
  if (
    url.hostname.includes('anthropic.com') ||
    url.hostname.includes('openai.com') ||
    url.hostname.includes('generativelanguage.googleapis.com') ||
    url.hostname.includes('api.groq.com') ||
    url.hostname.includes('openrouter.ai') ||
    url.hostname.endsWith('.workers.dev')
  ) {
    return;
  }

  // Network-first cho HTML, Cache-first cho tài nguyên tĩnh cùng origin & CDN
  if (req.mode === 'navigate' || url.pathname.endsWith('index.html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  if (url.origin === self.location.origin) {
    // Network-first cho JS/CSS để không bao giờ kẹt bản sửa lỗi cũ trên iPhone Safari
    if (url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) {
      event.respondWith(
        fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((cache) =>
                cache.keys().then((keys) => {
                  const p = url.pathname;
                  return Promise.all(keys.filter((k) => { try { return new URL(k.url).pathname === p && k.url !== req.url; } catch (_) { return false; } }).map((k) => cache.delete(k)));
                }).then(() => cache.put(req, clone))
              );
            }
            return res;
          })
          .catch(() => caches.match(req))
      );
      return;
    }
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        });
      })
    );
    return;
  }

  // Cache-first có fallback cho CDN (Chart.js, Tesseract.js)
  if (url.hostname.includes('jsdelivr.net') || url.hostname.includes('cdnjs.cloudflare.com') || url.hostname.includes('cdn.sheetjs.com')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
            }
            return res;
          })
          .catch(() => cached);
      })
    );
  }
});
