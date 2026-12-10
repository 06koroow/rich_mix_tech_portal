-- Night-before shift reminders.
-- Calls the Email-Handler function at 17:00 and 18:00 UTC every day. The
-- function only sends at 18:00 London time (so one of the two runs does
-- nothing, depending on BST/GMT) and never twice for the same date.
--
-- BEFORE RUNNING:
--   1. Add a CRON_SECRET secret to Edge Functions (any random 32+ character
--      string, e.g. from a password generator).
--   2. Replace PASTE_CRON_SECRET_HERE below with the same value IN THE SQL
--      EDITOR ONLY. Don't save the real secret in this file: the repo is public.
--   3. Redeploy Email-Handler with the latest index.ts.
--
-- Safe to re-run: scheduling the same job name again replaces it.
-- To stop reminders:  select cron.unschedule('shift-reminders');

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'shift-reminders',
  '0 17,18 * * *',
  $$
  select net.http_post(
    url     := 'https://xumaqyrilbmskcvpmjmk.supabase.co/functions/v1/Email-Handler',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      -- Supabase rejects calls with no Authorization header. This is the
      -- portal's public (publishable) key, already visible in the site's code.
      'apikey', 'sb_publishable_eIbRs4RTeQn1aeYKPv7lrA_ejaLzuwT',
      'Authorization', 'Bearer sb_publishable_eIbRs4RTeQn1aeYKPv7lrA_ejaLzuwT',
      'x-cron-secret', 'PASTE_CRON_SECRET_HERE'
    ),
    body    := '{"kind":"shift_reminders"}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);
