-- ============================================================
--  Security lockdown: PRE-FLIGHT + POST-CHECK queries
-- ------------------------------------------------------------
--  Every query here is READ-ONLY. Run them ONE AT A TIME in the
--  Supabase SQL Editor (highlight a block, then Run), because the
--  editor only shows the result of the last statement.
-- ============================================================


-- ---------- A. Who would lose access? (run BEFORE the migration) ----------
-- Everyone listed here can sign in today but will see an EMPTY app after
-- the lockdown, because they have no active row in public.users with the
-- same email. Fix their row (status = 'active', correct email) first, or
-- accept that they lose access (e.g. old test accounts).
select a.email as signs_in_as,
       p.email as portal_row_email,
       coalesce(p.status, '(no portal row)') as portal_status,
       a.last_sign_in_at
  from auth.users a
  left join public.users p on lower(p.email) = lower(a.email)
 where p.email is null or p.status is distinct from 'active'
 order by a.last_sign_in_at desc nulls last;


-- ---------- B. Is there at least one active admin? (run BEFORE) ----------
-- Must return at least one row, and one of them must be YOU (with the
-- email you actually sign in with). Admins approve users and edit roles.
select "email", "firstName", "lastName", "position"
  from public.users
 where "status" = 'active' and "admin" = true;


-- ---------- C. Duplicate emails (run BEFORE) ----------
-- Should return no rows. Two rows differing only by case confuse the
-- role checks; delete or merge the extra one.
select lower("email") as email, count(*)
  from public.users
 group by lower("email")
having count(*) > 1;


-- ---------- D. Back up the current policies (run BEFORE) ----------
-- Produces one CREATE POLICY statement per existing policy. Copy the whole
-- result column into a text file and keep it: together with the "drop
-- everything" loop in docs/security-lockdown-rollback.sql it restores the
-- database EXACTLY as it is today.
select format(
         'create policy %I on %I.%I as %s for %s to %s%s%s;',
         policyname, schemaname, tablename, permissive, cmd,
         array_to_string(roles, ', '),
         case when qual       is not null then ' using (' || qual || ')' else '' end,
         case when with_check is not null then ' with check (' || with_check || ')' else '' end
       ) as restore_statement
  from pg_policies
 where schemaname in ('public', 'storage')
 order by schemaname, tablename, policyname;


-- ---------- E. Simulate a user (run AFTER the migration) ----------
-- Pretends to be the given email and counts rows the way the app would see
-- them. It's one self-contained, read-only statement: it ENDS WITH AN ERROR
-- ON PURPOSE - the error message IS the result, and the error guarantees
-- nothing is kept. Edit the email on the first line and run the whole block.
-- Try an admin email, a non-admin tech's email, and a made-up email
-- (the made-up one should show 0 everywhere and is_active=false).
do $$
declare
  who text := 'PUT-EMAIL-HERE';
  res text;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('email', who, 'role', 'authenticated')::text, true);
  select format('users=%s inventory=%s advancing=%s bookings=%s availability=%s is_active=%s is_admin=%s',
           (select count(*) from public.users),
           (select count(*) from public.inventory),
           (select count(*) from public.advancing),
           (select count(*) from public.bookings),
           (select count(*) from public.availability),
           public.is_active_user(), public.is_admin())
    into res;
  raise exception 'RESULT for %: %', who, res;
end $$;
