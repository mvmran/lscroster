-- Additional email addresses on a person.
--
-- Emails about rosters and plans go to these as well as the person's own
-- address (or their managing member's, when they have none). They never sign
-- anyone in, so nothing stops one being someone else's login, or being on
-- several people: families share inboxes. Invitations and password resets
-- still go to people.email alone.
--
-- The person, their managing member (issue #89) and admins edit them, through
-- the update policies already on people; protect_people_columns guards only the
-- admin-only columns, and this isn't one. Re-runnable.

alter table public.people
  add column if not exists additional_emails text[] not null default '{}';

comment on column public.people.additional_emails is
  'Extra addresses for this person''s emails. Not for signing in. Masked like email: clients read it through people_directory.';

-- Keep the list clean whoever writes it: trimmed, no blanks or repeats, and not
-- the person's own email. The pattern is the one the app's form uses (Zod's
-- email): one address Resend can't parse would fail the send it is part of.
create or replace function public.tidy_additional_emails()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_bad text;
begin
  select coalesce(array_agg(s.address order by s.ord), '{}')
  into new.additional_emails
  from (
    select distinct on (lower(btrim(t.address))) btrim(t.address) as address, t.ord
    from unnest(new.additional_emails) with ordinality as t(address, ord)
    where btrim(t.address) <> ''
      and lower(btrim(t.address)) is distinct from lower(btrim(new.email))
    order by lower(btrim(t.address)), t.ord
  ) s;

  if cardinality(new.additional_emails) > 5 then
    raise exception 'A person can have up to 5 additional email addresses.';
  end if;

  select e into v_bad
  from unnest(new.additional_emails) e
  where length(e) > 254
    or e !~ '^(?!\.)(?!.*\.\.)[A-Za-z0-9_''+.-]*[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$'
  limit 1;
  if v_bad is not null then
    raise exception '% is not a valid email address.', left(v_bad, 100);
  end if;

  return new;
end;
$$;

drop trigger if exists people_tidy_additional_emails on public.people;
create trigger people_tidy_additional_emails
  before insert or update of email, additional_emails on public.people
  for each row execute function public.tidy_additional_emails();

-- No select grant on the column: people has column-level grants, so it is
-- unreadable there by default. The view masks it with the other contact
-- details. Otherwise unchanged; create or replace keeps the view's grants.
create or replace view public.people_directory as
  select
    p.id,
    p.first_name,
    p.last_name,
    p.role,
    p.status,
    p.photo_url,
    case when public.is_admin_or_coordinator() then p.notes else null end as notes,
    p.auth_user_id,
    p.managed_by_person_id,
    p.managed_accepted_at,
    p.has_email,
    p.created_at,
    p.updated_at,
    case when public.can_view_contact(p.id) then p.email else null end as email,
    case when public.can_view_contact(p.id) then p.phone else null end as phone,
    case when public.can_view_contact(p.id) then p.birthday else null end as birthday,
    p.sex,
    case when public.can_view_contact(p.id) then p.additional_emails else '{}' end
      as additional_emails
  from public.people p
  where
    p.status = 'active'
    or public.is_admin_or_coordinator()
    or p.auth_user_id = (select auth.uid())
    or public.manages_person(p.id);
