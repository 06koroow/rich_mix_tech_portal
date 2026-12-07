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

  async function notify(opts) {
    const o = opts || {};
    const to = resolveRecipients(o.to, !!o.includeSelf);
    if (!to.length) return { ok: false, skipped: 'no recipients' };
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
    { id: 'rota',            group: 'Rota',         label: 'Rota PDFs',                    help: 'When someone emails the rota to booked techs.', who: 'tech' },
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

  return { available, notify, call, requestAccessNotice, resolveRecipients, TYPES, openSettings, canEditPrefs, loadPrefs };
})();
