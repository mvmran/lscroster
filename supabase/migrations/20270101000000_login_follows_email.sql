-- A login follows the person's email.
--
-- An admin could edit the email of someone who signs in, and only people.email
-- changed: roster emails went to the new address while signing in, and a
-- password reset, still used the old one. Nobody was told.
--
-- change_person_email() moves both in one transaction. The old login goes, and
-- the account-access Edge Function invites the new address to set a password:
-- that proves the new inbox, and ends any session or password left behind. The
-- trigger refuses every other write that would leave the two apart, including
-- an app still open on the previous version. Re-runnable.

create or replace function public.change_person_email(p_person uuid, p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_login uuid;
  v_login_email text;
begin
  select p.auth_user_id into v_login
  from public.people p where p.id = p_person
  for update;
  if not found then
    raise exception 'person_not_found';
  end if;

  select u.email into v_login_email from auth.users u where u.id = v_login;

  -- Someone else's login (or one left without a person) on this address would
  -- make the new invitation fail when it is accepted.
  if exists (
    select 1 from auth.users u
    where lower(u.email) = lower(p_email) and u.id is distinct from v_login
  ) then
    raise exception 'login_email_taken';
  end if;

  -- The login already uses this address: only the record was out of step.
  if lower(v_login_email) = lower(p_email) then
    v_login_email := null;
  elsif v_login is not null then
    delete from auth.users where id = v_login;
  end if;

  update public.people set email = p_email where id = p_person;

  -- The address that can no longer sign in, or null if no login was removed.
  return v_login_email;
end;
$$;

comment on function public.change_person_email(uuid, text) is
  'Changes a person''s email and removes the login on the old one. Service role only: the account-access Edge Function checks the caller is an admin.';

revoke all on function public.change_person_email(uuid, text)
  from public, anon, authenticated;
grant execute on function public.change_person_email(uuid, text) to service_role;

create or replace function public.keep_email_with_login()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from auth.users u
    where u.id = new.auth_user_id
      and lower(u.email) is distinct from lower(new.email)
  ) then
    raise exception
      'This person signs in with their email, so the two have to change together. Reload the page and try again.';
  end if;
  return new;
end;
$$;

drop trigger if exists people_email_keeps_login on public.people;
create trigger people_email_keeps_login
  before update of email on public.people
  for each row
  when (new.email is distinct from old.email and new.auth_user_id is not null)
  execute function public.keep_email_with_login();
