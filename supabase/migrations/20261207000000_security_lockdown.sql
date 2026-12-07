-- ============================================================
--  Rich Mix Tech Portal :: security lockdown (2026-12-07)
-- ------------------------------------------------------------
--  Replaces every permissive "using (true)" / anon policy with
--  rules that only let APPROVED (status = 'active') portal users
--  in. Before this, anonymous callers could read and write
--  several tables, and anyone who signed up was immediately
--  "authenticated" with full access.
--
--  After this migration:
--    * anon (no login)        -> no rows, no writes, anywhere
--    * signed up, pending     -> can see only their own users row
--    * active user            -> read/write operational tables
--    * users table writes     -> admins only (+ self-insert of a
--                                pending request row)
--    * training sign-offs     -> trainers only, never their own
--    * techfiles bucket       -> upload/replace/delete/list for
--                                active users only (public URLs
--                                already stored on records keep
--                                working; see docs/SECURITY.md)
--
--  Safe to re-run. Rollback: docs/security-lockdown-rollback.sql
--  Also do the dashboard steps in docs/SECURITY.md (email
--  confirmation) - SQL cannot change those settings.
-- ============================================================

begin;

-- If a table is busy, give up after 5s instead of queueing - a queued
-- schema lock would make every app request wait behind it. If this
-- times out nothing is changed; just run the file again.
set local lock_timeout = '5s';

-- ---------- Role helpers ----------
-- SECURITY DEFINER so they can read public.users without being
-- blocked by the users-table policies below (no recursion).

create or replace function public.is_active_user() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.users
     where lower("email") = lower(coalesce(auth.jwt() ->> 'email', ''))
       and "status" = 'active'
  );
$$;

create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce((select "admin" from public.users
     where lower("email") = lower(coalesce(auth.jwt() ->> 'email', '')) and "status" = 'active' limit 1), false);
$$;

create or replace function public.is_trainer() returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce((select "trainer" from public.users
     where lower("email") = lower(coalesce(auth.jwt() ->> 'email', '')) and "status" = 'active' limit 1), false);
$$;

create or replace function public.current_portal_user_id() returns text
  language sql stable security definer set search_path = public as $$
  select "id" from public.users
   where lower("email") = lower(coalesce(auth.jwt() ->> 'email', '')) and "status" = 'active'
   limit 1;
$$;

revoke all on function public.is_active_user()          from public, anon;
revoke all on function public.is_admin()                from public, anon;
revoke all on function public.is_trainer()              from public, anon;
revoke all on function public.current_portal_user_id()  from public, anon;
grant execute on function public.is_active_user()         to authenticated;
grant execute on function public.is_admin()               to authenticated;
grant execute on function public.is_trainer()             to authenticated;
grant execute on function public.current_portal_user_id() to authenticated;

-- ---------- Drop every existing policy in public ----------
-- The live database has drifted from docs/*.sql (e.g. `reports`
-- was anon-readable), so drop whatever is there rather than
-- guessing names.
do $$
declare r record;
begin
  for r in select tablename, policyname from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- ---------- Default rule for every table: active users only ----------
do $$
declare r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', r.tablename);
    if r.tablename not in ('users', 'signoffs') then
      execute format(
        'create policy active_users_all on public.%I for all to authenticated
           using (public.is_active_user()) with check (public.is_active_user())',
        r.tablename);
    end if;
  end loop;
end $$;

-- ---------- users ----------
-- Read: active users see the team; anyone signed in sees their own
-- row (the client needs it to tell a pending user they're pending).
create policy users_select on public.users for select to authenticated
  using (
    public.is_active_user()
    or lower("email") = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

-- Insert: admins add people; a signed-in user may only create their
-- OWN request row, and only as pending with no roles.
create policy users_insert on public.users for insert to authenticated
  with check (
    public.is_admin()
    or (
      lower("email") = lower(coalesce(auth.jwt() ->> 'email', ''))
      and "status" = 'pending'
      and coalesce("admin", false) = false
      and coalesce("trainer", false) = false
    )
  );

create policy users_update on public.users for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy users_delete on public.users for delete to authenticated
  using (public.is_admin());

-- ---------- signoffs ----------
create policy signoffs_select on public.signoffs for select to authenticated
  using (public.is_active_user());

create policy signoffs_insert on public.signoffs for insert to authenticated
  with check (public.is_trainer() and "userId" is distinct from public.current_portal_user_id());

create policy signoffs_update on public.signoffs for update to authenticated
  using (public.is_trainer() and "userId" is distinct from public.current_portal_user_id())
  with check (public.is_trainer() and "userId" is distinct from public.current_portal_user_id());

create policy signoffs_delete on public.signoffs for delete to authenticated
  using (public.is_admin());

-- ---------- Access requests are created server-side ----------
-- With email confirmation on, a new sign-up has no session yet, so
-- the client can't insert its own pending row. This trigger does it
-- from the sign-up metadata. It never overrides an existing row
-- (e.g. one an admin pre-created), and never blocks sign-up.
create or replace function public.handle_new_auth_user() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.email is not null
       and not exists (select 1 from public.users where lower("email") = lower(new.email)) then
      insert into public.users ("id", "firstName", "lastName", "email", "position", "status", "admin", "trainer")
      values (
        'user-' || replace(new.id::text, '-', ''),
        left(coalesce(new.raw_user_meta_data ->> 'firstName', ''), 100),
        left(coalesce(new.raw_user_meta_data ->> 'lastName', ''), 100),
        new.email,
        coalesce(nullif(left(new.raw_user_meta_data ->> 'position', 100), ''), 'Duty Tech'),
        'pending', false, false
      );
    end if;
  exception when others then
    raise warning 'handle_new_auth_user: % (%)', sqlerrm, sqlstate;
  end;
  return new;
end $$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------- Storage: techfiles bucket ----------
-- The bucket stays "public" for now so the public URLs already
-- saved on records keep loading (making it private needs a client
-- change to signed URLs - tracked in docs/SECURITY.md). These
-- policies stop anonymous upload/overwrite/delete and listing.
drop policy if exists "Public Access techfiles" on storage.objects;
drop policy if exists "Upload techfiles"        on storage.objects;
drop policy if exists "Update techfiles"        on storage.objects;
drop policy if exists "Delete techfiles"        on storage.objects;
drop policy if exists techfiles_select on storage.objects;
drop policy if exists techfiles_insert on storage.objects;
drop policy if exists techfiles_update on storage.objects;
drop policy if exists techfiles_delete on storage.objects;

create policy techfiles_select on storage.objects for select to authenticated
  using (bucket_id = 'techfiles' and public.is_active_user());
create policy techfiles_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'techfiles' and public.is_active_user());
create policy techfiles_update on storage.objects for update to authenticated
  using (bucket_id = 'techfiles' and public.is_active_user())
  with check (bucket_id = 'techfiles' and public.is_active_user());
create policy techfiles_delete on storage.objects for delete to authenticated
  using (bucket_id = 'techfiles' and public.is_active_user());

commit;
