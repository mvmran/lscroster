-- ============================================================================
-- Public demo site: lockdown, limits + nightly reset (docs/DEMO-SITE.md).
--
-- NEVER run this on a church's instance: demo.reset() empties every table.
-- It is not a migration for that reason. `node scripts/build-demo-site-sql.mjs`
-- puts supabase/seeds/demo-data.sql in at the marker and prints the result.
-- Safe to re-run on the demo project, e.g. after the seed changes or a release
-- adds a table.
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
  if (select count(*) from auth.users
      where email in ('demo@example.com', 'member@example.com')) < 2 then
    raise exception 'Create the demo@example.com and member@example.com logins first (docs/DEMO-SITE.md).';
  end if;
end $guard$;

-- Not an exposed API schema, so visitors can't call the reset.
create schema if not exists demo;
revoke all on schema demo from public, anon, authenticated;

-- The two shared logins, and who in the seed each one is.
create or replace function demo.logins()
returns table (email text, person_id uuid)
language sql
immutable
set search_path = ''
as $$
  values
    -- Ava, coordinator
    ('demo@example.com', '0de00001-0000-4000-8000-000000000001'::uuid),
    -- Grace, member
    ('member@example.com', '0de00001-0000-4000-8000-000000000003'::uuid);
$$;

-- Visitors share these logins, so nobody may change one for the rest.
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
    raise exception 'The demo logins cannot be changed';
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
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'Demo site removes no files'
  ) then
    create policy "Demo site removes no files"
      on storage.objects as restrictive for delete
      to anon, authenticated
      using (false);
  end if;
end $policies$;

-- The notice board is on everyone's Home, so visitors can't post links there or
-- take the manual down. (Nobody can edit a notice: the app has no such policy.)
drop policy if exists "Demo visitors add no notices" on public.notices;
create policy "Demo visitors add no notices"
  on public.notices as restrictive for insert
  to anon, authenticated
  with check (false);
drop policy if exists "Demo visitors remove no notices" on public.notices;
create policy "Demo visitors remove no notices"
  on public.notices as restrictive for delete
  to anon, authenticated
  using (false);

-- Links other visitors could click. Only these are allowed: the reset puts them
-- on the songs' default arrangements, and the app copies a song's link onto a
-- plan. Everything else a visitor types shows as plain text.
create or replace function demo.song_links()
returns table (song_id uuid, url text)
language sql
immutable
set search_path = ''
as $$
  values
    -- Amazing Grace
    ('0de00005-0000-4000-8000-000000000001'::uuid,
     'https://www.youtube.com/watch?v=o9IMdDzoaws'),
    -- Be Thou My Vision
    ('0de00005-0000-4000-8000-000000000002'::uuid,
     'https://www.youtube.com/watch?v=ihJAJA4ibEs');
$$;

create or replace function demo.refuse_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
begin
  if exists (
    select 1
    from (
      select v_row ->> 'reference_url' as url
      union all
      select jsonb_array_elements_text(
        coalesce(nullif(v_row -> 'reference_urls', 'null'::jsonb), '[]'::jsonb))
    ) l
    where l.url is not null
      and l.url not in (select s.url from demo.song_links() s)
  ) then
    raise exception 'Links are turned off on the demo.';
  end if;
  return new;
end;
$$;

do $links$
declare
  t text;
begin
  foreach t in array array['song_arrangements', 'plan_items', 'plan_template_items']
  loop
    execute format('drop trigger if exists demo_refuse_links on public.%I', t);
    execute format(
      'create trigger demo_refuse_links before insert or update on public.%I '
      'for each row execute function demo.refuse_links()', t);
  end loop;
end $links$;

-- Limits, so visitors can't fill the free tier between resets. Triggers, because
-- the API is as open to a visitor as the app is. They are security definer: a
-- count under the visitor's own RLS would miss rows. demo.reset() skips them,
-- or a full demo would block its own reset.
create or replace function demo.over_size()
returns boolean
language sql
stable
set search_path = ''
as $$
  select pg_database_size(current_database()) > 100 * 1024 * 1024;
$$;

create or replace function demo.limit_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('demo.resetting', true) = 'on' then
    return new;
  end if;
  if octet_length(new::text) > 100000 then
    raise exception 'Demo limit: that entry is too long.';
  end if;
  return new;
end;
$$;

-- TG_ARGV[0] is the table's row cap.
create or replace function demo.limit_table()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows bigint;
begin
  if current_setting('demo.resetting', true) = 'on' then
    return null;
  end if;
  if tg_op = 'INSERT' then
    execute format('select count(*) from %I.%I', tg_table_schema, tg_table_name)
      into v_rows;
    if v_rows > tg_argv[0]::bigint then
      raise exception 'Demo limit reached: at most % here. Delete some, or come back after the overnight reset.', tg_argv[0];
    end if;
  end if;
  -- An update nested in another trigger is a delete clearing a reference
  -- (on delete set null), and deleting always works.
  if (tg_op = 'INSERT' or pg_trigger_depth() = 1) and demo.over_size() then
    raise exception 'The demo is full. Come back after the overnight reset.';
  end if;
  return null;
end;
$$;

-- The logs have no limits: visitors can't write to them directly, and a full
-- log would block the ordinary edits and deletes it records.
do $limits$
declare
  t record;
begin
  for t in
    select c.relname, case c.relname
        when 'people' then 400
        when 'teams' then 400
        when 'songs' then 200
        when 'song_arrangements' then 400
        when 'plans' then 200
        else 5000
      end as cap
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p')
      and c.relname not in ('audit_log', 'email_log', 'projection_api_requests')
  loop
    execute format('drop trigger if exists demo_limit_entry on public.%I', t.relname);
    execute format(
      'create trigger demo_limit_entry before insert or update on public.%I '
      'for each row execute function demo.limit_entry()', t.relname);
    execute format('drop trigger if exists demo_limit_table on public.%I', t.relname);
    execute format(
      'create trigger demo_limit_table after insert or update on public.%I '
      'for each statement execute function demo.limit_table(%L)', t.relname, t.cap);
  end loop;
end $limits$;

-- The seed dates its plans from current_date, so it runs on Sydney's day.
create or replace function demo.reset()
returns void
language plpgsql
security definer
set search_path = public
set timezone = 'Australia/Sydney'
as $reset$
declare
  v_logins uuid[];
  v_tables text;
begin
  -- Lifts the limits for this function's own writes.
  perform set_config('demo.resetting', 'on', true);

  select array_agg(u.id) into v_logins
  from auth.users u join demo.logins() l on l.email = u.email;
  if cardinality(v_logins) is distinct from (select count(*)::int from demo.logins()) then
    raise exception 'A demo login is missing (docs/DEMO-SITE.md).';
  end if;

  select string_agg(format('public.%I', c.relname), ', ') into v_tables
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p');
  execute 'truncate table ' || v_tables;

  insert into public.church_settings (name, timezone)
  values ('Demo Church', 'Australia/Sydney');

  -- @@DEMO_DATA@@

  update public.people p
  set auth_user_id = u.id, email = u.email
  from demo.logins() l join auth.users u on u.email = l.email
  where p.id = l.person_id;

  -- Grace is on Worship in the seed, and plays this coming Sunday. Hospitality
  -- as well, with a request to answer for the Sunday after, and a look at the
  -- Media roster. Here, not in the seed: other churches load that one.
  insert into public.team_members (id, team_id, person_id)
  values ('0de00007-0000-4000-8000-000000000303',
          '0de00002-0000-4000-8000-000000000003',
          '0de00001-0000-4000-8000-000000000003');
  insert into public.team_member_positions (team_member_id, position_id, proficiency)
  values ('0de00007-0000-4000-8000-000000000303',
          '0de00003-0000-4000-8000-00000000000c', 'qualified');
  -- notified_at: a request shows only once it has been sent.
  insert into public.plan_assignments
    (id, plan_id, person_id, team_id, position_id, status, notified_at)
  values ('0de0000a-0000-4000-8000-000000000304',
          '0de00006-0000-4000-8000-000000000003',
          '0de00001-0000-4000-8000-000000000003',
          '0de00002-0000-4000-8000-000000000003',
          '0de00003-0000-4000-8000-00000000000c', 'pending', now());
  insert into public.team_grants (team_id, person_id, access)
  values ('0de00002-0000-4000-8000-000000000002',
          '0de00001-0000-4000-8000-000000000003', 'viewer');

  update public.song_arrangements a
  set reference_urls = array[l.url]
  from demo.song_links() l
  join public.song_arrangement_songs sas on sas.song_id = l.song_id
  where a.id = sas.arrangement_id and a.is_default;

  -- The user manual, if its PDF has been uploaded (docs/DEMO-SITE.md). Files
  -- aren't touched by the reset, only the notice that points at this one.
  insert into public.notices (message, storage_path, file_name)
  select 'User Manual', o.name, 'LSCroster-User-Manual.pdf'
  from storage.objects o
  where o.bucket_id = 'notices' and o.name = 'user-manual.pdf';

  delete from auth.mfa_factors where user_id = any (v_logins);
  -- Every visit leaves a session behind, which counts towards the size limit.
  delete from auth.sessions
  where user_id = any (v_logins) and created_at < now() - interval '2 days';
  delete from public.audit_log;

  perform set_config('demo.resetting', 'off', true);
end;
$reset$;
revoke all on all functions in schema demo from public, anon, authenticated;

select demo.reset();

-- 17:00 UTC is 3am in Sydney (4am in daylight saving).
select cron.schedule('demo-site-reset', '0 17 * * *', 'select demo.reset()');

commit;
