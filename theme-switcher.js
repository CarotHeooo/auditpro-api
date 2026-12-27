/* AuditPro Theme Switcher — lưu lựa chọn trên máy, đổi ngay và đóng chéo menu user */
(function () {
  const STORAGE_KEY = 'auditpro_theme_v1';
  const META_COLORS = {
    navy: '#EBF0F5',
    emerald: '#EBF2EF',
    slate: '#EAEEF2',
    dark: '#0F172A'
  };

  function applyTheme(name) {
    const key = META_COLORS[name] ? name : 'navy';
    document.documentElement.setAttribute('data-theme', key);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', META_COLORS[key]);
    document.querySelectorAll('.hdr-theme-opt[data-set-theme]').forEach((el) => {
      const active = el.getAttribute('data-set-theme') === key;
      el.classList.toggle('active', active);
      el.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    try { localStorage.setItem(STORAGE_KEY, key); } catch (_) {}
  }

  function closeUserMenu() {
    const dd = document.getElementById('headerUserDropdown');
    const pill = document.getElementById('headerUserPill');
    if (dd) {
      dd.classList.remove('open');
      if (dd.style && dd.style.display === 'block') dd.style.display = 'none';
    }
    if (pill) pill.setAttribute('aria-expanded', 'false');
  }

  let initial = 'navy';
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && META_COLORS[saved]) initial = saved;
  } catch (_) {}
  applyTheme(initial);

  function bind() {
    const btn = document.getElementById('hdrThemeBtn');
    const pop = document.getElementById('hdrThemePopover');
    if (!btn || !pop) return;

    const close = () => {
      pop.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
    };

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !pop.classList.contains('open');
      if (willOpen) {
        closeUserMenu();
        pop.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      } else {
        close();
      }
    });

    pop.querySelectorAll('.hdr-theme-opt[data-set-theme]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        applyTheme(el.getAttribute('data-set-theme'));
        close();
      });
    });

    // Capture phase: đảm bảo bấm vào avatar / nút khác dù stopPropagation vẫn đóng popover theme
    document.addEventListener('click', (e) => {
      if (pop.classList.contains('open') && !pop.contains(e.target) && e.target !== btn) {
        close();
      }
    }, true);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && pop.classList.contains('open')) {
        close();
        btn.focus();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
