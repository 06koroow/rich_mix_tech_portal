-- Hires Desk replies are stored on the task in "hiresMeta" (status + reply thread).
-- The column was never created, so Supabase rejected it and the app quietly
-- dropped it: replies only reached others when the ticket was linked to an event.
-- Safe to re-run. Adding a nullable column is instant and doesn't block the app.
alter table public.tasks add column if not exists "hiresMeta" jsonb;
notify pgrst, 'reload schema';
