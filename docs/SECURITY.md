# Security lockdown — how to apply (2026-12-07)

## What was wrong

Checked against the live project on 2026-12-07 with only the public key:

| Problem | Effect |
|---|---|
| Policies `… to authenticated, anon using (true) with check (true)` on `availability`, `bookings`, `venues`, `dmx_*`, `tasks`, `dcps` (and `reports` was anon-readable on live) | Anyone on the internet, no login, could read 364 availability rows, 681 bookings, 29 shift reports, … and write/delete those tables |
| Every other table: `rw_all … to authenticated using (true)` | Any signed-in account had full read/write, including `users` (self-promotion to admin) |
| Open sign-up with `mailer_autoconfirm: true` | Anyone could create an account instantly → "authenticated" → full access. "Pending approval" was only enforced in the UI |
| `artifax-sync` edge function never checked the caller and runs with the service-role key | Anyone able to invoke it could push to Artifax, upload/download Artifax documents |
| `send-shift-report` edge function never checked the caller and put caller input into HTML unescaped | Open relay for arbitrary HTML email to any address from `tech@richmix.org.uk` |
| `techfiles` storage: anon insert/update/delete, public listing | Anyone could upload, overwrite or delete files |

## What changes

- `supabase/migrations/20261207000000_security_lockdown.sql`
  - drops **every** existing policy in `public` and replaces them:
    - every table: only **active** (approved) portal users can read/write
    - `users`: active users read; you can always read your own row; inserts only by admins, or your own row as `pending` with no roles; update/delete admin-only
    - `signoffs`: trainers only, and never on their own record; delete admin-only
  - a trigger creates the `pending` users row when someone requests access (works with email confirmation on, when the browser has no session yet)
  - `techfiles` bucket: upload / replace / delete / list for active users only
- Edge functions now verify the caller's session against `public.users` (`status = 'active'`):
  - `artifax-sync`: all actions need an active user; `sync` and `discover_schema` need admin / Technical Manager / Senior Tech. pg_cron may still run `sync` using `ARTIFAX_CRON_SECRET` (see ARTIFAX-SETUP.md Step 5).
  - `send-shift-report` (deployed on Supabase as **`Email-Handler`**, the name the app calls; needs `SMTP_USER` + `SMTP_PASS` (Gmail app password) or `RESEND_API_KEY` to actually send, otherwise it returns 503 and the app falls back to "Open in Email App"): escapes everything, ignores client HTML, and only sends to active portal users' emails or domains in `ALLOWED_RECIPIENT_DOMAINS` (default `richmix.org.uk`); others are skipped and returned in `rejected`.
- Client: sign-up passes name/position as metadata instead of inserting the row itself; trainers no longer see "Sign off" on their own sheet.

## Apply — in this order

Each stage works with the stage before it, so the live site keeps working
between stages and you can stop (or undo) after any one of them. Only stages
3 and 5 change anything people can see.

| Stage | Where | Changes live? | Undo |
|---|---|---|---|
| 1. Commit + push the branch | git | No (Pages deploys from `main` only) | Delete the branch |
| 2. Pre-flight checks A–D in `docs/security-preflight.sql` | SQL editor | No (read-only) | — |
| 3. Run the migration | SQL editor | **Yes**: database rules | `docs/security-lockdown-rollback.sql`, or the policy backup from check D |
| 4. Simulate users (check E), test the live site | SQL editor + browser | No | — |
| 5. Redeploy the two edge functions (+ cron update) | Dashboard | **Yes**: function behaviour | Paste the old version back (copy it out first) |
| 6. Turn on **Confirm email** | Dashboard → Authentication | Yes: new sign-ups only | Toggle it off |
| 7. Merge the branch into `main` | GitHub | Yes: app code | Revert the merge commit |
| 8. `bash scripts/check-anon-access.sh` + app checklist below | Terminal + browser | No | — |

Why this order:
- The new sign-up code relies on the database trigger, so the migration (3) goes **before** the merge (7). The old app code works fine against the new database.
- Email confirmation (6) goes **after** the migration, because confirmed-later sign-ups have no session and need the trigger to create their access request.
- The edge functions (5) accept the current app code unchanged, because the app already sends the user's session.

Pick a quiet time for stage 3 (e.g. a morning with no shows). It takes about a second; if it reports a lock timeout, nothing changed and you can simply run it again.

App checklist after stage 7:
- sign in as an admin → all sections load; approve / edit a user works
- sign in as a non-admin tech → advancing, rota, inventory, maintenance load and save
- a trainer can sign off someone else but sees no buttons on their own sheet
- file a shift report → email arrives; check the function response for `rejected` recipients
- (admin) Artifax Sync button works; uploads of photos / PDFs work
- request access with a test email → confirm it → the request appears as pending for admins

## If something breaks

Run `docs/security-lockdown-rollback.sql`. It returns to "any signed-in account can read/write" — still not safe, but **not** anonymous-open — while you work out what failed. Keep email confirmation on.

## Still open (next steps)

- **Make `techfiles` private.** Records store public URLs, so anyone with a link can still open a file. Fix: store the object path and serve `createSignedUrl()` links (client change in `js/supabase.js` `uploadFile` + every place that renders a file URL).
- **Finer per-table rules.** Today any active user can write any operational table (matching the app's current `can()` rules loosely). Tighten admin-only tables (e.g. `venues`, `procedures`, role views in `patch_presets`) once workflows are confirmed.
- **Restrict sign-up to staff domains** with an Auth "before user created" hook, if freelancers don't need self sign-up.
- Pin CDN script versions in `index.html` (`msal-browser/latest`, `supabase-js@2`) and drop MSAL (unused).
