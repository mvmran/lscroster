-- Archived logins: remember a ban that was already there (20261128010633 review).
--
-- Archiving overwrites banned_until with the archive marker (9999-12-31), so a
-- ban an admin had set separately (Supabase dashboard) was lost, and restoring
-- the person then cleared the login completely. archived_login_bans keeps the
-- ban the login had when it was archived; restoring puts that back.
--
-- ban_archived_logins() is the one tidy-up: every archived person's login ends
-- up with the marker (an old 'infinity' ban, no ban, or a ban that would run
-- out). The migration runs it, and scripts/restore.sh runs it after loading a
-- backup, when the people trigger hasn't fired.

create table if not exists public.archived_login_bans (
  auth_user_id uuid primary key references auth.users (id) on delete cascade,
  prior_banned_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.archived_login_bans enable row level security;
-- No policies: only the security-definer trigger and the service role touch it.
grant select, insert, update, delete on public.archived_login_bans
  to anon, authenticated, service_role;

drop trigger if exists archived_login_bans_updated_at on public.archived_login_bans;
create trigger archived_login_bans_updated_at
  before update on public.archived_login_bans
  for each row execute function public.set_updated_at();

-- Ban one login for archiving, remembering a ban it already had.
create or replace function public.ban_archived_login(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.archived_login_bans (auth_user_id, prior_banned_until)
  select u.id,
    case when u.banned_until > now()
      and u.banned_until < '9999-12-31 00:00:00+00' then u.banned_until end
  from auth.users u
  where u.id = p_user
  on conflict (auth_user_id) do nothing;

  update auth.users set banned_until = '9999-12-31 00:00:00+00'
  where id = p_user;
  delete from auth.sessions where user_id = p_user;
end;
$$;

create or replace function public.ban_archived_logins()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  update auth.users set banned_until = '9999-12-31 00:00:00+00'
  where banned_until = 'infinity';

  for r in
    select u.id
    from public.people p
    join auth.users u on u.id = p.auth_user_id
    where p.status = 'inactive'
      and u.banned_until is distinct from '9999-12-31 00:00:00+00'
  loop
    perform public.ban_archived_login(r.id);
  end loop;
end;
$$;

revoke all on function public.ban_archived_login(uuid) from public, anon, authenticated;
revoke all on function public.ban_archived_logins() from public, anon, authenticated;

create or replace function public.sync_signin_with_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.auth_user_id is null then
    return new;
  end if;
  if new.status = 'inactive'
    and (old.status is distinct from 'inactive'
      or old.auth_user_id is distinct from new.auth_user_id) then
    perform public.ban_archived_login(new.auth_user_id);
  elsif new.status = 'active' and old.status is distinct from 'active' then
    -- Lift only the archive ban, back to whatever the login had before it
    -- (null when nothing was remembered).
    update auth.users set banned_until = (
      select b.prior_banned_until from public.archived_login_bans b
      where b.auth_user_id = new.auth_user_id)
    where id = new.auth_user_id
      and banned_until = '9999-12-31 00:00:00+00';
    delete from public.archived_login_bans where auth_user_id = new.auth_user_id;
  end if;
  return new;
end;
$$;

select public.ban_archived_logins();
