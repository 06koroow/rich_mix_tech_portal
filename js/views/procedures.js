/* ============================================================
   views/procedures.js — process documentation / SOPs
   ------------------------------------------------------------
   Routes:
     #/procedures                -> first category
     #/procedures/:cat           -> category's procedures
     #/procedures/:cat/:item     -> a single procedure (holding page)
   Procedures ship blank on purpose: the structure is here, you
   drop the real step-by-step into each one.
   ============================================================ */
RMTP.views.procedures = function (el, params) {
  const ui = RMTP.ui, store = RMTP.store;
  const safeParams = Array.isArray(params) ? params : [];

  // Normalize procedures (handles flat Supabase rows, grouped categories, or legacy corrupted stubs)
  function loadNormalizedCats() {
    const raw = store.all('procedures') || [];
    let normalized = (typeof RMTP.normalizeProcedures === 'function')
      ? RMTP.normalizeProcedures(raw)
      : raw.filter((c) => c && (c.name || c.category || Array.isArray(c.items))).map((c) => ({
          id: c.id || (RMTP.slug ? RMTP.slug(c.name || c.category || 'general') : 'general'),
          name: c.name || c.category || 'General',
          icon: c.icon || 'book',
          items: Array.isArray(c.items) ? c.items : (c.title ? [{ id: c.id, title: c.title, body: c.body || '', updated: c.updated || '' }] : []),
        }));

    // If raw store had ungrouped flat rows or corrupted stubs, heal the local cache immediately
    const needsHeal = raw.length > 0 && raw.some((r) => !r || !Array.isArray(r.items) || !r.name);
    if (needsHeal && normalized.length > 0) {
      store.write('procedures', normalized);
    }

    // If still empty (e.g., fresh browser before Supabase pull finishes, or empty DB table),
    // hydrate from built-in seed SOPs so permitted users never see a blank page.
    const totalItems = normalized.reduce((n, c) => n + (c.items ? c.items.length : 0), 0);
    if ((!normalized.length || totalItems === 0) && RMTP.seed && Array.isArray(RMTP.seed.procedures) && RMTP.seed.procedures.length) {
      normalized = RMTP.seed.procedures.map((c) => ({
        id: c.id,
        name: c.name,
        icon: c.icon || 'book',
        items: (c.items || []).map((it) => Object.assign({}, it)),
      }));
    }
    return normalized;
  }

  const cats = loadNormalizedCats();

  // Trigger a throttled background pull from Supabase and live-refresh this view when data arrives
  if (typeof RMTP._proceduresCleanup === 'function') {
    try { RMTP._proceduresCleanup(); } catch (e) {}
  }
  const myRenderToken = RMTP._renderToken;
  const isProcsStillActive = () => {
    if (RMTP._currentView && RMTP._currentView !== 'procedures') return false;
    if (myRenderToken != null && RMTP._renderToken !== myRenderToken) return false;
    return el.isConnected;
  };
  let isSelfRendering = false;
  const unsubProcs = store.onChange((collName) => {
    if (collName !== 'procedures' || !isProcsStillActive() || isSelfRendering) return;
    isSelfRendering = true;
    try {
      RMTP.views.procedures(el, safeParams);
    } finally {
      isSelfRendering = false;
    }
  });
  const teardownProcs = () => {
    if (typeof unsubProcs === 'function') unsubProcs();
    if (RMTP._proceduresCleanup === teardownProcs) RMTP._proceduresCleanup = null;
  };
  RMTP._proceduresCleanup = teardownProcs;
  if (RMTP.router && typeof RMTP.router.onUnmount === 'function') {
    RMTP.router.onUnmount(teardownProcs);
  }

  if (RMTP.syncSb && typeof RMTP.syncSb.pullCollection === 'function' && (!RMTP.supabase || !RMTP.supabase.isConfigured || RMTP.supabase.isConfigured())) {
    const now = Date.now();
    if (!RMTP._lastProcsPullAt || (now - RMTP._lastProcsPullAt) > 10000) {
      RMTP._lastProcsPullAt = now;
      RMTP.syncSb.pullCollection('procedures').catch(() => {});
    }
  }

  if (!cats.length) { el.innerHTML = ui.empty('book', 'No procedure areas yet'); return; }

  const activeCatId = safeParams[0] || cats[0].id;
  const cat = cats.find((c) => c.id === activeCatId) || cats[0];
  const itemId = safeParams[1];
  const item = itemId && cat.items ? cat.items.find((i) => i.id === itemId) : null;

  const me = RMTP.auth.current();
  const isAdmin = RMTP.auth.isTechManagerOrAdmin ? RMTP.auth.isTechManagerOrAdmin(me) : (RMTP.auth.isAdmin(me) || RMTP.auth.isTechManager(me));
  const emptyCats = cats.filter((c) => !c.items || c.items.length === 0);

  /* --- Left: category sub-nav (vertical on desktop, chips on mobile) --- */
  const catNav = cats.map((c, cIdx) => {
    const isCatEmpty = !c.items || c.items.length === 0;
    return (
      '<div class="group/nav relative flex items-center justify-between rounded-lg ' + (c.id === cat.id ? 'bg-panel2 font-semibold text-accent' : 'text-muted hover:text-ink') + '">' +
        '<a href="#/procedures/' + c.id + '" ' +
          'class="nav-item flex-1 shrink-0 flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm ' +
          (c.id === cat.id ? 'text-accent font-semibold' : 'text-muted hover:text-ink') + '" ' +
          (c.id === cat.id ? 'aria-current="page"' : '') + '>' +
          '<span class="text-accent">' + ui.icon(c.icon, 'w-4 h-4') + '</span>' +
          '<span class="whitespace-nowrap truncate">' + ui.esc(c.name) + '</span>' +
          (isCatEmpty
            ? '<span class="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 ml-auto mr-1 hidden md:inline" title="Empty category (0 documents)">0</span>'
            : '<span class="tabular text-xs text-muted ml-auto mr-1 hidden md:inline">' + c.items.length + '</span>') +
        '</a>' +
        (isAdmin ? (
          '<div class="hidden md:flex items-center pr-1.5 opacity-80 md:opacity-0 group-hover/nav:opacity-100 transition-opacity no-print gap-0.5">' +
            '<button type="button" data-cat-up="' + cIdx + '" class="btn btn-ghost !p-1 text-muted hover:text-accent" title="Move Category Up" ' + (cIdx === 0 ? 'disabled' : '') + '>' + ui.icon('arrowU', 'w-3.5 h-3.5') + '</button>' +
            '<button type="button" data-cat-down="' + cIdx + '" class="btn btn-ghost !p-1 text-muted hover:text-accent" title="Move Category Down" ' + (cIdx === cats.length - 1 ? 'disabled' : '') + '>' + ui.icon('arrowD', 'w-3.5 h-3.5') + '</button>' +
            (cats.length > 1 ? (
              '<button type="button" data-cat-del="' + c.id + '" class="btn btn-ghost !p-1 text-muted hover:text-danger ml-0.5" title="Delete Category \u201c' + ui.esc(c.name) + '\u201d">' + ui.icon('trash', 'w-3.5 h-3.5') + '</button>'
            ) : '') +
          '</div>'
        ) : '') +
      '</div>'
    );
  }).join('');

  /* --- Right: either an item detail or the category's item list --- */
  let content;
  if (item) {
    content = renderItem(cat, item);
  } else {
    const list = (cat.items && cat.items.length > 0)
      ? cat.items.map((i, idx) => {
          const done = i.body && i.body.trim();
          return (
            '<div class="panel p-3.5 sm:p-4 flex items-center gap-3 hover:border-accent transition-colors group">' +
              '<a href="#/procedures/' + cat.id + '/' + i.id + '" class="flex items-center gap-3 min-w-0 flex-1">' +
                '<span class="w-9 h-9 rounded-lg bg-panel2 border border-line flex items-center justify-center shrink-0 ' +
                  (done ? 'text-accent' : 'text-muted') + '">' + ui.icon('book', 'w-4 h-4') + '</span>' +
                '<span class="min-w-0">' +
                  '<span class="block font-medium truncate group-hover:text-accent transition-colors">' + ui.esc(i.title) + '</span>' +
                  '<span class="block text-xs text-muted mt-0.5">' +
                    (done ? ('Updated ' + (i.updated ? ui.formatDate(i.updated) : 'recently')) : 'Holding page \u2014 no content yet') +
                  '</span>' +
                '</span>' +
              '</a>' +
              (isAdmin ? (
                '<div class="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100">' +
                  '<button type="button" data-proc-up="' + idx + '" class="btn btn-ghost !p-1.5" title="Move Up" ' + (idx === 0 ? 'disabled' : '') + '>' + ui.icon('arrowU', 'w-3.5 h-3.5') + '</button>' +
                  '<button type="button" data-proc-down="' + idx + '" class="btn btn-ghost !p-1.5" title="Move Down" ' + (idx === ((cat.items ? cat.items.length : 0) - 1) ? 'disabled' : '') + '>' + ui.icon('arrowD', 'w-3.5 h-3.5') + '</button>' +
                '</div>'
              ) : '') +
              '<a href="#/procedures/' + cat.id + '/' + i.id + '" class="text-muted group-hover:text-ink pl-1 shrink-0">' + ui.icon('chevR', 'w-4 h-4') + '</a>' +
            '</div>'
          );
        }).join('')
      : (
        '<div class="panel p-8 text-center flex flex-col items-center justify-center gap-3">' +
          '<div class="w-12 h-12 rounded-xl bg-panel2 border border-line flex items-center justify-center text-muted">' +
            ui.icon('book', 'w-6 h-6') +
          '</div>' +
          '<div>' +
            '<h3 class="text-sm font-semibold text-ink">No procedures in ' + ui.esc(cat.name) + ' yet</h3>' +
            '<p class="text-xs text-muted mt-1 max-w-sm">' +
              (isAdmin ? 'This category is currently empty. You can add the first procedure, or delete this empty category tab.' : 'No procedures have been added to this section yet.') +
            '</p>' +
          '</div>' +
          (isAdmin ? (
            '<div class="flex items-center gap-2 mt-2 flex-wrap justify-center">' +
              '<button type="button" id="empty-state-add-btn" class="btn btn-primary text-xs flex items-center gap-1.5 shadow-2xs">' +
                ui.icon('plus', 'w-3.5 h-3.5') + '<span>Add First Procedure</span>' +
              '</button>' +
              (cats.length > 1 ? (
                '<button type="button" id="empty-state-del-btn" class="btn btn-danger text-xs flex items-center gap-1.5 shadow-2xs">' +
                  ui.icon('trash', 'w-3.5 h-3.5') + '<span>Delete This Empty Category</span>' +
                '</button>'
              ) : '') +
            '</div>'
          ) : '') +
        '</div>'
      );
    content = '<div class="grid gap-3">' + list + '</div>';
  }

  const headerAction = item
    ? ''
    : (isAdmin ? (
        '<div class="flex items-center gap-2 flex-wrap">' +
          '<button id="reorder-menu-btn" class="btn btn-ghost text-xs no-print flex items-center gap-1.5" title="Reorder menu categories">' + ui.icon('sliders', 'w-3.5 h-3.5') + '<span>Reorder Menu</span></button>' +
          '<button id="edit-tab-btn" class="btn btn-ghost text-xs no-print flex items-center gap-1.5">' + ui.icon('pen', 'w-3.5 h-3.5') + '<span>Edit Tab</span></button>' +
          (cats.length > 1 ? (
            '<button id="delete-tab-btn" class="btn btn-ghost text-xs text-danger hover:bg-danger/10 no-print flex items-center gap-1.5 border border-danger/30 shadow-2xs" title="Delete category tab ' + ui.esc(cat.name) + '">' +
              ui.icon('trash', 'w-3.5 h-3.5') + '<span>Delete Category</span>' +
            '</button>'
          ) : '') +
          '<button id="add-proc" class="btn btn-primary text-xs no-print flex items-center gap-1.5">' + ui.icon('plus', 'w-3.5 h-3.5') + '<span>Add procedure</span></button>' +
        '</div>'
      ) : '');

  const navHeader = isAdmin
    ? '<div class="hidden md:flex items-center justify-between px-2 pt-1 pb-2 border-b border-line/60 mb-1 text-[11px] font-semibold text-muted uppercase tracking-wider">' +
        '<span>Categories</span>' +
        '<div class="flex items-center gap-1">' +
          (emptyCats.length > 0 ? (
            '<button id="nav-purge-empty-btn" class="btn btn-ghost !py-0.5 !px-1.5 text-[10px] text-amber-400 hover:text-amber-300 font-bold" title="Delete all ' + emptyCats.length + ' empty categories">Purge Empty (' + emptyCats.length + ')</button>'
          ) : '') +
          '<button id="nav-reorder-btn" class="btn btn-ghost !py-0.5 !px-1.5 text-[10px] text-accent font-bold" title="Reorder all menu tabs">Reorder ⇅</button>' +
        '</div>' +
      '</div>'
    : '';

  el.innerHTML =
    '<div class="view-enter">' +
      ui.pageHeader('Operating procedures', item ? cat.name : 'Procedures', headerAction) +
      '<div class="grid md:grid-cols-[248px_1fr] gap-5 items-start">' +
        '<nav class="panel p-2 flex md:flex-col gap-1 overflow-x-auto scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-2">' + navHeader + catNav + '</nav>' +
        '<div class="min-w-0">' + content + '</div>' +
      '</div>' +
    '</div>';

  /* --- wiring --- */
  if (isAdmin) {
    const addBtn = el.querySelector('#add-proc');
    if (addBtn) addBtn.addEventListener('click', () => addProcedure(cat));

    const editTabBtn = el.querySelector('#edit-tab-btn');
    if (editTabBtn) editTabBtn.addEventListener('click', () => editTabModal(cat));

    const delTabBtn = el.querySelector('#delete-tab-btn');
    if (delTabBtn) delTabBtn.addEventListener('click', () => confirmDeleteCategory(cat));

    const emptyDelBtn = el.querySelector('#empty-state-del-btn');
    if (emptyDelBtn) emptyDelBtn.addEventListener('click', () => confirmDeleteCategory(cat));

    const emptyAddBtn = el.querySelector('#empty-state-add-btn');
    if (emptyAddBtn) emptyAddBtn.addEventListener('click', () => addProcedure(cat));

    const navPurgeBtn = el.querySelector('#nav-purge-empty-btn');
    if (navPurgeBtn) navPurgeBtn.addEventListener('click', () => purgeEmptyCategories());

    const reorderMenuBtn = el.querySelector('#reorder-menu-btn');
    if (reorderMenuBtn) reorderMenuBtn.addEventListener('click', () => reorderCatsModal());

    const navReorderBtn = el.querySelector('#nav-reorder-btn');
    if (navReorderBtn) navReorderBtn.addEventListener('click', () => reorderCatsModal());

    // Category delete buttons from sub-nav
    el.querySelectorAll('[data-cat-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const cId = btn.getAttribute('data-cat-del');
        const targetCat = cats.find((c) => c.id === cId);
        if (targetCat) confirmDeleteCategory(targetCat);
      });
    });

    // Category Up / Down buttons in navigation
    el.querySelectorAll('[data-cat-up]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = +btn.getAttribute('data-cat-up');
        if (idx > 0) {
          const temp = cats[idx];
          cats[idx] = cats[idx - 1];
          cats[idx - 1] = temp;
          store.write('procedures', cats);
          ui.toast('Menu item moved up', 'ok');
          RMTP.views.procedures(el, [cat.id]);
        }
      });
    });

    el.querySelectorAll('[data-cat-down]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = +btn.getAttribute('data-cat-down');
        if (idx < cats.length - 1) {
          const temp = cats[idx];
          cats[idx] = cats[idx + 1];
          cats[idx + 1] = temp;
          store.write('procedures', cats);
          ui.toast('Menu item moved down', 'ok');
          RMTP.views.procedures(el, [cat.id]);
        }
      });
    });
  }

  if (!item && isAdmin) {
    el.querySelectorAll('[data-proc-up]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = +btn.getAttribute('data-proc-up');
        if (idx > 0) {
          const temp = cat.items[idx];
          cat.items[idx] = cat.items[idx - 1];
          cat.items[idx - 1] = temp;
          store.upsert('procedures', cat);
          ui.toast('Reordered', 'ok');
          RMTP.views.procedures(el, params);
        }
      });
    });
    el.querySelectorAll('[data-proc-down]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = +btn.getAttribute('data-proc-down');
        if (idx < (cat.items ? cat.items.length : 0) - 1 && cat.items) {
          const temp = cat.items[idx];
          cat.items[idx] = cat.items[idx + 1];
          cat.items[idx + 1] = temp;
          store.upsert('procedures', cat);
          ui.toast('Reordered', 'ok');
          RMTP.views.procedures(el, params);
        }
      });
    });
  }

  if (item) {
    const editBtn = el.querySelector('#edit-body');
    if (editBtn) editBtn.addEventListener('click', () => editBody(cat, item));
    const printBtn = el.querySelector('#print-proc');
    if (printBtn) printBtn.addEventListener('click', () => window.print());
  }

  /* ---------- renderers ---------- */
  function renderItem(cat, item) {
    const hasBody = item.body && item.body.trim();
    return (
      '<div class="panel overflow-hidden">' +
        '<div class="px-5 py-4 border-b border-line flex items-center gap-3">' +
          '<a href="#/procedures/' + cat.id + '" class="text-muted hover:text-ink no-print" aria-label="Back">' + ui.icon('chevL') + '</a>' +
          '<div class="min-w-0">' +
            '<p class="eyebrow">' + ui.esc(cat.name) + (item.updated ? ' \u00b7 updated ' + ui.formatDate(item.updated) : '') + '</p>' +
            '<h2 class="font-display text-xl font-semibold truncate">' + ui.esc(item.title) + '</h2>' +
          '</div>' +
          '<div class="ml-auto flex items-center gap-2 no-print">' +
            '<button id="print-proc" class="btn btn-ghost" title="Print">' + ui.icon('print', 'w-4 h-4') + '</button>' +
            (isAdmin ? '<button id="edit-body" class="btn btn-primary">' + ui.icon('pen', 'w-4 h-4') + 'Edit</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="px-5 py-5">' +
          (hasBody
            ? renderBody(item.body)
            : ui.empty('pen', 'This is a holding page',
                isAdmin ? 'No content yet. Hit Edit to write the step-by-step for \u201c' + item.title + '\u201d.' : 'No content has been published for this procedure yet.')) +
        '</div>' +
      '</div>'
    );
  }

  /* Render a procedure body into structured HTML. Understands a light
     markup — and also infers structure from the plain-text conventions the
     imported docs already use, so nothing had to be re-authored:
       ## / ###            headings (chapters / sub-sections)
       "1 — Title"          numbered chapter heading
       "2.1 Title"          numbered sub-section heading
       ALL-CAPS LINE        heading
       "1. text"            numbered step (rendered with a number badge)
       "- text"             bullet
       NOTE:/PLACEHOLDER:/PRINCIPLE:/IMPORTANT:/REMEMBER:/WARNING:/TIP:  callout
       ![caption](url)      image
       **bold**  `code`     inline
  */
  function renderBody(src) {
    const esc = ui.esc;
    const inline = (t) => esc(t)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+?)`/g, '<code class="px-1 rounded bg-panel2 tabular text-[0.85em]">$1</code>')
      .replace(/(^|[^!])\[([^\]]+)\]\(([^)\s]+)\)/g, '$1<a href="$3" target="_blank" rel="noopener" class="text-accent underline hover:no-underline">$2</a>');
    const CALLOUT = /^(PLACEHOLDER|NOTE|PRINCIPLE|WORKED EXAMPLE|REMEMBER|IMPORTANT|TIP|WARNING)\b[:\u2014\-]?\s*(.*)$/;
    const out = [];
    let steps = null, bullets = null, para = null;

    function pushHeading(text, level) {
      if (level <= 2) out.push('<h3 class="font-display text-base font-semibold mt-6 mb-2 pb-1.5 border-b border-line" style="color:var(--accent)">' + inline(text) + '</h3>');
      else out.push('<h4 class="font-semibold text-sm mt-4 mb-1.5 text-ink">' + inline(text) + '</h4>');
    }
    function flushPara() { if (para != null) { out.push('<p class="mb-3 text-ink/90">' + inline(para) + '</p>'); para = null; } }
    function flushSteps() {
      if (steps) {
        out.push('<ol class="my-3 space-y-2">' + steps.map((s, i) =>
          '<li class="flex gap-3"><span class="shrink-0 w-6 h-6 rounded-full text-xs font-semibold flex items-center justify-center" style="background:var(--accent);color:#fff">' + (i + 1) + '</span>' +
          '<span class="pt-0.5 text-ink/90">' + inline(s) + '</span></li>').join('') + '</ol>');
        steps = null;
      }
    }
    function flushBullets() {
      if (bullets) {
        out.push('<ul class="my-3 space-y-1.5 list-disc pl-5 marker:text-accent">' +
          bullets.map((b) => '<li class="text-ink/90 pl-1">' + inline(b) + '</li>').join('') + '</ul>');
        bullets = null;
      }
    }
    function flushAll() { flushPara(); flushSteps(); flushBullets(); }
    function isAllCaps(t) {
      const letters = t.replace(/[^A-Za-z]/g, '');
      if (letters.length < 2) return false;
      return (t.replace(/[^A-Z]/g, '').length / letters.length) >= 0.85 && t.length <= 66 && !/[.:]$/.test(t);
    }

    String(src || '').replace(/\r/g, '').split('\n').forEach((raw) => {
      const t = raw.trim();
      let m;
      if (!t) { flushAll(); return; }
      if ((m = t.match(/^!\[(.*?)\]\((.+?)\)\s*$/))) {
        flushAll();
        out.push('<figure class="my-4 max-w-md mx-auto"><img src="' + esc(m[2]) + '" alt="' + esc(m[1]) + '" class="rounded-xl border border-line w-full mx-auto block" loading="lazy" />' +
          (m[1] ? '<figcaption class="text-xs text-muted text-center mt-2">' + esc(m[1]) + '</figcaption>' : '') + '</figure>');
        return;
      }
      if ((m = t.match(/^(#{1,3})\s+(.+)$/))) { flushAll(); pushHeading(m[2], m[1].length); return; }
      if (/^\d+\s+[\u2014\u2013-]\s+.+$/.test(t)) { flushAll(); pushHeading(t, 2); return; }   // "1 — Title"
      if (/^\d+\.\d+\s+.+$/.test(t)) { flushAll(); pushHeading(t, 3); return; }                 // "2.1 Title"
      if ((m = t.match(/^\d+\.\s+(.+)$/))) { flushPara(); flushBullets(); (steps = steps || []).push(m[1]); return; }
      if ((m = t.match(/^[-\u2022*]\s+(.+)$/))) { flushPara(); flushSteps(); (bullets = bullets || []).push(m[1]); return; }
      if ((m = t.match(CALLOUT))) {
        flushAll();
        out.push('<div class="my-3 panel p-3 text-sm" style="border-color:color-mix(in srgb,var(--accent) 35%,var(--line))">' +
          '<span class="eyebrow text-accent">' + esc(m[1]) + '</span> <span class="text-ink/90">' + inline(m[2]) + '</span></div>');
        return;
      }
      if (isAllCaps(t)) { flushAll(); pushHeading(t, 2); return; }
      flushSteps(); flushBullets();
      para = para != null ? para + ' ' + t : t;
    });
    flushAll();
    return '<div class="proc-body leading-relaxed">' + out.join('') + '</div>';
  }

  function iconFor(name) {
    const n = String(name).toLowerCase();
    if (/cinema|film|screen|project/.test(n)) return 'screen';
    if (/sound|audio|\bpa\b|mic/.test(n)) return 'wave';
    if (/light|\blx\b/.test(n)) return 'bulb';
    if (/stage|rig|flying/.test(n)) return 'box';
    if (/safe|health|fire|emergency|risk/.test(n)) return 'shield';
    if (/open|clos|power|start/.test(n)) return 'power';
    return 'book';
  }
  // Find a category by name (case-insensitive), or create + persist a new one.
  function resolveCategory(name) {
    const clean = String(name || 'General').trim() || 'General';
    const currentCats = loadNormalizedCats();
    const found = currentCats.find((c) => String(c.name || '').trim().toLowerCase() === clean.toLowerCase());
    if (found) return found;
    let base = RMTP.slug(clean) || 'cat', id = base, n = 2;
    const ids = currentCats.map((c) => c.id);
    while (ids.indexOf(id) > -1) { id = base + '-' + n; n += 1; }
    const cat = { id: id, name: clean, icon: iconFor(clean), items: [] };
    store.upsert('procedures', cat);
    return cat;
  }

  function editBody(cat, item) {
    if (!isAdmin) {
      ui.toast('Only Admins can edit procedures.', 'danger');
      return;
    }
    const catNames = loadNormalizedCats().map((c) => c.name);
    const m = ui.modal({
      title: 'Edit \u2014 ' + item.title,
      size: 'md:max-w-2xl',
      body:
        '<div class="grid gap-4">' +
          '<div><label class="block text-sm font-medium mb-1.5">Title</label>' +
            '<input id="p-title" class="field" value="' + ui.esc(item.title) + '" /></div>' +
          '<div><label class="block text-sm font-medium mb-1.5">Category (tab)</label>' +
            '<input id="p-cat" class="field" list="p-cat-list" value="' + ui.esc(cat.name) + '" placeholder="Pick one, or type a new tab name" autocomplete="off" />' +
            '<datalist id="p-cat-list">' + catNames.map((nm) => '<option value="' + ui.esc(nm) + '"></option>').join('') + '</datalist>' +
            '<p class="text-[11px] text-muted mt-1">Type a name that doesn\u2019t exist yet to create a new tab.</p></div>' +
          '<div>' +
            '<div class="flex items-center justify-between gap-2 mb-1.5">' +
              '<label class="block text-sm font-medium">Content</label>' +
              '<div class="flex gap-1">' +
                '<button type="button" id="proc-link" class="btn btn-ghost !py-1.5 text-xs" title="Insert a hyperlink">' + ui.icon('link', 'w-4 h-4') + 'Link</button>' +
                '<label class="btn btn-ghost !py-1.5 text-xs cursor-pointer inline-flex" title="Attach a file (PDF, doc) and link to it">' +
                  '<input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,image/*" id="proc-file" class="sr-only" />' +
                  ui.icon('upload', 'w-4 h-4') + 'File</label>' +
                '<label class="btn btn-ghost !py-1.5 text-xs cursor-pointer inline-flex" title="Upload an image and insert it at the cursor">' +
                  '<input type="file" accept="image/*" id="proc-img" class="sr-only" />' +
                  ui.icon('image', 'w-4 h-4') + 'Image</label>' +
              '</div>' +
            '</div>' +
            '<textarea id="body-input" class="field font-mono text-[13px] leading-relaxed" rows="14">' + ui.esc(item.body || '') + '</textarea>' +
            '<p class="text-[11px] text-muted mt-2 leading-relaxed">Formats automatically \u2014 ' +
              '<span class="tabular text-ink">##</span> section, ' +
              '<span class="tabular text-ink">###</span> sub-section, ' +
              '<span class="tabular text-ink">1.</span> steps, ' +
              '<span class="tabular text-ink">-</span> bullets, ' +
              '<span class="tabular text-ink">NOTE:</span> callout, ' +
              '<span class="tabular text-ink">[text](url)</span> link, ' +
              '<span class="tabular text-ink">![caption](url)</span> image.</p>' +
          '</div>' +
        '</div>',
      footer:
        '<button class="btn btn-danger mr-auto" data-del>' + ui.icon('trash', 'w-4 h-4') + 'Delete page</button>' +
        '<button class="btn btn-ghost" data-cancel>Cancel</button>' +
        '<button class="btn btn-primary" data-save data-primary>Save changes</button>',
    });
    const ta = m.root.querySelector('#body-input');
    function insertAtCursor(text) {
      const s = ta.selectionStart != null ? ta.selectionStart : ta.value.length;
      const e = ta.selectionEnd != null ? ta.selectionEnd : s;
      ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
      ta.focus(); ta.selectionStart = ta.selectionEnd = s + text.length;
    }
    // Upload a file (image or document) → Storage → insert markdown.
    function uploadAndInsert(file, asImage) {
      if (!file) return;
      if (file.size > RMTP.files.MAX) { ui.toast('File too large (max ' + RMTP.files.humanSize(RMTP.files.MAX) + ')', 'danger'); return; }
      const label = file.name.replace(/\.[^.]+$/, '');
      ui.toast('Uploading\u2026', 'info');
      RMTP.files.readAsDataUrl(file)
        .then((p) => { let meta; try { meta = RMTP.files.persist(p); } catch (e) { ui.toast('Couldn\u2019t store file', 'danger'); return null; } return meta ? RMTP.files.toRemote(meta) : null; })
        .then((remote) => {
          if (!remote) return;
          if (!remote.url) { ui.toast('File upload needs Supabase Storage \u2014 create a public \u201ctechfiles\u201d bucket', 'danger'); return; }
          insertAtCursor(asImage ? ('\n\n![' + label + '](' + remote.url + ')\n') : ('[' + file.name + '](' + remote.url + ')'));
          ui.toast(asImage ? 'Image inserted' : 'File linked', 'ok');
        })
        .catch((e) => { console.error('[procedures] upload failed', e); ui.toast('Upload failed', 'danger'); });
    }
    m.root.querySelector('#proc-img').addEventListener('change', (ev) => { uploadAndInsert(ev.target.files && ev.target.files[0], true); ev.target.value = ''; });
    m.root.querySelector('#proc-file').addEventListener('change', (ev) => { uploadAndInsert(ev.target.files && ev.target.files[0], false); ev.target.value = ''; });
    m.root.querySelector('#proc-link').addEventListener('click', () => insertAtCursor('[link text](https://)'));
    m.root.querySelector('[data-cancel]').addEventListener('click', m.close);

    m.root.querySelector('[data-save]').addEventListener('click', () => {
      const title = m.root.querySelector('#p-title').value.trim() || item.title;
      const catName = m.root.querySelector('#p-cat').value.trim() || cat.name;
      // Build new objects instead of editing the cached ones in place, so the
      // cache only changes through store.upsert (and stays in step with the DB).
      const updatedItem = Object.assign({}, item, { title: title, body: ta.value, updated: new Date().toISOString() });
      const target = resolveCategory(catName);
      if (target.id !== cat.id) {
        const remaining = (cat.items || []).filter((x) => x.id !== item.id);   // move across tabs
        const targetItems = (target.items || []).filter((x) => x.id !== item.id).concat(updatedItem);
        store.upsert('procedures', Object.assign({}, target, { items: targetItems }));
        if (remaining.length) store.upsert('procedures', Object.assign({}, cat, { items: remaining }));
        else store.remove('procedures', cat.id);
      } else {
        const items = (cat.items || []).map((x) => (x.id === item.id ? updatedItem : x));
        store.upsert('procedures', Object.assign({}, cat, { items: items }));
      }
      m.close(); ui.toast('Saved', 'ok');
      location.hash = '#/procedures/' + target.id + '/' + item.id;
      RMTP.router.render();
    });

    const delBtn = m.root.querySelector('[data-del]');
    if (delBtn) delBtn.addEventListener('click', async () => {
      const ok = await ui.confirm('Delete \u201c' + item.title + '\u201d? This removes the page for everyone.',
        { title: 'Delete procedure', confirmLabel: 'Delete', danger: true });
      if (!ok) return;
      const remaining = (cat.items || []).filter((x) => x.id !== item.id);
      if (RMTP.supabase && RMTP.supabase.isConfigured() && RMTP.syncSb.deleteProcedureRow) RMTP.syncSb.deleteProcedureRow(item.id);
      if (remaining.length) store.upsert('procedures', Object.assign({}, cat, { items: remaining })); else store.remove('procedures', cat.id);
      m.close(); ui.toast('Page deleted', 'ok');
      location.hash = '#/procedures';
      RMTP.router.render();
    });
  }

  function addProcedure(cat) {
    if (!isAdmin) {
      ui.toast('Only Admins can add procedures.', 'danger');
      return;
    }
    const m = ui.modal({
      title: 'New procedure in ' + cat.name,
      body:
        '<label class="block text-sm font-medium mb-2">Title</label>' +
        '<input id="proc-title" class="field" placeholder="e.g. Wireless mic ring-out" />',
      footer:
        '<button class="btn btn-ghost" data-cancel>Cancel</button>' +
        '<button class="btn btn-primary" data-add data-primary>Add procedure</button>',
    });
    m.root.querySelector('[data-cancel]').addEventListener('click', m.close);
    m.root.querySelector('[data-add]').addEventListener('click', () => {
      const title = m.root.querySelector('#proc-title').value.trim();
      if (!title) { ui.toast('Give it a title first', 'danger'); return; }
      const id = store.uid('proc');
      const items = (cat.items || []).concat({ id, title, updated: '', body: '' });
      store.upsert('procedures', Object.assign({}, cat, { items: items }));
      m.close(); ui.toast('Procedure added', 'ok');
      location.hash = '#/procedures/' + cat.id + '/' + id;
    });
  }

  function editTabModal(cat) {
    if (!isAdmin) {
      ui.toast('Only Admins can edit tabs.', 'danger');
      return;
    }
    let itemsCopy = (cat.items || []).slice();

    function renderTabItems() {
      const container = m.root.querySelector('#tab-proc-list');
      if (!container) return;
      if (!itemsCopy.length) {
        container.innerHTML = '<p class="text-xs text-muted py-2">No procedures in this tab.</p>';
        return;
      }
      container.innerHTML = itemsCopy.map((item, idx) => {
        return (
          '<div class="p-2.5 rounded-lg bg-panel2 border border-line flex items-center justify-between gap-2">' +
            '<span class="text-xs font-semibold text-muted font-mono w-6">#' + (idx + 1) + '</span>' +
            '<span class="text-sm font-medium text-ink truncate flex-1">' + ui.esc(item.title) + '</span>' +
            '<div class="flex items-center gap-1 shrink-0">' +
              '<button type="button" data-m-up="' + idx + '" class="btn btn-ghost !p-1 text-xs" title="Move Up" ' + (idx === 0 ? 'disabled' : '') + '>' + ui.icon('arrowU', 'w-3.5 h-3.5') + '</button>' +
              '<button type="button" data-m-down="' + idx + '" class="btn btn-ghost !p-1 text-xs" title="Move Down" ' + (idx === itemsCopy.length - 1 ? 'disabled' : '') + '>' + ui.icon('arrowD', 'w-3.5 h-3.5') + '</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      container.querySelectorAll('[data-m-up]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = +btn.getAttribute('data-m-up');
          if (idx > 0) {
            const temp = itemsCopy[idx];
            itemsCopy[idx] = itemsCopy[idx - 1];
            itemsCopy[idx - 1] = temp;
            renderTabItems();
          }
        });
      });

      container.querySelectorAll('[data-m-down]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = +btn.getAttribute('data-m-down');
          if (idx < itemsCopy.length - 1) {
            const temp = itemsCopy[idx];
            itemsCopy[idx] = itemsCopy[idx + 1];
            itemsCopy[idx + 1] = temp;
            renderTabItems();
          }
        });
      });
    }

    const m = ui.modal({
      title: 'Edit Tab & Reorder Procedures',
      size: 'md:max-w-lg',
      body:
        '<div class="grid gap-4">' +
          '<div>' +
            '<label class="block text-sm font-medium mb-1.5">Tab / Category Name</label>' +
            '<input id="tab-name" class="field" value="' + ui.esc(cat.name) + '" />' +
          '</div>' +
          '<div>' +
            '<div class="flex items-center justify-between mb-2">' +
              '<label class="block text-sm font-medium">Reorder Procedures</label>' +
              '<span class="text-xs text-muted font-mono">' + itemsCopy.length + ' documents</span>' +
            '</div>' +
            '<div id="tab-proc-list" class="grid gap-2 max-h-72 overflow-y-auto pr-1"></div>' +
          '</div>' +
        '</div>',
      footer:
        (cats.length > 1
          ? '<button type="button" id="tab-del-btn" class="btn btn-danger mr-auto flex items-center gap-1.5 shadow-2xs">' + ui.icon('trash', 'w-3.5 h-3.5') + '<span>Delete Category</span></button>'
          : '') +
        '<button class="btn btn-ghost" data-cancel>Cancel</button>' +
        '<button class="btn btn-primary" data-save data-primary>Save Order</button>',
    });

    renderTabItems();

    m.root.querySelector('[data-cancel]').addEventListener('click', m.close);
    const delBtn = m.root.querySelector('#tab-del-btn');
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        m.close();
        confirmDeleteCategory(cat);
      });
    }
    m.root.querySelector('[data-save]').addEventListener('click', () => {
      const newName = m.root.querySelector('#tab-name').value.trim() || cat.name;
      store.upsert('procedures', Object.assign({}, cat, { name: newName, items: itemsCopy }));
      m.close();
      ui.toast('Tab and procedure order saved', 'ok');
      RMTP.views.procedures(el, params);
    });
  }

  function reorderCatsModal() {
    if (!isAdmin) {
      ui.toast('Only Admins can reorder categories.', 'danger');
      return;
    }
    let catsCopy = cats.slice();

    function renderCatsList() {
      const container = m.root.querySelector('#reorder-cats-list');
      if (!container) return;
      container.innerHTML = catsCopy.map((c, idx) => {
        const isCatEmpty = !c.items || c.items.length === 0;
        return (
          '<div class="p-2.5 rounded-lg bg-panel2 border border-line flex items-center justify-between gap-2">' +
            '<div class="flex items-center gap-2.5 min-w-0 flex-1">' +
              '<span class="text-xs font-semibold text-muted font-mono w-6">#' + (idx + 1) + '</span>' +
              '<span class="text-accent shrink-0">' + ui.icon(c.icon, 'w-4 h-4') + '</span>' +
              '<span class="text-sm font-medium text-ink truncate">' + ui.esc(c.name) + '</span>' +
              (isCatEmpty
                ? '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0">Empty</span>'
                : '<span class="text-xs text-muted shrink-0">(' + c.items.length + ' docs)</span>') +
            '</div>' +
            '<div class="flex items-center gap-1 shrink-0">' +
              '<button type="button" data-rc-up="' + idx + '" class="btn btn-ghost !p-1 text-xs" title="Move Up" ' + (idx === 0 ? 'disabled' : '') + '>' + ui.icon('arrowU', 'w-3.5 h-3.5') + '</button>' +
              '<button type="button" data-rc-down="' + idx + '" class="btn btn-ghost !p-1 text-xs" title="Move Down" ' + (idx === catsCopy.length - 1 ? 'disabled' : '') + '>' + ui.icon('arrowD', 'w-3.5 h-3.5') + '</button>' +
              (catsCopy.length > 1 ? (
                '<button type="button" data-rc-del="' + c.id + '" class="btn btn-ghost !p-1 text-xs text-muted hover:text-danger ml-0.5" title="Delete category ' + ui.esc(c.name) + '">' + ui.icon('trash', 'w-3.5 h-3.5') + '</button>'
              ) : '') +
            '</div>' +
          '</div>'
        );
      }).join('');

      container.querySelectorAll('[data-rc-up]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = +btn.getAttribute('data-rc-up');
          if (idx > 0) {
            const temp = catsCopy[idx];
            catsCopy[idx] = catsCopy[idx - 1];
            catsCopy[idx - 1] = temp;
            renderCatsList();
          }
        });
      });
      container.querySelectorAll('[data-rc-down]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = +btn.getAttribute('data-rc-down');
          if (idx < catsCopy.length - 1) {
            const temp = catsCopy[idx];
            catsCopy[idx] = catsCopy[idx + 1];
            catsCopy[idx + 1] = temp;
            renderCatsList();
          }
        });
      });
      container.querySelectorAll('[data-rc-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cId = btn.getAttribute('data-rc-del');
          const target = catsCopy.find((c) => c.id === cId);
          if (!target) return;
          if (catsCopy.length <= 1) {
            ui.toast('Cannot delete the last remaining category', 'danger');
            return;
          }
          if (!target.items || target.items.length === 0) {
            store.remove('procedures', target.id);
            catsCopy = catsCopy.filter((c) => c.id !== target.id);
            renderCatsList();
            ui.toast('Deleted empty category \u201c' + target.name + '\u201d', 'ok');
            if (target.id === cat.id) {
              const remaining = store.all('procedures');
              if (remaining[0]) {
                location.hash = '#/procedures/' + remaining[0].id;
              }
            }
          } else {
            m.close();
            confirmDeleteCategory(target);
          }
        });
      });
    }

    const currentEmptyCount = catsCopy.filter((c) => !c.items || c.items.length === 0).length;

    const m = ui.modal({
      title: 'Reorder Menu Categories',
      size: 'md:max-w-md',
      body:
        '<div class="grid gap-3">' +
          '<p class="text-xs text-muted">Rearrange category tabs in the navigation menu, or delete unwanted categories.</p>' +
          (currentEmptyCount > 0 ? (
            '<div class="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2 shadow-2xs">' +
              '<span class="text-xs text-amber-300 font-medium">Found ' + currentEmptyCount + ' empty category tab(s)</span>' +
              '<button type="button" id="rc-purge-empty" class="btn btn-danger !py-1 !px-2.5 text-xs flex items-center gap-1 font-semibold shadow-2xs">' +
                ui.icon('trash', 'w-3 h-3') + '<span>Delete All Empty</span>' +
              '</button>' +
            '</div>'
          ) : '') +
          '<div id="reorder-cats-list" class="grid gap-2 max-h-80 overflow-y-auto pr-1"></div>' +
        '</div>',
      footer:
        '<button class="btn btn-ghost" data-cancel>Cancel</button>' +
        '<button class="btn btn-primary" data-save data-primary>Save Menu Order</button>',
    });

    renderCatsList();

    const purgeEmptyBtn = m.root.querySelector('#rc-purge-empty');
    if (purgeEmptyBtn) {
      purgeEmptyBtn.addEventListener('click', () => {
        m.close();
        purgeEmptyCategories();
      });
    }

    m.root.querySelector('[data-cancel]').addEventListener('click', m.close);
    m.root.querySelector('[data-save]').addEventListener('click', () => {
      store.write('procedures', catsCopy);
      m.close();
      ui.toast('Menu categories order saved', 'ok');
      RMTP.views.procedures(el, [cat.id]);
    });
  }

  /* ---------- Category Deletion & Empty Tab Purging ---------- */
  function confirmDeleteCategory(catObj) {
    if (!isAdmin) {
      ui.toast('Only Admins or Managers can delete categories.', 'danger');
      return;
    }
    const allProcs = store.all('procedures');
    if (allProcs.length <= 1) {
      ui.toast('Cannot delete the only remaining category tab.', 'danger');
      return;
    }

    const hasItems = catObj.items && catObj.items.length > 0;
    const otherCats = allProcs.filter((c) => c.id !== catObj.id);

    if (!hasItems) {
      const m = ui.modal({
        title: 'Delete Empty Category Tab',
        size: 'md:max-w-md',
        body:
          '<div class="space-y-3">' +
            '<p class="text-sm text-ink">Delete the empty category tab <strong>\u201c' + ui.esc(catObj.name) + '\u201d</strong>?</p>' +
            '<p class="text-xs text-muted">This category contains 0 procedures and will be permanently removed.</p>' +
          '</div>',
        footer:
          '<button class="btn btn-ghost" data-cancel>Cancel</button>' +
          '<button class="btn btn-danger flex items-center gap-1.5 shadow-2xs" id="del-cat-confirm-btn">' +
            ui.icon('trash', 'w-3.5 h-3.5') + '<span>Delete Category</span>' +
          '</button>',
      });

      m.root.querySelector('[data-cancel]').addEventListener('click', m.close);
      m.root.querySelector('#del-cat-confirm-btn').addEventListener('click', () => {
        store.remove('procedures', catObj.id);
        m.close();
        ui.toast('Deleted category \u201c' + catObj.name + '\u201d', 'ok');
        const remaining = store.all('procedures');
        const nextCat = remaining[0];
        location.hash = nextCat ? '#/procedures/' + nextCat.id : '#/procedures';
        RMTP.views.procedures(el, nextCat ? [nextCat.id] : []);
      });
      return;
    }

    // Category with procedures: offer transfer or delete all
    const m = ui.modal({
      title: 'Delete Category \u00b7 ' + ui.esc(catObj.name),
      size: 'md:max-w-md',
      body:
        '<div class="space-y-4 text-xs">' +
          '<div class="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-300 flex items-start gap-2.5">' +
            ui.icon('warning', 'w-5 h-5 text-amber-400 shrink-0 mt-0.5') +
            '<div>' +
              '<p class="font-bold text-sm text-ink">Category contains ' + catObj.items.length + ' procedure(s)</p>' +
              '<p class="text-xs text-muted mt-1">What would you like to do with the documents inside <strong>' + ui.esc(catObj.name) + '</strong>?</p>' +
            '</div>' +
          '</div>' +
          '<div class="space-y-2">' +
            '<label class="block font-semibold text-ink">Transfer procedures to:</label>' +
            '<select id="del-transfer-dest" class="field text-xs font-medium">' +
              otherCats.map((c) => '<option value="' + ui.esc(c.id) + '">Move to ' + ui.esc(c.name) + ' (' + (c.items ? c.items.length : 0) + ' docs)</option>').join('') +
              '<option value="__purge__">\u26a0\ufe0f Delete category AND permanently delete all ' + catObj.items.length + ' procedure(s)</option>' +
            '</select>' +
          '</div>' +
        '</div>',
      footer:
        '<button class="btn btn-ghost" data-cancel>Cancel</button>' +
        '<button class="btn btn-danger flex items-center gap-1.5 shadow-2xs" id="del-cat-confirm-btn">' +
          ui.icon('trash', 'w-3.5 h-3.5') + '<span>Confirm Delete</span>' +
        '</button>',
    });

    m.root.querySelector('[data-cancel]').addEventListener('click', m.close);
    m.root.querySelector('#del-cat-confirm-btn').addEventListener('click', () => {
      const destId = m.root.querySelector('#del-transfer-dest').value;
      if (destId !== '__purge__') {
        const destCat = store.all('procedures').find((c) => c.id === destId);
        if (destCat) {
          destCat.items = (destCat.items || []).concat(catObj.items);
          store.upsert('procedures', destCat);
        }
      }
      store.remove('procedures', catObj.id);
      m.close();
      ui.toast('Deleted category \u201c' + catObj.name + '\u201d', 'ok');
      const remaining = store.all('procedures');
      const nextCat = (destId !== '__purge__' ? remaining.find((c) => c.id === destId) : null) || remaining[0];
      location.hash = nextCat ? '#/procedures/' + nextCat.id : '#/procedures';
      RMTP.views.procedures(el, nextCat ? [nextCat.id] : []);
    });
  }

  function purgeEmptyCategories() {
    if (!isAdmin) {
      ui.toast('Only Admins or Managers can delete categories.', 'danger');
      return;
    }
    const allProcs = store.all('procedures');
    const emptyList = allProcs.filter((c) => !c.items || c.items.length === 0);
    if (!emptyList.length) {
      ui.toast('No empty categories found.', 'info');
      return;
    }
    if (emptyList.length >= allProcs.length) {
      ui.toast('Cannot delete all categories \u2014 at least one category must remain.', 'danger');
      return;
    }

    const m = ui.modal({
      title: 'Delete All Empty Categories',
      size: 'md:max-w-md',
      body:
        '<div class="space-y-3 text-xs">' +
          '<p class="text-sm text-ink">Found <strong>' + emptyList.length + ' empty category tab(s)</strong> with no procedures:</p>' +
          '<div class="p-2.5 rounded-lg bg-panel2 border border-line text-muted max-h-40 overflow-y-auto font-mono text-[11px] leading-relaxed">' +
            emptyList.map((c) => '\u2022 ' + ui.esc(c.name)).join('<br>') +
          '</div>' +
          '<p class="text-muted">Do you want to permanently delete all ' + emptyList.length + ' empty category tabs?</p>' +
        '</div>',
      footer:
        '<button class="btn btn-ghost" data-cancel>Cancel</button>' +
        '<button class="btn btn-danger flex items-center gap-1.5 shadow-2xs" id="purge-confirm-btn">' +
          ui.icon('trash', 'w-3.5 h-3.5') + '<span>Delete ' + emptyList.length + ' Empty Tabs</span>' +
        '</button>',
    });

    m.root.querySelector('[data-cancel]').addEventListener('click', m.close);
    m.root.querySelector('#purge-confirm-btn').addEventListener('click', () => {
      emptyList.forEach((c) => store.remove('procedures', c.id));
      m.close();
      ui.toast('Deleted ' + emptyList.length + ' empty categories', 'ok');
      const remaining = store.all('procedures');
      const nextCat = remaining[0];
      location.hash = nextCat ? '#/procedures/' + nextCat.id : '#/procedures';
      RMTP.views.procedures(el, nextCat ? [nextCat.id] : []);
    });
  }
};
