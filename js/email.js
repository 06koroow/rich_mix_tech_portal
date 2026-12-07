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

  return { available, notify, call, requestAccessNotice, resolveRecipients };
})();
