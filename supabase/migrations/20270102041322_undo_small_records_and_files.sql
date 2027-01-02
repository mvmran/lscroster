-- Undo for small records, and files (batch 3 of 3).
--
-- Two things: putting back a record together with the rows that went with it, and
-- clearing out files nothing points at. Removing an attachment or a PDF notice takes
-- its row at once; the file waits for the Undo message to close, and a browser that
-- was shut first never deletes it. The hourly job (reminders) does that instead.

-- The same id, or null when that person has been deleted. Definer, because a
-- coordinator can't see someone archived, who is still there.
create or replace function public.person_if_exists(p_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.people where id = p_id;
$$;

revoke all on function public.person_if_exists(uuid) from public, anon;
grant execute on function public.person_if_exists(uuid) to authenticated, service_role;

-- Puts back a removed team member, conditional rule or plan template: the row as the
-- delete returned it, with its children inside it under their tables' names. One
-- transaction, and the caller's own RLS. Anything they used that has been deleted since
-- is left out, or left blank, just as if they had been there when it went.
create or replace function public.put_back_removed(p_table text, p_row jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid := (p_row ->> 'id')::uuid;
begin
  case p_table
  when 'team_members' then
    insert into public.team_members
      select (jsonb_populate_record(null::public.team_members, p_row)).*
      on conflict do nothing;
    -- Added again since: their positions join the membership they have now.
    select id into strict v_id from public.team_members
      where team_id = (p_row ->> 'team_id')::uuid
        and person_id = (p_row ->> 'person_id')::uuid;
    insert into public.team_member_positions
      select (jsonb_populate_record(null::public.team_member_positions,
          c || jsonb_build_object('team_member_id', v_id))).*
        from jsonb_array_elements(p_row -> 'team_member_positions') c
        -- A position deleted since has taken its members' places with it.
        join public.positions p on p.id = (c ->> 'position_id')::uuid
      on conflict do nothing;

  when 'conditional_rules' then
    insert into public.conditional_rules
      select (jsonb_populate_record(null::public.conditional_rules,
        p_row || jsonb_build_object('trigger_person_id',
          public.person_if_exists((p_row ->> 'trigger_person_id')::uuid)))).*
      on conflict (id) do nothing;
    -- Back already: an earlier try got through without its answer.
    if not found then return; end if;
    insert into public.conditional_rule_effects
      select (jsonb_populate_record(null::public.conditional_rule_effects,
          c || jsonb_build_object('required_person_id',
            public.person_if_exists((c ->> 'required_person_id')::uuid)))).*
        from jsonb_array_elements(p_row -> 'conditional_rule_effects') c
        join public.positions p on p.id = (c ->> 'target_position_id')::uuid;
    insert into public.plan_rule_mutes
      select m.* from jsonb_populate_recordset(
          null::public.plan_rule_mutes, p_row -> 'plan_rule_mutes') m
        join public.plans p on p.id = m.plan_id;

  when 'plan_templates' then
    insert into public.plan_templates
      select (jsonb_populate_record(null::public.plan_templates, p_row)).*
      on conflict (id) do nothing;
    if not found then return; end if;
    insert into public.plan_template_items
      select (jsonb_populate_record(null::public.plan_template_items,
          c || jsonb_build_object('arrangement_id', a.id))).*
        from jsonb_array_elements(p_row -> 'plan_template_items') c
        left join public.song_arrangements a on a.id = (c ->> 'arrangement_id')::uuid;
    insert into public.plan_template_times
      select * from jsonb_populate_recordset(
        null::public.plan_template_times, p_row -> 'plan_template_times');
    insert into public.plan_template_position_min_counts
      select m.* from jsonb_populate_recordset(
          null::public.plan_template_position_min_counts,
          p_row -> 'plan_template_position_min_counts') m
        join public.positions p on p.id = m.position_id;
  end case;
end;
$$;

revoke all on function public.put_back_removed(text, jsonb) from public, anon;
grant execute on function public.put_back_removed(text, jsonb) to authenticated, service_role;

-- Files seen with nothing pointing at them, and since when (`created_at`). The file's
-- own age won't do: one removed a moment ago, with its Undo still open, can be years old.
create table if not exists public.unlinked_files (
  bucket_id   text not null,
  name        text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (bucket_id, name)
);

drop trigger if exists unlinked_files_set_updated_at on public.unlinked_files;
create trigger unlinked_files_set_updated_at
  before update on public.unlinked_files
  for each row execute function public.set_updated_at();

-- No policies: only the job reads it.
alter table public.unlinked_files enable row level security;
revoke all on public.unlinked_files from anon, authenticated;
grant select, insert, update, delete on public.unlinked_files to service_role;

-- Notes what is unlinked now, forgets what isn't any more, and returns the files that
-- have been unlinked for a day. Not church-logo: it is public, and its files may be
-- linked from outside.
create or replace function public.unlinked_files_due()
returns table (bucket_id text, name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  create temp table unlinked_now on commit drop as
    select o.bucket_id, o.name from storage.objects o
      where (o.bucket_id = 'photos' and not exists (
          select 1 from public.people where photo_url = o.name))
        or (o.bucket_id = 'song-attachments' and not exists (
          select 1 from public.song_attachments where storage_path = o.name))
        or (o.bucket_id = 'plan-attachments' and not exists (
          select 1 from public.plan_attachments where storage_path = o.name))
        or (o.bucket_id = 'notices' and not exists (
          select 1 from public.notices where storage_path = o.name));
  delete from public.unlinked_files u
    where not exists (select 1 from unlinked_now n
      where n.bucket_id = u.bucket_id and n.name = u.name);
  insert into public.unlinked_files (bucket_id, name)
    select bucket_id, name from unlinked_now
    on conflict do nothing;
  drop table unlinked_now;
  return query select u.bucket_id, u.name from public.unlinked_files u
    where u.created_at < now() - interval '24 hours'
    order by u.created_at limit 200;
end;
$$;

revoke all on function public.unlinked_files_due() from public, anon, authenticated;
grant execute on function public.unlinked_files_due() to service_role;
