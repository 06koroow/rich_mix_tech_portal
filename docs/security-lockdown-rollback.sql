-- ============================================================
--  EMERGENCY ROLLBACK for supabase/migrations/20261207000000_security_lockdown.sql
-- ------------------------------------------------------------
--  Use only if the lockdown breaks something urgent and you need
--  the app working while it's fixed. This does NOT restore the old
--  anonymous access (that was the vulnerability). It returns to
--  "any signed-in account can read/write everything", which is
--  still unsafe while open sign-up exists - so keep email
--  confirmation ON and re-apply the lockdown as soon as possible.
-- ============================================================
begin;

do $$
declare r record;
begin
  for r in select tablename, policyname from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('create policy rw_all on public.%I for all to authenticated using (true) with check (true)', r.tablename);
  end loop;
end $$;

drop policy if exists techfiles_select on storage.objects;
drop policy if exists techfiles_insert on storage.objects;
drop policy if exists techfiles_update on storage.objects;
drop policy if exists techfiles_delete on storage.objects;
create policy techfiles_select on storage.objects for select to authenticated using (bucket_id = 'techfiles');
create policy techfiles_insert on storage.objects for insert to authenticated with check (bucket_id = 'techfiles');
create policy techfiles_update on storage.objects for update to authenticated using (bucket_id = 'techfiles') with check (bucket_id = 'techfiles');
create policy techfiles_delete on storage.objects for delete to authenticated using (bucket_id = 'techfiles');

-- The sign-up trigger is harmless to keep (the client no longer inserts
-- the pending row itself), so it is left in place.

commit;
