/* ============================================================
   ui.js — shared UI helpers
   ------------------------------------------------------------
   Icons, escaping, toasts, modals, confirm dialogs and a few
   formatters. Views build markup with template strings and use
   RMTP.ui.esc() around any user-supplied text.
   ============================================================ */
RMTP.ui = (function () {

  /* --- HTML escape (use around ALL user data in templates) --- */
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* --- Icon set (Lucide-style). Returns an <svg> string. --- */
  const ICONS = {
    grid:   '<path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z"/>',
    menu:   '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
    book:   '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5l-8.4 8.4a2.1 2.1 0 0 1-3-3l8.4-8.4a4 4 0 0 0-2-2z"/>',
    box:    '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
    clip:   '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><path d="M9 12h6M9 16h4"/>',
    power:  '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>',
    wave:   '<path d="M2 12h3l2-7 4 16 3-11 2 5h6"/>',
    bulb:   '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V18h6v-1.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/>',
    screen: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    plus:   '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    x:      '<path d="M18 6 6 18M6 6l12 12"/>',
    chevR:  '<path d="m9 18 6-6-6-6"/>',
    chevL:  '<path d="m15 18-6-6 6-6"/>',
    check:  '<path d="M20 6 9 17l-5-5"/>',
    pen:    '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    trash:  '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>',
    print:  '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
    alert:  '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
    calendar:'<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    arrowR: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    arrowU: '<path d="m18 15-6-6-6 6"/>',
    arrowD: '<path d="m6 9 6 6 6-6"/>',
    'chevron-left': '<path d="m15 18-6-6 6-6"/>',
    'chevron-right': '<path d="m9 18 6-6-6-6"/>',
    reset:  '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    award:  '<circle cx="12" cy="8" r="6"/><path d="M15.5 13.5 17 22l-5-3-5 3 1.5-8.5"/>',
    users:  '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    pin:    '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
    clock:  '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    file:   '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5"/><path d="M12 3v12"/>',
    link:   '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    image:  '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-5-5L5 21"/>',
    mail:   '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    send:   '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    film:   '<rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/>',
    globe:  '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    sliders:'<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    music:  '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    mic:    '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
    volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    qr:     '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/>',
    zap:    '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    wind:   '<path d="M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2"/><path d="M9.6 4.6A2 2 0 1 1 11 8H2"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2"/>',
    sparkles:'<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
    tool:   '<path d="M14.7 6.3a4 4 0 0 0 5 5l-8.4 8.4a2.1 2.1 0 0 1-3-3l8.4-8.4a4 4 0 0 0-2-2z"/>',
    eye:    '<path d="2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    list:   '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
    user:   '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    cart:   '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
    package:'<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
    chevD:  '<path d="m6 9 6 6 6-6"/>',
    chevU:  '<path d="m18 15-6-6-6 6"/>',
    arrowL: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    printer:'<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
    refresh:'<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 21h5v-5"/>',
    download:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    copy:   '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    'corner-down-right':'<polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>',
    close:  '<path d="M18 6 6 18M6 6l12 12"/>',
    save:   '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
    warning:'<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
    gear:   '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    mapPin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
    edit:   '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    info:   '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
    split:  '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>',
    tag:    '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
    hash:   '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>',
    slash:  '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>',
    phone:  '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
    'file-text':'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><line x1="10" y1="9" x2="8" y2="9"/>',
    'edit-3':'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    scissors:'<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>',
    chat:   '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    lock:   '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  };
  function icon(name, cls) {
    const path = ICONS[name] || ICONS.box;
    return '<svg class="' + (cls || 'w-5 h-5') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + '</svg>';
  }

  /* --- Toast --- */
  function toast(message, type) {
    const layer = document.getElementById('toast-layer');
    const colours = { ok: 'var(--ok)', danger: 'var(--danger)', info: 'var(--info)' };
    const c = colours[type] || 'var(--accent)';
    const el = document.createElement('div');
    el.className = 'panel modal-in pointer-events-auto px-4 py-2.5 text-sm font-medium flex items-center gap-2 shadow-lg';
    el.style.borderColor = 'color-mix(in srgb, ' + c + ' 45%, var(--line))';
    el.innerHTML = '<span class="w-2 h-2 rounded-full" style="background:' + c + '"></span>' + esc(message);
    layer.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .3s, transform .3s';
      el.style.opacity = '0'; el.style.transform = 'translateY(6px)';
      setTimeout(() => el.remove(), 300);
    }, 2600);
  }

  /* --- Modal ---
     opts: { title, body (html string), footer (html string or array), actions (html string or array), size, locked } 
     Also supports modal(title, bodyHtml, options/footer)
     Returns { root, close }. Caller queries root for its own fields/buttons. */
  // Open dialogs, oldest first. Only the top one reacts to Esc / Tab.
  const openModals = [];
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function modal(opts, maybeBody, maybeFooter) {
    if (typeof opts === 'string') {
      opts = Object.assign(
        { title: opts, body: maybeBody || '' },
        typeof maybeFooter === 'object' ? maybeFooter : (maybeFooter ? { footer: maybeFooter } : {})
      );
    }
    opts = opts || {};

    let footerHtml = '';
    if (opts.footer) {
      footerHtml = Array.isArray(opts.footer) ? opts.footer.join('') : String(opts.footer);
    } else if (opts.actions) {
      if (Array.isArray(opts.actions)) {
        footerHtml = opts.actions.map((act, idx) => {
          if (typeof act === 'string') return act;
          if (act && typeof act === 'object') {
            const cls = act.type === 'primary' ? 'btn btn-primary' : (act.type === 'danger' ? 'btn btn-danger' : 'btn btn-ghost');
            return '<button type="button" class="' + cls + '" ' + (act.id ? 'id="' + act.id + '" ' : '') + 'data-modal-action="' + idx + '">' + esc(act.label || 'OK') + '</button>';
          }
          return '';
        }).join('');
      } else {
        footerHtml = String(opts.actions);
      }
    }

    const layer = document.getElementById('modal-layer');
    const root = document.createElement('div');
    // inset-x-0 + top set by fit(); height tracks the VISIBLE viewport so the
    // sheet never sits behind the mobile keyboard or run off the bottom.
    root.className = 'fixed inset-x-0 top-0 z-40 flex items-end md:items-center justify-center p-0 md:p-4';
    root.innerHTML =
      '<div class="absolute inset-0 bg-black/60" data-backdrop></div>' +
      '<div role="dialog" aria-modal="true" class="modal-in panel relative w-full ' + (opts.size || 'md:max-w-lg') +
        ' md:rounded-2xl rounded-t-2xl rounded-b-none max-h-[92vh] md:max-h-[90vh] flex flex-col shadow-2xl">' +
        '<div class="w-10 h-1 rounded-full bg-line/80 mx-auto mt-2.5 -mb-1 md:hidden shrink-0"></div>' +
        '<div class="flex items-center justify-between px-4 sm:px-5 py-3 sm:py-4 border-b border-line shrink-0 gap-2">' +
          '<h3 class="font-display text-base sm:text-lg font-semibold truncate pr-2">' + esc(opts.title || '') + '</h3>' +
          (opts.locked ? '' : '<button data-close class="text-muted hover:text-ink p-1 -mr-1 shrink-0 rounded-lg hover:bg-panel2 transition-colors" aria-label="Close">' + icon('x') + '</button>') +
        '</div>' +
        '<div class="px-4 sm:px-5 py-3 sm:py-4 overflow-y-auto min-h-0 overscroll-contain">' + (opts.body || '') + '</div>' +
        (footerHtml ? '<div class="px-4 sm:px-5 py-3 sm:py-4 border-t border-line flex flex-wrap justify-end gap-2 shrink-0">' + footerHtml + '</div>' : '') +
      '</div>';
    layer.appendChild(root);
    const panel = root.querySelector('[role="dialog"]');
    const titleEl = panel.querySelector('h3');
    if (titleEl) { titleEl.id = 'modal-title-' + (openModals.length + 1) + '-' + Date.now().toString(36); panel.setAttribute('aria-labelledby', titleEl.id); }
    const opener = document.activeElement;
    const entry = { root };
    openModals.push(entry);

    // Size the container to the visible viewport (excludes keyboard + browser UI).
    function fit() {
      const vv = window.visualViewport;
      root.style.height = (vv ? vv.height : window.innerHeight) + 'px';
      root.style.top = (vv ? vv.offsetTop : 0) + 'px';
    }
    fit();
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', fit);
      window.visualViewport.addEventListener('scroll', fit);
    }

    // Close handlers run exactly once, however the modal is dismissed
    // (backdrop, Escape, a data-close button, or m.close()).
    let closed = false;
    const closeHandlers = typeof opts.onClose === 'function' ? [opts.onClose] : [];
    function onClose(fn) { if (typeof fn === 'function') closeHandlers.push(fn); }
    function close() {
      if (closed) return;
      closed = true;
      root.style.opacity = '0';
      setTimeout(() => root.remove(), 150);
      document.removeEventListener('keydown', onKey);
      const i = openModals.indexOf(entry);
      const wasTop = i === openModals.length - 1;
      if (i > -1) openModals.splice(i, 1);
      // Hand focus back to whatever opened this dialog.
      if (wasTop && opener && opener.isConnected && typeof opener.focus === 'function') {
        try { opener.focus({ preventScroll: true }); } catch (e) {}
      }
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', fit);
        window.visualViewport.removeEventListener('scroll', fit);
      }
      closeHandlers.forEach((fn) => { try { fn(); } catch (err) { console.error(err); } });
    }
    function onKey(e) {
      if (openModals[openModals.length - 1] !== entry) return; // a dialog on top of this one handles it
      if (e.key === 'Escape') {
        if (opts.locked || e.defaultPrevented) return; // e.g. a dropdown inside already handled it
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab') {
        // Keep keyboard focus inside the dialog.
        const items = Array.from(panel.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (!items.length) { e.preventDefault(); return; }
        const first = items[0], last = items[items.length - 1];
        const active = document.activeElement;
        if (!panel.contains(active)) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      }
    }

    document.addEventListener('keydown', onKey);
    if (!opts.locked) {
      root.querySelector('[data-backdrop]').addEventListener('click', close);
    }
    root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

    if (Array.isArray(opts.actions)) {
      opts.actions.forEach((act, idx) => {
        if (act && typeof act.click === 'function') {
          const btn = root.querySelector('[data-modal-action="' + idx + '"]');
          if (btn) btn.addEventListener('click', () => act.click({ root, close }));
        }
      });
    }

    const firstField = root.querySelector('.field, button[data-primary]');
    if (firstField) setTimeout(() => firstField.focus(), 30);

    return { root, close, onClose };
  }

  /* --- Confirm dialog (Promise<boolean>) --- */
  function confirm(message, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const m = modal({
        title: opts.title || 'Are you sure?',
        body: '<p class="text-sm text-muted">' + esc(message) + '</p>',
        footer:
          '<button class="btn btn-ghost" data-cancel>Cancel</button>' +
          '<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-ok data-primary>' +
            esc(opts.confirmLabel || 'Confirm') + '</button>',
      });
      let answer = false;
      m.onClose(() => resolve(answer)); // Esc / backdrop / X resolve false
      m.root.querySelector('[data-cancel]').addEventListener('click', () => { m.close(); });
      m.root.querySelector('[data-ok]').addEventListener('click', () => { answer = true; m.close(); });
    });
  }

  /* --- Status pill --- */
  function pill(label, colourVar) {
    return '<span class="pill" style="border-color:color-mix(in srgb,' + colourVar + ' 40%,var(--line));color:' + colourVar + '">' +
      '<span class="dot" style="background:' + colourVar + '"></span>' + esc(label) + '</span>';
  }

  /* --- Empty state --- */
  function empty(iconName, title, hint) {
    return '<div class="text-center py-16 px-6">' +
      '<div class="mx-auto w-12 h-12 rounded-2xl bg-panel2 border border-line flex items-center justify-center text-muted mb-4">' +
        icon(iconName, 'w-6 h-6') + '</div>' +
      '<p class="font-display font-semibold">' + esc(title) + '</p>' +
      (hint ? '<p class="text-sm text-muted mt-1 max-w-sm mx-auto">' + esc(hint) + '</p>' : '') +
    '</div>';
  }

  /* --- Page header used by every view --- */
  function pageHeader(eyebrow, title, actionsHtml) {
    return '<div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6 w-full">' +
      '<div class="min-w-0 flex-1">' +
        '<p class="eyebrow mb-1">' + esc(eyebrow) + '</p>' +
        '<h1 class="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">' + esc(title) + '</h1>' +
      '</div>' +
      (actionsHtml ? '<div class="flex items-center flex-wrap gap-2 shrink-0 w-full lg:w-auto justify-start lg:justify-end">' + actionsHtml + '</div>' : '') +
    '</div>';
  }

  function formatDate(iso) {
    if (!iso) return '';
    const s = String(iso).trim();
    if (!s) return '';

    // Date-only ISO (YYYY-MM-DD) or midnight UTC ISO (YYYY-MM-DDT00:00:00Z):
    // format purely as a calendar date so negative-UTC timezones never shift it a day earlier.
    const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:$|T00:00:00(?:\.0+)?(?:Z|[+-]00:?00)?$)/);
    if (ymd) {
      const y = parseInt(ymd[1], 10);
      const m = parseInt(ymd[2], 10) - 1;
      const day = parseInt(ymd[3], 10);
      const utcDate = new Date(Date.UTC(y, m, day));
      if (!isNaN(utcDate.getTime())) {
        return utcDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
      }
    }

    // UK DD/MM/YYYY date-only string
    const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmy) {
      const y = parseInt(dmy[3], 10);
      const m = parseInt(dmy[2], 10) - 1;
      const day = parseInt(dmy[1], 10);
      const utcDate = new Date(Date.UTC(y, m, day));
      if (!isNaN(utcDate.getTime())) {
        return utcDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
      }
    }

    // Full timestamp with time-of-day: always display in London venue timezone
    const d = new Date(s);
    if (isNaN(d.getTime())) return esc(iso);
    try {
      return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/London' });
    } catch (e) {
      return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    }
  }
  function timeAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60); if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60); if (h < 24) return h + 'h ago';
    return Math.floor(h / 24) + 'd ago';
  }

  /* --- Prompt for downstream change impact confirmation --- */
  function promptChangeImpact(opts) {
    return new Promise((resolve) => {
      opts = opts || {};
      const items = Array.isArray(opts.affectedItems) ? opts.affectedItems : [];
      if (items.length === 0) {
        resolve({ confirmed: true, selectedItems: [], selectedIds: [] });
        return;
      }

      const itemsHtml = items.map((it, idx) => {
        const isChecked = it.checkedByDefault !== false;
        let typeBadge = '';
        if (it.type === 'shift') {
          typeBadge = '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-500/15 text-sky-400 border border-sky-500/30 flex items-center gap-1 shrink-0">' + icon('clock', 'w-3 h-3') + 'Rota Shift</span>';
        } else if (it.type === 'task') {
          typeBadge = '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30 flex items-center gap-1 shrink-0">' + icon('list', 'w-3 h-3') + 'Operational Job</span>';
        } else if (it.type === 'screening') {
          typeBadge = '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1 shrink-0">' + icon('film', 'w-3 h-3') + 'Cinema QC</span>';
        } else {
          typeBadge = '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-panel2 border border-line text-muted flex items-center gap-1 shrink-0">' + esc(it.type || 'Record') + '</span>';
        }

        return (
          '<label class="flex items-start gap-2.5 p-3 rounded-lg border border-line bg-panel2/40 hover:bg-panel2 cursor-pointer transition text-xs">' +
            '<input type="checkbox" data-impact-idx="' + idx + '" class="w-4 h-4 mt-0.5 rounded accent-[var(--accent)] shrink-0 cursor-pointer" ' + (isChecked ? 'checked' : '') + ' />' +
            '<div class="min-w-0 flex-1">' +
              '<div class="flex items-center justify-between gap-2 flex-wrap">' +
                '<div class="flex items-center gap-1.5 min-w-0">' +
                  typeBadge +
                  '<span class="font-semibold text-ink truncate">' + esc(it.label || '') + '</span>' +
                '</div>' +
              '</div>' +
              (it.detail ? '<div class="text-[11px] text-muted mt-1 leading-relaxed">' + esc(it.detail) + '</div>' : '') +
            '</div>' +
          '</label>'
        );
      }).join('');

      const m = modal({
        title: opts.title || 'Review Downstream Operational Updates',
        size: 'md:max-w-xl',
        body:
          '<div class="grid gap-3.5 text-xs">' +
            '<div class="p-3 rounded-lg bg-accent/10 border border-accent/30 text-ink leading-relaxed">' +
              '<div class="font-bold text-accent mb-0.5 flex items-center gap-1.5">' +
                icon('alert', 'w-4 h-4 text-accent') +
                '<span>Upstream Change Detected</span>' +
              '</div>' +
              '<p class="text-ink/90 font-medium">' + esc(opts.upstreamChange || '') + '</p>' +
            '</div>' +
            '<div>' +
              '<div class="flex items-center justify-between mb-1.5">' +
                '<span class="font-bold uppercase tracking-wider text-[10px] text-muted">Affected Linked Records (' + items.length + ')</span>' +
                '<span class="text-[10px] text-muted">Select records to update automatically</span>' +
              '</div>' +
              '<div class="grid gap-2 max-h-60 overflow-y-auto pr-1">' + itemsHtml + '</div>' +
            '</div>' +
          '</div>',
        footer:
          '<div class="flex items-center justify-between w-full gap-2">' +
            '<button type="button" id="btn-impact-cancel" class="btn btn-ghost text-xs">Keep Existing Schedules</button>' +
            '<button type="button" id="btn-impact-confirm" class="btn btn-primary text-xs flex items-center gap-1.5 font-semibold">' +
              icon('check', 'w-3.5 h-3.5') +
              '<span>Update Selected Records</span>' +
            '</button>' +
          '</div>'
      });

      m.root.querySelector('#btn-impact-cancel')?.addEventListener('click', () => {
        m.close();
        resolve({ confirmed: false, selectedItems: [], selectedIds: [] });
      });

      m.root.querySelector('#btn-impact-confirm')?.addEventListener('click', () => {
        const selected = [];
        const selectedIds = [];
        m.root.querySelectorAll('[data-impact-idx]').forEach(chk => {
          if (chk.checked) {
            const idx = parseInt(chk.getAttribute('data-impact-idx'), 10);
            if (items[idx]) {
              selected.push(items[idx]);
              if (items[idx].id) selectedIds.push(items[idx].id);
            }
          }
        });
        m.close();
        resolve({ confirmed: true, selectedItems: selected, selectedIds: selectedIds });
      });
    });
  }

  RMTP.promptChangeImpact = promptChangeImpact;

  return { esc, icon, toast, modal, confirm, pill, empty, pageHeader, formatDate, timeAgo, promptChangeImpact };
})();
