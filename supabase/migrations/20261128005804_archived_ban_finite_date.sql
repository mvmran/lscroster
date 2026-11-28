-- Archived logins: ban with a far-future date, not 'infinity'.
--
-- 20260619100000 banned an archived person's login with banned_until =
-- 'infinity'. Postgres accepts it, but the auth server can't read an infinite
-- timestamp: signing in as that person failed with a 500 "Database error
-- querying schema" instead of "User is banned". The account was still locked
-- out, but the message was nonsense. 9999-12-31 is just as permanent and reads
-- as a normal date, so sign-in answers user_banned and the app can say why.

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
  if new.status = 'inactive' and old.status is distinct from 'inactive' then
    update auth.users set banned_until = '9999-12-31 00:00:00+00'
    where id = new.auth_user_id;
    delete from auth.sessions where user_id = new.auth_user_id;
  elsif new.status = 'active' and old.status is distinct from 'active' then
    update auth.users set banned_until = null where id = new.auth_user_id;
  end if;
  return new;
end;
$$;

-- Logins already banned the old way. Re-runnable: nothing matches a second time.
update auth.users set banned_until = '9999-12-31 00:00:00+00'
where banned_until = 'infinity';
