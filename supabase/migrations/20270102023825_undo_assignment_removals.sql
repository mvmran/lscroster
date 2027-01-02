-- Undo for people taken off a plan (batch 2 of 3).
--
-- The removal happens at once, for everyone. What waits is the cancellation
-- email: the row that was removed is kept here until the Undo message closes
-- (about 10 seconds), and only then is the person emailed. The browser says when
-- it has closed (cancel-assignment); a job every minute picks up the ones whose
-- browser never did, and tries again after a send that failed.
--
-- An email is claimed before it is sent, so an Undo and a send can't both win.

create table if not exists public.assignment_removals (
  id             uuid primary key default gen_random_uuid(),
  person_id      uuid not null references public.people (id) on delete cascade,
  -- No foreign keys: the plan, team or position may be deleted before the email
  -- has gone, and the person still has to be told.
  plan_id        uuid not null,
  team_id        uuid not null,
  position_id    uuid not null,
  plan_date      date not null,
  -- The names and times the email gives, for the same reason.
  details        jsonb not null,
  -- The whole row, to put back as it was: answer, token and all.
  assignment     jsonb not null,
  -- The row that took the place, for a Replace, as it was then: Undo takes it off
  -- again, unless that person has been asked since.
  replacement    jsonb,
  -- They knew they were on, so they are told they're off.
  notify         boolean not null,
  -- When the job may take it. Longer than a message can be held open (40 s).
  due_at         timestamptz not null default now() + interval '60 seconds',
  attempts       integer not null default 0,
  claimed_at     timestamptz,
  finished_at    timestamptz,
  emailed        boolean not null default false,
  restored       boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists assignment_removals_due_idx
  on public.assignment_removals (due_at) where finished_at is null;
create index if not exists assignment_removals_slot_idx
  on public.assignment_removals (plan_id, position_id, person_id) where finished_at is null;

drop trigger if exists assignment_removals_set_updated_at on public.assignment_removals;
create trigger assignment_removals_set_updated_at
  before update on public.assignment_removals
  for each row execute function public.set_updated_at();

-- No policies: the functions below are the only way in. It holds tokens, and a
-- row written by hand would email someone.
alter table public.assignment_removals enable row level security;
revoke all on public.assignment_removals from anon, authenticated;
grant select, insert, update, delete on public.assignment_removals to service_role;

-- Who a person's roster email would greet, or null when none would go: the same
-- tests as the Edge Function's (isEmailableActive, prefAllows, resolveRecipient).
-- For the line in the message only; the function decides again when it sends.
create or replace function public.roster_email_recipient(p_person_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
      when p.email is not null then p.first_name
      when m.email is not null and m.status = 'active'
        and (m.auth_user_id is not null
          or (m.managed_by_person_id is not null and m.managed_accepted_at is not null))
        then m.first_name
    end
  from public.people p
  left join public.people m on m.id = p.managed_by_person_id
  left join public.person_email_prefs e on e.person_id = p.id
  where p.id = p_person_id
    and p.status = 'active'
    and (p.auth_user_id is not null
      or (p.managed_by_person_id is not null and p.managed_accepted_at is not null))
    and coalesce(e.roster_emails, true);
$$;

-- Moves one assignment to the waiting list. Callers have checked who is asking.
create or replace function public.take_assignment_off(
  p_assignment public.plan_assignments,
  p_replacement public.plan_assignments default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id     uuid;
  v_asked  boolean;
  v_notify boolean;
  v_date   date;
  v_details jsonb;
begin
  v_asked := p_assignment.status = 'confirmed'
    or (p_assignment.status = 'pending' and p_assignment.notified_at is not null);
  -- Nobody needs telling about a service that has been.
  select p.date, v_asked and p.date >= public.audit_church_today(),
      jsonb_build_object(
        'planTitle', p.title,
        'startTime', coalesce(p.start_time, st.default_start_time),
        'serviceType', st.name,
        'team', (select name from public.teams where id = p_assignment.team_id),
        'position', (select name from public.positions where id = p_assignment.position_id),
        'times', (select coalesce(jsonb_agg(jsonb_build_object(
            'label', t.label, 'start_time', t.start_time) order by t.start_time), '[]')
          from public.plan_times t where t.plan_id = p.id))
    into v_date, v_notify, v_details
    from public.plans p join public.service_types st on st.id = p.service_type_id
    where p.id = p_assignment.plan_id;

  delete from public.plan_assignments where id = p_assignment.id;
  insert into public.assignment_removals
      (plan_id, person_id, team_id, position_id, plan_date, details, assignment,
       replacement, notify)
    values (p_assignment.plan_id, p_assignment.person_id, p_assignment.team_id,
      p_assignment.position_id, v_date, v_details, to_jsonb(p_assignment),
      case when p_replacement.id is not null then to_jsonb(p_replacement) end, v_notify)
    returning id into v_id;
  return jsonb_build_object(
    'id', v_id,
    'asked', v_asked,
    'emails', case when v_notify
      then public.roster_email_recipient(p_assignment.person_id) end);
end;
$$;

-- Takes people off, all or none. `p_unsent_only` leaves out anyone who has been
-- asked since the screen was drawn. Returns one entry per person taken off.
create or replace function public.remove_assignments(
  p_ids uuid[],
  p_unsent_only boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.plan_assignments;
  v_out jsonb := '[]'::jsonb;
begin
  for v_row in
    select * from public.plan_assignments where id = any (p_ids) order by id for update
  loop
    if not public.can_schedule_team(v_row.team_id) then
      raise exception 'You can’t schedule this team.';
    end if;
    continue when p_unsent_only
      and (v_row.status <> 'pending' or v_row.notified_at is not null);
    v_out := v_out || public.take_assignment_off(v_row);
  end loop;
  return v_out;
end;
$$;

-- Puts someone else in a person's place.
create or replace function public.replace_assignment(p_id uuid, p_person_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.plan_assignments;
  v_new public.plan_assignments;
begin
  select * into v_row from public.plan_assignments where id = p_id for update;
  if not found then
    raise exception 'They’re already off this plan. Reload the page.';
  end if;
  if not public.can_schedule_team(v_row.team_id) then
    raise exception 'You can’t schedule this team.';
  end if;
  begin
    insert into public.plan_assignments (plan_id, person_id, team_id, position_id)
      values (v_row.plan_id, p_person_id, v_row.team_id, v_row.position_id)
      returning * into v_new;
  exception when unique_violation then
    raise exception 'Already scheduled in this position.';
  end;
  return public.take_assignment_off(v_row, v_new);
end;
$$;

-- Undo: puts them back as they were, all or none.
create or replace function public.restore_assignments(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_removal public.assignment_removals;
  v_new     public.plan_assignments;
  v_name    text;
  v_other   text;
  v_type    text;
  v_label   text;
  v_found   integer := 0;
begin
  for v_removal in
    select * from public.assignment_removals where id = any (p_ids) order by id for update
  loop
    v_found := v_found + 1;
    if not public.can_schedule_team(v_removal.team_id) then
      raise exception 'You can’t schedule this team.';
    end if;
    -- An earlier try got through without its answer, or they were added again.
    continue when v_removal.restored;
    select nullif(trim(first_name || ' ' || last_name), '') into v_name
      from public.people where id = v_removal.person_id;
    if v_removal.emailed
       or (v_removal.claimed_at is not null and v_removal.finished_at is null) then
      raise exception '% has already been told. Add them again to ask them back.', v_name;
    end if;

    if v_removal.replacement is not null then
      select nullif(trim(first_name || ' ' || last_name), '') into v_other
        from public.people where id = (v_removal.replacement ->> 'person_id')::uuid;
      select * into v_new from public.plan_assignments
        where id = (v_removal.replacement ->> 'id')::uuid for update;
      if found then
        if v_new.status::text is distinct from v_removal.replacement ->> 'status'
           or v_new.notified_at is distinct from
             (v_removal.replacement ->> 'notified_at')::timestamptz then
          raise exception '% has been asked since. Remove them instead.', v_other;
        end if;
        -- Someone asked before the Replace had just been taken off here themselves:
        -- off again, they are still to be told.
        if v_new.status = 'confirmed' or v_new.notified_at is not null then
          perform public.take_assignment_off(v_new);
        else
          delete from public.plan_assignments where id = v_new.id;
        end if;
      else
        -- Gone again already. Replaced in turn: that has to be undone first, or
        -- both would be on. Simply taken off: their own Undo has nothing to put back.
        if exists (select 1 from public.assignment_removals r
            where r.assignment ->> 'id' = v_removal.replacement ->> 'id'
              and not r.restored and r.replacement is not null) then
          raise exception '% has been replaced since. Undo that first.', v_other
            using errcode = 'LS001';
        end if;
        update public.assignment_removals r
          set finished_at = now(), restored = true
          where r.assignment ->> 'id' = v_removal.replacement ->> 'id'
            and r.finished_at is null and not r.notify;
      end if;
    end if;

    update public.assignment_removals
      set finished_at = now(), restored = true where id = v_removal.id;
    begin
      insert into public.plan_assignments
        select (jsonb_populate_record(null::public.plan_assignments, v_removal.assignment)).*
        on conflict do nothing;
    exception when foreign_key_violation then
      raise exception 'The plan, team or position has since been deleted.';
    end;

    -- Taking someone off a past plan is in the audit log (0059), so this is too.
    if v_removal.plan_date < public.audit_church_today() then
      v_type := v_removal.details ->> 'serviceType';
      v_label := public.audit_plan_label(v_removal.plan_date, v_type);
      perform public.audit_record(
        'plan.assignment_restore', v_removal.person_id, v_name,
        coalesce(v_name, 'Someone') || ' put back on the past ' || v_label
          || ' plan (undo)',
        jsonb_build_object('plan_id', v_removal.plan_id, 'date', v_removal.plan_date,
          'service_type', v_type));
    end if;
  end loop;
  if v_found = 0 then
    raise exception 'It’s too late to put this back. Add them again instead.';
  end if;
end;
$$;

-- Adding someone back to the place they were just taken from is an Undo by hand:
-- they keep their answer and their link, and no email goes. Someone who had
-- declined is asked afresh.
create or replace function public.readd_removed_assignment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_removal public.assignment_removals;
begin
  select * into v_removal from public.assignment_removals
    where plan_id = new.plan_id and position_id = new.position_id
      and person_id = new.person_id and finished_at is null and claimed_at is null
    order by created_at desc limit 1
    for update skip locked;
  if not found then return new; end if;
  update public.assignment_removals
    set finished_at = now(), restored = true where id = v_removal.id;
  if v_removal.assignment ->> 'status' = 'declined' then return new; end if;
  return jsonb_populate_record(new, v_removal.assignment);
end;
$$;

drop trigger if exists plan_assignments_readd_removed on public.plan_assignments;
create trigger plan_assignments_readd_removed
  before insert on public.plan_assignments
  for each row execute function public.readd_removed_assignment();

-- Takes the ones to email now: those named (their message has closed), or with no
-- names those that are due. A claim ten minutes old is from a run that died.
create or replace function public.claim_assignment_removals(p_ids uuid[] default null)
returns setof public.assignment_removals
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Nobody to tell: never asked, the service has been, or they are back on.
  -- Checked before every try, a dead run's included.
  update public.assignment_removals r
    set finished_at = now()
    where r.finished_at is null
      and (r.claimed_at is null or r.claimed_at < now() - interval '10 minutes')
      and (r.id = any (p_ids) or (p_ids is null and r.due_at <= now()))
      and (not r.notify
        or r.plan_date < public.audit_church_today()
        or exists (select 1 from public.plan_assignments a
          where a.plan_id = r.plan_id and a.position_id = r.position_id
            and a.person_id = r.person_id));
  return query
    update public.assignment_removals r
      set claimed_at = now(), attempts = r.attempts + 1
      where r.id in (
        select d.id from public.assignment_removals d
          where d.finished_at is null
            and (d.claimed_at is null or d.claimed_at < now() - interval '10 minutes')
            and (d.id = any (p_ids) or (p_ids is null and d.due_at <= now()))
          order by d.due_at limit 50
          for update skip locked)
      returning r.*;
end;
$$;

-- A request or nudge that failed puts its row back as it was before the send. Taken
-- off the plan meanwhile, that row is here: unasked, they aren't told either.
create or replace function public.correct_removed_assignment(p_id uuid, p_values jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  update public.assignment_removals r
    set assignment = r.assignment || p_values,
        notify = r.notify and (r.assignment ->> 'status' = 'confirmed'
          or (r.assignment || p_values) ->> 'notified_at' is not null)
    where r.assignment ->> 'id' = p_id::text and r.finished_at is null;
$$;

-- The job. Calls the reminders function only when an email is due, with the Vault
-- secrets the hourly job already uses.
create or replace function public.run_assignment_removals()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.assignment_removals r
    set finished_at = now()
    where r.finished_at is null and r.due_at <= now()
      and (r.claimed_at is null or r.claimed_at < now() - interval '10 minutes')
      and (not r.notify or r.plan_date < public.audit_church_today());
  delete from public.assignment_removals where finished_at < now() - interval '1 day';
  -- A run a minute would fill the job history.
  if extract(minute from now()) = 0 then
    delete from cron.job_run_details d using cron.job j
      where j.jobid = d.jobid and j.jobname = 'lscroster-assignment-removals'
        and d.end_time < now() - interval '2 days';
  end if;

  if exists (select 1 from public.assignment_removals
    where finished_at is null and due_at <= now()
      and (claimed_at is null or claimed_at < now() - interval '10 minutes')) then
    perform net.http_post(
      url := s.url,
      headers := jsonb_build_object(
        'Content-Type', 'application/json', 'x-cron-secret', s.secret),
      body := '{"only":"removals"}'::jsonb)
    from (
      select
        (select decrypted_secret from vault.decrypted_secrets
          where name = 'reminders_function_url') as url,
        (select decrypted_secret from vault.decrypted_secrets
          where name = 'reminders_cron_secret') as secret
    ) s
    where s.url is not null and s.secret is not null;
  end if;
end;
$$;

revoke execute on function public.roster_email_recipient(uuid) from public, anon, authenticated;
revoke execute on function public.correct_removed_assignment(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.correct_removed_assignment(uuid, jsonb) to service_role;
revoke execute on function public.take_assignment_off(public.plan_assignments, public.plan_assignments)
  from public, anon, authenticated;
revoke execute on function public.readd_removed_assignment() from public, anon, authenticated;
revoke execute on function public.claim_assignment_removals(uuid[]) from public, anon, authenticated;
revoke execute on function public.run_assignment_removals() from public, anon, authenticated;
revoke execute on function public.remove_assignments(uuid[], boolean) from public, anon;
revoke execute on function public.replace_assignment(uuid, uuid) from public, anon;
revoke execute on function public.restore_assignments(uuid[]) from public, anon;
grant execute on function public.claim_assignment_removals(uuid[]) to service_role;
grant execute on function public.remove_assignments(uuid[], boolean) to authenticated, service_role;
grant execute on function public.replace_assignment(uuid, uuid) to authenticated, service_role;
grant execute on function public.restore_assignments(uuid[]) to authenticated, service_role;

select cron.schedule(
  'lscroster-assignment-removals', '* * * * *', 'select public.run_assignment_removals()');
