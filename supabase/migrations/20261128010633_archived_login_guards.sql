-- Archived logins: two gaps in sync_signin_with_status (20261128005804).
--
-- 1. The ban only happened when status changed. Someone invited while active
--    and archived before accepting had no login to ban yet, so accepting the
--    old invitation afterwards linked a login that could sign in. Now linking a
--    login to an archived person bans it too.
-- 2. Restoring someone cleared banned_until whatever had set it, lifting a ban
--    an admin put on the login separately (Supabase dashboard). Now it clears
--    only the archive ban.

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
    update auth.users set banned_until = '9999-12-31 00:00:00+00'
    where id = new.auth_user_id;
    delete from auth.sessions where user_id = new.auth_user_id;
  elsif new.status = 'active' and old.status is distinct from 'active' then
    update auth.users set banned_until = null
    where id = new.auth_user_id
      and banned_until = '9999-12-31 00:00:00+00';
  end if;
  return new;
end;
$$;

-- Any archived person whose login got through unbanned that way. Re-runnable.
update auth.users u set banned_until = '9999-12-31 00:00:00+00'
from public.people p
where p.auth_user_id = u.id and p.status = 'inactive'
  and (u.banned_until is null or u.banned_until < now());

delete from auth.sessions s
using public.people p
where p.auth_user_id = s.user_id and p.status = 'inactive';
