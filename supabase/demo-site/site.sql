-- ============================================================================
-- Public demo site: lockdown + nightly reset (docs/DEMO-SITE.md).
--
-- NEVER run this on a church's instance: demo.reset() empties every table.
-- It is not a migration for that reason. `node scripts/build-demo-site-sql.mjs`
-- puts supabase/seeds/demo-data.sql in at the marker and prints the result.
-- Safe to re-run on the demo project, e.g. after the seed changes.
-- ============================================================================

begin;

-- Refuse a database that holds anyone who isn't demo data. Demo people have
-- ids starting 0de00.
do $guard$
begin
  if to_regnamespace('demo') is null
    and exists (select 1 from public.people where id::text not like '0de00%') then
    raise exception 'This database has real people in it. Not a demo project.';
  end if;
  if not exists (select 1 from auth.users where email = 'demo@example.com') then
    raise exception 'Create the demo@example.com login first (docs/DEMO-SITE.md).';
  end if;
end $guard$;

-- Not an exposed API schema, so visitors can't call the reset.
create schema if not exists demo;
revoke all on schema demo from public, anon, authenticated;

-- Everyone holds the same login, so nobody may change it for the rest.
create or replace function demo.protect_login()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.email is distinct from old.email
    or new.email_change is distinct from old.email_change
    or new.encrypted_password is distinct from old.encrypted_password
    or new.raw_user_meta_data is distinct from old.raw_user_meta_data then
    raise exception 'The demo login cannot be changed';
  end if;
  return new;
end;
$$;
-- The auth server's own role fires the trigger.
grant usage on schema demo to supabase_auth_admin;
grant execute on function demo.protect_login() to supabase_auth_admin;

drop trigger if exists demo_protect_login on auth.users;
create trigger demo_protect_login
  before update on auth.users
  for each row execute function demo.protect_login();

-- No uploads: a public login would otherwise be free anonymous file hosting.
do $policies$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'Demo site takes no uploads'
  ) then
    create policy "Demo site takes no uploads"
      on storage.objects as restrictive for insert
      to anon, authenticated
      with check (false);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'Demo site changes no files'
  ) then
    create policy "Demo site changes no files"
      on storage.objects as restrictive for update
      to anon, authenticated
      using (false) with check (false);
  end if;
end $policies$;

-- The seed dates its plans from current_date, so it runs on Sydney's day.
create or replace function demo.reset()
returns void
language plpgsql
security definer
set search_path = public
set timezone = 'Australia/Sydney'
as $reset$
declare
  v_login uuid;
  v_tables text;
begin
  select id into strict v_login from auth.users where email = 'demo@example.com';

  select string_agg(format('public.%I', c.relname), ', ') into v_tables
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p');
  execute 'truncate table ' || v_tables;

  insert into public.church_settings (name, timezone)
  values ('Demo Church', 'Australia/Sydney');

  -- @@DEMO_DATA@@

  update public.people
  set auth_user_id = v_login, email = 'demo@example.com'
  where id = '0de00001-0000-4000-8000-000000000001';

  delete from auth.mfa_factors where user_id = v_login;
  delete from public.audit_log;
end;
$reset$;
revoke all on function demo.reset() from public, anon, authenticated;

select demo.reset();

-- 17:00 UTC is 3am in Sydney (4am in daylight saving).
select cron.schedule('demo-site-reset', '0 17 * * *', 'select demo.reset()');

commit;
