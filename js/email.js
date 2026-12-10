/* ============================================================
   email.js — one place every portal email goes through.
   ------------------------------------------------------------
   Calls the "Email-Handler" Supabase Edge Function, which sends from
   the portal Gmail account (see supabase/functions/send-shift-report).

   RMTP.email.notify({
     to:        [userId | email, ...]   // ids are resolved to emails
     subject, heading, intro, message,
     fields:    [['Label', 'Value'], ...],
     linkPath:  '#/hires?id=…', linkLabel: 'Open ticket',
     attachment:{ filename: 'x.pdf', contentBase64 },  // optional PDF
     bcc:       true                                 // hide recipients from each other
     includeSelf: false                              // default: never email yourself
   }) -> Promise<{ ok, skipped?, error? }>

   Notifications are best-effort: they never throw and never block the
   action that triggered them. Failures are logged to the console.
   ============================================================ */
window.RMTP = window.RMTP || {};

RMTP.email = (function () {
  const FUNCTION_NAME = 'Email-Handler';

  function available() {
    return !!(RMTP.supabase && RMTP.supabase.isConfigured && RMTP.supabase.isConfigured() && RMTP.supabase.invokeFunction);
  }

  // Turn user ids / emails into a clean, de-duplicated email list.
  function resolveRecipients(list, includeSelf) {
    const me = RMTP.auth && RMTP.auth.current ? RMTP.auth.current() : null;
    const myEmail = me && me.email ? String(me.email).toLowerCase() : '';
    const out = new Set();
    (Array.isArray(list) ? list : [list]).forEach((x) => {
      if (!x) return;
      let email = '';
      if (typeof x === 'object') email = x.email || '';
      else if (String(x).includes('@')) email = String(x);
      else {
        const u = RMTP.store.find('users', x);
        if (u && u.status !== 'pending') email = u.email || '';
      }
      email = String(email).trim().toLowerCase();
      if (!email || !email.includes('@')) return;
      if (!includeSelf && email === myEmail) return;
      out.add(email);
    });
    return Array.from(out);
  }

  async function call(payload) {
    if (!available()) return { ok: false, skipped: 'Supabase not configured' };
    try {
      const res = await RMTP.supabase.invokeFunction(FUNCTION_NAME, payload);
      const d = res && res.data;
      if (res && res.ok && d && d.ok !== false && d.mode !== 'logged') return Object.assign({ ok: true }, d);
      const error = (d && d.error) || (res && (res.message || res.error)) || 'Email not sent';
      console.warn('[email] not sent:', payload.kind || 'shift_report', error, d && d.rejected ? { rejected: d.rejected } : '');
      return { ok: false, error: String(error), rejected: d && d.rejected };
    } catch (e) {
      console.warn('[email] Email-Handler unreachable', e);
      return { ok: false, error: (e && e.message) || 'Email service unreachable' };
    }
  }

  const MAX_PER_EMAIL = 25; // Email-Handler limit per message

  async function notify(opts) {
    const o = opts || {};
    const all = resolveRecipients(o.to, !!o.includeSelf);
    if (!all.length) return { ok: false, skipped: 'no recipients' };
    // Bigger groups go out as several BCC emails of up to 25 people.
    if (all.length > MAX_PER_EMAIL) {
      const results = [];
      for (let i = 0; i < all.length; i += MAX_PER_EMAIL) {
        results.push(await notify(Object.assign({}, o, { to: all.slice(i, i + MAX_PER_EMAIL), bcc: true, includeSelf: true })));
      }
      const failed = results.find((r) => !r.ok && !r.skipped);
      return failed || { ok: true, batches: results.length };
    }
    const to = all;
    return call({
      kind: 'notification',
      to,
      subject: o.subject,
      heading: o.heading,
      intro: o.intro,
      message: o.message,
      fields: o.fields,
      linkPath: o.linkPath,
      linkLabel: o.linkLabel,
      attachment: o.attachment,
      bcc: !!o.bcc,
      type: o.type || '',
    });
  }

  // A pending (not yet approved) user asks the server to tell the admins.
  // The server picks the recipients and only sends once a week per person.
  function requestAccessNotice() {
    return call({ kind: 'access_request' });
  }

  /* ---- Assignment emails for Jobs & Tasks and Maintenance ----
     Every assignment path in those views ends in store.upsert, so watch
     it here instead of patching each button: when a save adds someone as
     the assignee (or tags them on a task), email them. Only local edits go
     through upsert (Supabase pulls write directly), so other people's
     changes arriving in the background don't trigger emails. Hires Desk
     tickets are skipped: hires.js sends its own, ticket-shaped emails. */
  function portalUserName(id) {
    const u = id ? RMTP.store.find('users', id) : null;
    return u && RMTP.auth ? RMTP.auth.displayName(u) : '';
  }
  function newlyAssigned(prev, next) {
    const before = new Set([prev && prev.assignedTechId].concat((prev && prev.taggedUserIds) || []).filter(Boolean));
    const after = [next.assignedTechId].concat(next.taggedUserIds || []).filter(Boolean);
    return Array.from(new Set(after.filter((id) => !before.has(id))));
  }
  function onSaved(name, prev, next) {
    if (!next || !next.id || !available()) return;
    const ids = newlyAssigned(prev, next);
    if (!ids.length) return;
    const me = RMTP.auth && RMTP.auth.current ? RMTP.auth.current() : null;
    const by = me ? RMTP.auth.displayName(me) : 'A colleague';
    const due = next.dueDate ? (RMTP.ui && RMTP.ui.formatDate ? RMTP.ui.formatDate(String(next.dueDate).slice(0, 10)) : next.dueDate) + (next.dueTime ? ' ' + next.dueTime : '') : '';

    if (name === 'tasks') {
      if (next.source === 'hires' || String(next.category || '').toLowerCase() === 'hires') return;
      // A job made from a fault that's assigned to the same person: the fault email covers it.
      if (next.linkedFaultId) {
        const f = RMTP.store.find('maintenance', next.linkedFaultId);
        if (f && f.assignedTechId && f.assignedTechId === next.assignedTechId) return;
      }
      const isOwner = (id) => id === next.assignedTechId;
      ids.forEach((id) => {
        notify({
          type: 'task_assigned',
          to: [id],
          subject: (isOwner(id) ? 'Task assigned to you: ' : 'You were tagged on a task: ') + (next.title || 'Untitled task'),
          heading: isOwner(id) ? 'A task has been assigned to you' : 'You were tagged on a task',
          intro: by + (isOwner(id) ? ' assigned you a task.' : ' tagged you on a task.'),
          fields: [
            ['Task', next.title || ''],
            ['Event', next.filmTitle || ''],
            ['Space', next.space || ''],
            ['Priority', next.priority || ''],
            ['Due', due],
            ['Owner', isOwner(id) ? '' : (next.assignedTechName || portalUserName(next.assignedTechId))],
          ],
          message: next.description || '',
          linkPath: '#/tasks?id=' + encodeURIComponent(next.id),
          linkLabel: 'Open the task',
        });
      });
    } else if (name === 'maintenance') {
      const isOrder = next.taskType === 'consumables';
      const what = next.equipment || next.itemName || (isOrder ? 'Consumables order' : 'Fault');
      ids.forEach((id) => {
        notify({
          type: 'fault_assigned',
          to: [id],
          subject: (isOrder ? 'Consumables order assigned to you: ' : 'Fault assigned to you: ') + what,
          heading: isOrder ? 'A consumables order has been assigned to you' : 'A fault has been assigned to you',
          intro: by + ' tagged you on this ' + (isOrder ? 'order.' : 'fault.'),
          fields: [
            [isOrder ? 'Order' : 'Equipment', what],
            ['Kit tag', next.itemTag || ''],
            ['Space', next.space || ''],
            ['Priority', next.priority || ''],
            ['Reported by', next.reportedBy || ''],
          ],
          message: (next.description || '') + (isOrder && Array.isArray(next.consumableItems) && next.consumableItems.length
            ? '\n\nItems:\n' + next.consumableItems.map((it) => '- ' + it.name + (it.qty ? ' (' + it.qty + ')' : '')).join('\n')
            : ''),
          linkPath: '#/maintenance',
          linkLabel: 'Open Maintenance',
        });
      });
    }
  }
  (function installAssignmentWatcher() {
    const store = RMTP.store;
    if (!store || store._emailWatcher) return;
    const orig = store.upsert;
    store.upsert = function (name, record) {
      const watch = (name === 'tasks' || name === 'maintenance') && record && record.id;
      const prev = watch ? store.find(name, record.id) : null;
      const result = orig.apply(this, arguments);
      if (watch) {
        try { onSaved(name, prev, result || record); } catch (e) { console.warn('[email] assignment watcher', e); }
      }
      return result;
    };
    store._emailWatcher = true;
  })();

  /* ---- Per-person email settings ----
     Stored in app_settings as "email_prefs:<email>" = { off: [types] }.
     Everything is on by default. The Email-Handler enforces these, so they
     apply whichever screen triggered the email. Emails without a type here
     (account approved, shift reports) can't be switched off. */
  const TYPES = [
    { id: 'hires_new',       group: 'Hires Desk',   label: 'New requests nobody owns yet', help: 'Sent to Technical Managers and Senior Techs.', who: 'leads' },
    { id: 'hires_assigned',  group: 'Hires Desk',   label: 'A request is assigned to me',  help: '', who: 'tech' },
    { id: 'hires_updates',   group: 'Hires Desk',   label: 'Updates on my requests',       help: 'Replies, solved and reopened, on tickets you raised or own.', who: 'all' },
    { id: 'task_assigned',   group: 'Jobs & Tasks', label: 'A task is assigned to me, or I\u2019m tagged', help: '', who: 'tech' },
    { id: 'fault_assigned',  group: 'Maintenance',  label: 'A fault or consumables order is assigned to me', help: '', who: 'tech' },
    { id: 'maintenance_updates', group: 'Maintenance', label: 'Maintenance updates', help: 'When someone sends an update on a fault or order you\u2019re assigned to, or as a Senior Tech / Technical Manager.', who: 'tech' },
    { id: 'shift_reminders', group: 'Rota',         label: 'Reminder the evening before a shift', help: 'Sent around 6pm for confirmed shifts.', who: 'tech' },
    { id: 'shift_changes',   group: 'Rota',         label: 'My shift times change',        help: 'Sent when a manager changes your shift and chooses to tell you.', who: 'tech' },
    { id: 'rota',            group: 'Rota',         label: 'Rota PDFs',                    help: 'When someone emails the rota to booked techs.', who: 'tech' },
    { id: 'availability_reminders', group: 'Rota',  label: 'Reminders to fill in my availability', help: '', who: 'tech' },
    { id: 'access_requests', group: 'Accounts',     label: 'Someone asks for portal access', help: 'Admins and Technical Managers only.', who: 'approver' },
  ];
  const prefKey = (email) => 'email_prefs:' + String(email || '').trim().toLowerCase();

  async function loadPrefs(user) {
    if (!user || !user.email || !RMTP.syncSb || !RMTP.syncSb.getAppSetting) return { off: [] };
    const v = await RMTP.syncSb.getAppSetting(prefKey(user.email));
    return { off: (v && Array.isArray(v.off)) ? v.off : [] };
  }
  async function savePrefs(user, off) {
    if (!RMTP.syncSb || !RMTP.syncSb.setAppSetting) return { ok: false, message: 'Not connected to Supabase' };
    return RMTP.syncSb.setAppSetting(prefKey(user.email), { off: off, updatedAt: Date.now() });
  }
  function typesFor(user) {
    const auth = RMTP.auth;
    const hires = !!(auth.isHiresTeam && auth.isHiresTeam(user));
    const pos = String(user.position || '').toLowerCase();
    const approver = !!user.admin || /technical manager|tech manager/.test(pos);
    const lead = approver || /senior tech/.test(pos);
    return TYPES.filter((t) => {
      if (t.who === 'approver') return approver;
      if (t.who === 'leads') return lead && !hires;
      if (t.who === 'tech') return !hires;
      return true;
    });
  }
  function canEditPrefs(user) {
    const me = RMTP.auth.current();
    if (!me || !user) return false;
    return me.id === user.id || !!(RMTP.auth.isTechManagerOrAdmin && RMTP.auth.isTechManagerOrAdmin(me));
  }

  async function openSettings(user) {
    const ui = RMTP.ui, auth = RMTP.auth;
    const u = user || auth.current();
    if (!u) return;
    const self = auth.current() && auth.current().id === u.id;
    if (!canEditPrefs(u)) { ui.toast('You can only change your own email settings.', 'info'); return; }
    if (!u.email) { ui.toast('This person has no email address on file.', 'info'); return; }
    const list = typesFor(u);
    const m = ui.modal({
      title: 'Email notifications',
      size: 'md:max-w-md',
      body: '<div id="email-prefs-body" class="text-sm text-muted py-6 text-center">Loading\u2026</div>',
      footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="email-prefs-save" data-primary disabled>Save</button>',
    });
    const prefs = await loadPrefs(u);
    const bodyEl = m.root.querySelector('#email-prefs-body');
    if (!bodyEl) return;
    let group = '';
    bodyEl.className = 'space-y-1 text-sm';
    bodyEl.innerHTML =
      '<p class="text-xs text-muted mb-3">' +
        (self ? 'Choose which emails you get' : 'Choose which emails ' + ui.esc(auth.displayName(u)) + ' gets') +
        ' at <span class="font-mono text-ink">' + ui.esc(u.email) + '</span>. You\u2019re never emailed about your own actions.' +
      '</p>' +
      list.map((t) => {
        const head = t.group !== group ? '<p class="eyebrow pt-3 pb-1">' + ui.esc(t.group) + '</p>' : '';
        group = t.group;
        const on = !prefs.off.includes(t.id);
        return head +
          '<label class="flex items-start gap-3 px-3 py-2.5 rounded-lg border border-line bg-panel2/40 cursor-pointer hover:bg-panel2">' +
            '<input type="checkbox" data-email-type="' + t.id + '" class="mt-0.5 w-4 h-4 accent-[var(--accent)] shrink-0" ' + (on ? 'checked' : '') + ' />' +
            '<span class="min-w-0"><span class="block text-ink">' + ui.esc(t.label) + '</span>' +
              (t.help ? '<span class="block text-[11px] text-muted mt-0.5">' + ui.esc(t.help) + '</span>' : '') +
            '</span>' +
          '</label>';
      }).join('') +
      '<p class="text-[11px] text-muted pt-3">Always sent: account approval, and shift reports you\u2019re on the recipient list for.</p>';
    const saveBtn = m.root.querySelector('#email-prefs-save');
    saveBtn.disabled = false;
    saveBtn.addEventListener('click', async () => {
      // Keep any switched-off types that aren't shown to this person.
      const shown = new Set(list.map((t) => t.id));
      const off = prefs.off.filter((id) => !shown.has(id));
      m.root.querySelectorAll('[data-email-type]').forEach((cb) => { if (!cb.checked) off.push(cb.getAttribute('data-email-type')); });
      saveBtn.disabled = true;
      const res = await savePrefs(u, off);
      if (res && res.ok) { m.close(); ui.toast('Email settings saved', 'ok'); }
      else { saveBtn.disabled = false; ui.toast('Couldn\u2019t save: ' + ((res && res.message) || 'unknown error'), 'danger'); }
    });
  }

  /* ---- People helpers ---- */
  function activeTechs() {
    const auth = RMTP.auth;
    return (RMTP.store.all('users') || []).filter((u) => u && u.status !== 'pending' && u.email &&
      !(auth.isHiresTeam && auth.isHiresTeam(u)));
  }
  function isLead(u) {
    const k = (RMTP.auth.resolveUserRoleKey && RMTP.auth.resolveUserRoleKey(u)) || '';
    return !!u.admin || k === 'Technical Manager' || k === 'Senior Tech' ||
      /technical manager|tech manager|senior tech/i.test(String(u.position || ''));
  }
  function canManageShifts(u) { return !!(u && isLead(u)); }
  function nameOf(u) { return u ? RMTP.auth.displayName(u) : ''; }
  function fmtDate(d) { return d ? (RMTP.ui.formatDate ? RMTP.ui.formatDate(d) : d) : 'TBC'; }

  // Checkbox list of people used by the send dialogs below.
  function peopleList(people, checkedFn, noteFn) {
    const ui = RMTP.ui;
    if (!people.length) return '<p class="text-xs text-muted py-2">Nobody to send to.</p>';
    return '<div class="max-h-64 overflow-y-auto space-y-1 pr-1">' + people.map((u) =>
      '<label class="flex items-center gap-3 px-3 py-2 rounded-lg border border-line bg-panel2/40 cursor-pointer hover:bg-panel2">' +
        '<input type="checkbox" data-person="' + ui.esc(u.id) + '" class="w-4 h-4 accent-[var(--accent)] shrink-0" ' + (checkedFn(u) ? 'checked' : '') + ' />' +
        '<span class="min-w-0 flex-1 text-sm text-ink truncate">' + ui.esc(nameOf(u)) + '</span>' +
        (noteFn ? '<span class="text-[11px] text-muted shrink-0">' + ui.esc(noteFn(u)) + '</span>' : '') +
      '</label>').join('') + '</div>';
  }
  function pickedIds(root) {
    return Array.from(root.querySelectorAll('[data-person]:checked')).map((cb) => cb.getAttribute('data-person'));
  }
  function sendResultToast(res, count, what) {
    const ui = RMTP.ui;
    if (res && res.ok) ui.toast(what + ' sent to ' + count + (count === 1 ? ' person' : ' people'), 'ok');
    else ui.toast('Couldn\u2019t send: ' + ((res && (res.error || res.skipped)) || 'unknown error'), 'danger');
  }

  /* ---- Shift time changes: manager reviews, then sends ----
     Every rota edit ends in store.upsert('bookings'), so watch that (and
     removals, since some edits delete and recreate a booking). Changes are
     collected while you work; once no dialog is open, a review popup lists
     who is affected. Nothing is emailed until you press Send. */
  const shiftChanges = new Map();   // key -> { userId, before, after }
  const recentlyRemoved = [];       // bookings removed in the last few seconds
  let reviewTimer = null;
  const LIVE = (b) => b && b.userId && !b.isNoTech && !/^(cancelled|declined)$/i.test(String(b.status || ''));
  const slot = (b) => ({
    date: (RMTP.normalizeDateStr ? RMTP.normalizeDateStr(b.date) : b.date) || '',
    start: String(b.startTime || '').slice(0, 5),
    finish: String(b.finishTime || '').slice(0, 5),
    event: b.eventName || 'Shift', space: b.space || '', role: b.role || '',
  });
  const sameSlot = (a, b) => a.date === b.date && a.start === b.start && a.finish === b.finish;
  const pairKey = (b) => b.userId + '|' + (b.eventId || b.eventName || '');

  function noteShiftSave(prev, next) {
    const me = RMTP.auth && RMTP.auth.current ? RMTP.auth.current() : null;
    if (!canManageShifts(me) || !LIVE(next)) return;
    if (!prev) {
      // A booking deleted and recreated a moment ago counts as an edit.
      const i = recentlyRemoved.findIndex((r) => Date.now() - r.at < 5000 && pairKey(r.b) === pairKey(next));
      if (i === -1) return;
      prev = recentlyRemoved.splice(i, 1)[0].b;
    }
    if (!LIVE(prev) || prev.userId !== next.userId || next.userId === me.id) return;
    const key = next.id;
    const existing = shiftChanges.get(key) || shiftChanges.get(prev.id);
    const before = existing ? existing.before : slot(prev);
    if (existing && prev.id !== key) shiftChanges.delete(prev.id);
    const after = slot(next);
    if (sameSlot(before, after)) shiftChanges.delete(key);
    else shiftChanges.set(key, { userId: next.userId, before, after });
    scheduleReview();
  }
  function scheduleReview() {
    clearTimeout(reviewTimer);
    reviewTimer = setTimeout(() => {
      if (!shiftChanges.size) return;
      if (document.querySelector('#modal-layer > *')) return scheduleReview(); // wait until you've finished editing
      openShiftChangeReview();
    }, 1500);
  }

  function openShiftChangeReview() {
    const ui = RMTP.ui;
    const changes = Array.from(shiftChanges.values());
    shiftChanges.clear();
    const byUser = new Map();
    changes.forEach((c) => { if (!byUser.has(c.userId)) byUser.set(c.userId, []); byUser.get(c.userId).push(c); });
    const people = Array.from(byUser.keys()).map((id) => RMTP.store.find('users', id)).filter(Boolean);
    if (!people.length) return;
    const line = (c) => {
      const when = (s) => fmtDate(s.date) + ' ' + (s.start || '?') + '\u2013' + (s.finish || '?');
      const where = [c.after.space, c.after.role].filter(Boolean).join(', ');
      return c.after.event + (where ? ' (' + where + ')' : '') + ': ' + when(c.before) + ' \u2192 ' + when(c.after);
    };
    const m = ui.modal({
      title: 'Tell people about shift changes?',
      size: 'md:max-w-lg',
      body:
        '<p class="text-xs text-muted mb-3">You changed shift times for the people below. Untick anyone who shouldn\u2019t be emailed. Nothing is sent until you press Send.</p>' +
        '<div class="space-y-2 max-h-72 overflow-y-auto pr-1">' + people.map((u) =>
          '<label class="block px-3 py-2.5 rounded-lg border border-line bg-panel2/40 cursor-pointer hover:bg-panel2">' +
            '<span class="flex items-center gap-3"><input type="checkbox" data-person="' + ui.esc(u.id) + '" class="w-4 h-4 accent-[var(--accent)] shrink-0" ' + (u.email ? 'checked' : 'disabled') + ' />' +
            '<span class="text-sm text-ink font-medium">' + ui.esc(nameOf(u)) + '</span>' + (u.email ? '' : '<span class="text-[11px] text-muted">no email on file</span>') + '</span>' +
            '<span class="block mt-1 pl-7 text-[11px] text-muted space-y-0.5">' + byUser.get(u.id).map((c) => '<span class="block">' + ui.esc(line(c)) + '</span>').join('') + '</span>' +
          '</label>').join('') + '</div>' +
        '<label class="block mt-3"><span class="text-xs text-muted">Note to include (optional)</span>' +
        '<textarea id="shift-change-note" rows="2" class="field mt-1 text-sm" placeholder="e.g. Get-in moved earlier for the band\u2019s soundcheck"></textarea></label>',
      footer: '<button class="btn btn-ghost" data-close>Don\u2019t send</button><button class="btn btn-primary" id="shift-change-send" data-primary>Send emails</button>',
    });
    m.root.querySelector('#shift-change-send').addEventListener('click', async (e) => {
      const ids = pickedIds(m.root);
      const note = m.root.querySelector('#shift-change-note').value.trim();
      e.currentTarget.disabled = true;
      const me = RMTP.auth.current();
      const results = await Promise.all(ids.map((id) => {
        const list = byUser.get(id) || [];
        return notify({
          type: 'shift_changes',
          to: [id],
          subject: list.length === 1 ? 'Shift change: ' + list[0].after.event + ', ' + fmtDate(list[0].after.date) : 'Your shift times have changed (' + list.length + ' shifts)',
          heading: 'Your shift times have changed',
          intro: (me ? nameOf(me) : 'A manager') + ' updated ' + (list.length === 1 ? 'one of your shifts' : list.length + ' of your shifts') + '. Please check the new times.',
          message: list.map(line).join('\n') + (note ? '\n\n' + note : ''),
          linkPath: '#/rota',
          linkLabel: 'Open the rota',
        });
      }));
      m.close();
      const failed = results.find((r) => !r.ok && !r.skipped);
      sendResultToast(failed || { ok: true }, ids.length, 'Shift change emails');
    });
  }

  // Our own copy of each booking as last saved/loaded. Rota code sometimes
  // edits the stored object in place before saving, so the store itself
  // can't tell us what a booking looked like before the edit.
  const seenBookings = new Map();
  const copyBooking = (b) => ({ id: b.id, userId: b.userId, status: b.status, isNoTech: b.isNoTech, date: b.date,
    startTime: b.startTime, finishTime: b.finishTime, eventId: b.eventId, eventName: b.eventName, space: b.space, role: b.role });
  function snapshotBookings() {
    seenBookings.clear();
    (RMTP.store.all('bookings') || []).forEach((b) => { if (b && b.id) seenBookings.set(b.id, copyBooking(b)); });
  }

  (function installShiftWatcher() {
    const store = RMTP.store;
    if (!store || store._shiftWatcher) return;
    const origUpsert = store.upsert, origRemove = store.remove, origWrite = store.write;
    try { snapshotBookings(); } catch (e) {}
    store.upsert = function (name, record) {
      const watch = name === 'bookings' && record && record.id;
      const prev = watch ? (seenBookings.get(record.id) || null) : null;
      const result = origUpsert.apply(this, arguments);
      if (watch) {
        const next = result || record;
        seenBookings.set(next.id, copyBooking(next));
        try { noteShiftSave(prev, next); } catch (e) { console.warn('[email] shift watcher', e); }
      }
      return result;
    };
    store.remove = function (name, id) {
      if (name === 'bookings' && id) {
        const b = seenBookings.get(id) || store.find('bookings', id);
        if (b) {
          recentlyRemoved.push({ b: copyBooking(b), at: Date.now() });
          while (recentlyRemoved.length > 50) recentlyRemoved.shift();
        }
        seenBookings.delete(id);
      }
      return origRemove.apply(this, arguments);
    };
    // Bookings loaded from Supabase (other people's changes) replace our copy.
    store.write = function (name) {
      const result = origWrite.apply(this, arguments);
      if (name === 'bookings') { try { snapshotBookings(); } catch (e) {} }
      return result;
    };
    store._shiftWatcher = true;
  })();

  /* ---- Maintenance: send an update (manual) ----
     To the assigned tech plus Senior Techs and Technical Managers. */
  function openMaintenanceUpdate(record) {
    const ui = RMTP.ui, me = RMTP.auth.current();
    if (!record) return;
    const isOrder = record.taskType === 'consumables';
    const what = record.equipment || record.itemName || (isOrder ? 'Consumables order' : 'Fault');
    const people = activeTechs().filter((u) => u.id === record.assignedTechId || isLead(u))
      .filter((u) => !me || u.id !== me.id)
      .sort((a, b) => (b.id === record.assignedTechId) - (a.id === record.assignedTechId) || nameOf(a).localeCompare(nameOf(b)));
    const m = ui.modal({
      title: 'Send a maintenance update',
      size: 'md:max-w-lg',
      body:
        '<p class="text-sm text-ink font-medium mb-1">' + ui.esc(what) + '</p>' +
        '<p class="text-xs text-muted mb-3">' + ui.esc([record.space, record.status, record.priority ? record.priority + ' priority' : ''].filter(Boolean).join(' \u00b7 ')) + '</p>' +
        '<label class="block mb-3"><span class="text-xs text-muted">Update</span>' +
        '<textarea id="maint-update-msg" rows="4" class="field mt-1 text-sm" placeholder="What\u2019s changed? e.g. Replacement part ordered, arriving Thursday."></textarea></label>' +
        '<p class="eyebrow mb-1.5">Send to</p>' +
        peopleList(people, () => true, (u) => u.id === record.assignedTechId ? 'Assigned' : (RMTP.auth.resolveUserRoleKey ? RMTP.auth.resolveUserRoleKey(u) : '')),
      footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="maint-update-send" data-primary>Send update</button>',
    });
    m.root.querySelector('#maint-update-send').addEventListener('click', async (e) => {
      const msg = m.root.querySelector('#maint-update-msg').value.trim();
      const ids = pickedIds(m.root);
      if (!msg) { ui.toast('Write the update first.', 'info'); return; }
      if (!ids.length) { ui.toast('Pick at least one person.', 'info'); return; }
      e.currentTarget.disabled = true;
      const res = await notify({
        type: 'maintenance_updates',
        to: ids,
        bcc: ids.length > 1,
        subject: 'Maintenance update: ' + what,
        heading: (isOrder ? 'Consumables order' : 'Fault') + ' update',
        intro: (me ? nameOf(me) : 'Someone') + ' sent an update.',
        fields: [
          [isOrder ? 'Order' : 'Equipment', what],
          ['Kit tag', record.itemTag || ''],
          ['Space', record.space || ''],
          ['Status', record.status || 'Open'],
          ['Priority', record.priority || ''],
          ['Assigned to', record.assignedTechName || nameOf(RMTP.store.find('users', record.assignedTechId))],
        ],
        message: msg,
        linkPath: '#/maintenance',
        linkLabel: 'Open Maintenance',
      });
      if (res && res.ok) m.close(); else e.currentTarget.disabled = false;
      sendResultToast(res, ids.length, 'Update');
    });
  }

  /* ---- Availability reminder (manual) ----
     Pick a month; people who haven't entered any availability for it are
     ticked by default. */
  function openAvailabilityReminder() {
    const ui = RMTP.ui, me = RMTP.auth.current();
    const now = new Date();
    const months = [0, 1, 2].map((n) => {
      const d = new Date(now.getFullYear(), now.getMonth() + n, 1);
      return { value: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'), label: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) };
    });
    const people = activeTechs().filter((u) => !me || u.id !== me.id).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    const daysEntered = (u, month) => (RMTP.store.all('availability') || [])
      .filter((a) => a && a.userId === u.id && String((RMTP.normalizeDateStr ? RMTP.normalizeDateStr(a.date) : a.date) || '').startsWith(month)).length;
    const m = ui.modal({
      title: 'Send availability reminder',
      size: 'md:max-w-lg',
      body:
        '<label class="block mb-3"><span class="text-xs text-muted">Month</span>' +
        '<select id="avail-month" class="field mt-1 text-sm">' + months.map((mo, i) => '<option value="' + mo.value + '"' + (i === 1 ? ' selected' : '') + '>' + ui.esc(mo.label) + '</option>').join('') + '</select></label>' +
        '<div class="flex items-center justify-between mb-1.5"><p class="eyebrow">Send to</p>' +
          '<span class="text-[11px] space-x-2"><button type="button" class="text-accent hover:underline" data-pick="missing">Only people with nothing entered</button><button type="button" class="text-accent hover:underline" data-pick="all">Everyone</button></span></div>' +
        '<div id="avail-people"></div>' +
        '<label class="block mt-3"><span class="text-xs text-muted">Note to include (optional)</span>' +
        '<textarea id="avail-note" rows="2" class="field mt-1 text-sm" placeholder="e.g. Please have it in by the 20th so we can build the rota."></textarea></label>',
      footer: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="avail-send" data-primary>Send reminder</button>',
    });
    const monthSel = m.root.querySelector('#avail-month');
    const draw = (mode) => {
      const month = monthSel.value;
      m.root.querySelector('#avail-people').innerHTML = peopleList(people,
        (u) => mode === 'all' || daysEntered(u, month) === 0,
        (u) => { const n = daysEntered(u, month); return n ? n + (n === 1 ? ' day' : ' days') + ' entered' : 'Nothing entered'; });
    };
    draw('missing');
    monthSel.addEventListener('change', () => draw('missing'));
    m.root.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => draw(b.getAttribute('data-pick'))));
    m.root.querySelector('#avail-send').addEventListener('click', async (e) => {
      const ids = pickedIds(m.root);
      if (!ids.length) { ui.toast('Pick at least one person.', 'info'); return; }
      const label = monthSel.options[monthSel.selectedIndex].text;
      const note = m.root.querySelector('#avail-note').value.trim();
      e.currentTarget.disabled = true;
      const res = await notify({
        type: 'availability_reminders',
        to: ids,
        bcc: true,
        subject: 'Please add your availability for ' + label,
        heading: 'Availability for ' + label,
        intro: 'Please add your availability for ' + label + ' in the Tech Portal (Rota \u203a My Availability), so shifts can be planned around you.',
        message: note,
        linkPath: '#/rota',
        linkLabel: 'Add my availability',
      });
      if (res && res.ok) m.close(); else e.currentTarget.disabled = false;
      sendResultToast(res, ids.length, 'Reminder');
    });
  }

  return { available, notify, call, requestAccessNotice, resolveRecipients, TYPES, openSettings, canEditPrefs, loadPrefs,
    openMaintenanceUpdate, openAvailabilityReminder, canManageShifts };
})();
