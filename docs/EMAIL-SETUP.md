# Email setup (portal Gmail)

The portal sends every email from one Gmail account through the
**Email-Handler** Supabase Edge Function
(source: `supabase/functions/send-shift-report/index.ts`).
The browser side is `js/email.js`.

## What gets emailed

| When | Who gets it |
|---|---|
| Hires Desk: new request | Owner if set, else Technical Managers + Senior Techs (BCC) |
| Hires Desk: Hires replies / reopens | Owner, else Technical Managers + Senior Techs |
| Hires Desk: tech replies (Open / Pending / Solved) | Person who raised it |
| Hires Desk: assigned to someone | New owner |
| Hires Desk: marked Solved (desk, Jobs & Tasks, or by Hires) | The other side |
| Jobs & Tasks: someone else assigns or tags you | You |
| Maintenance: fault / consumables order assigned to you | You |
| Someone requests portal access | Admins + Technical Managers (max once a week per person) |
| Admin approves an account | The new user |
| End-of-shift report (Advancing) | The report recipient list (unchanged) |
| Rota > Send PDF Rota (pick "This month" for the monthly rota) | Booked techs, PDF attached, BCC |
| **Automatic, 6pm the evening before**: shift reminder | Everyone with a confirmed shift tomorrow (one email each) |
| **Shift times changed** (rota, Advancing or Artifax): a popup asks the manager/Senior Tech who made the edit; nothing is sent until they press Send | The people whose times changed |
| Maintenance > **Email update** on a fault/order (manual) | Assigned tech + Senior Techs + Technical Managers (you can untick people) |
| Rota > **Availability Reminder** (manual) | Techs you pick; people with nothing entered for that month are ticked |

Every email is also **CC'd to production@richmix.org.uk** (change with the
`EMAIL_CC` secret, or set it to `none`). Note that this includes one copy of
every individual shift reminder and shift-change email.

Hires Desk > **Create job** opens the Jobs & Tasks form pre-filled from the
ticket. The assigned tech gets the normal "task assigned" email, and the
ticket shows the job and gets an internal note.

Never emailed: internal notes on Hires tickets, and anything you did to
yourself (you assign yourself, you reply to your own ticket).

If sending fails, the action still goes through. Shift reports and the
rota fall back to opening a draft in your own email app.

## Per-person settings

Everyone can switch email types off for themselves: the mail icon next to
their name in the sidebar, or **Email settings** on their profile on the
Users page. Admins and Technical Managers can change anyone's. People
only see the types that apply to them.

| Setting | Covers |
|---|---|
| Hires Desk: new requests nobody owns yet | New-request emails to Technical Managers + Senior Techs |
| Hires Desk: a request is assigned to me | Assigned / new request created already assigned to you |
| Hires Desk: updates on my requests | Replies, solved, reopened |
| Jobs & Tasks: assigned or tagged | Task assignment and tags |
| Maintenance: fault or order assigned | Fault / consumables assignment |
| Rota PDFs | "Email PDF to Techs" |
| Shift reminders | The 6pm reminder the night before |
| Shift time changes | Emails sent from the shift-change popup |
| Availability reminders | Rota > Availability Reminder |
| Maintenance updates | Maintenance > Email update |
| Access requests (admins + TMs only) | Someone asks for portal access |

Always sent: account approved, and shift reports (controlled by the
recipient list in Advancing). Settings are stored in `app_settings` as
`email_prefs:<email>` and enforced by the Email-Handler, so they apply no
matter which screen triggered the email.

## One-time setup

1. **Gmail app password** (signed in as the portal Gmail account):
   - Turn on 2-Step Verification: Google Account > Security.
   - Google Account > Security > **App passwords**, create one named
     "Tech Portal". Copy the 16-character password.
2. **Supabase secrets**: Project > Edge Functions > **Secrets**, add:

   | Name | Value |
   |---|---|
   | `SMTP_USER` | the Gmail address |
   | `SMTP_PASS` | the 16-character app password |
   | `EMAIL_FROM` | `Rich Mix Tech Portal <the Gmail address>` |
   | `EMAIL_REPLY_TO` | optional: where replies should go (e.g. the tech team inbox) |
   | `ALLOWED_RECIPIENT_DOMAINS` | `richmix.org.uk` (plus any other domains shift reports go to, comma-separated) |
   | `PORTAL_URL` | `https://06koroow.github.io/rich_mix_tech_portal/` |
   | `CRON_SECRET` | any random 32+ character string (for shift reminders) |
   | `EMAIL_CC` | optional: defaults to `production@richmix.org.uk`; `none` turns it off |

3. **Deploy the function**: Edge Functions > **Email-Handler** > Code,
   replace everything with `supabase/functions/send-shift-report/index.ts`,
   then **Deploy**.
4. **Shift reminders schedule**: open
   `supabase/migrations/20261210000000_shift_reminder_cron.sql`, replace
   `PASTE_CRON_SECRET_HERE` with your `CRON_SECRET`, and run it in the SQL
   editor. Check it under Integrations > Cron (job "shift-reminders").
   To send a test now (to everyone confirmed on that date):
   `select net.http_post(url := '<project url>/functions/v1/Email-Handler', headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','<CRON_SECRET>'), body := '{"kind":"shift_reminders","force":true,"date":"YYYY-MM-DD"}'::jsonb);`
5. **Test**: Hires Desk > New Hires Request as a Hires user. Tech leads
   should get an email within a few seconds. If not, check Edge
   Functions > Email-Handler > **Logs**.

## Limits and tips

- Gmail allows roughly 500 recipients a day (BCC counts each person).
- First emails from a new Gmail can land in spam. Ask people to mark
  the first one "Not spam" / add the address to contacts.
- Recipients must be active portal users or on an allowed domain;
  anything else is skipped and logged.
