-- A plan's files are readable by whoever can see the plan. Re-runnable.
--
-- The `plan-attachments` bucket's view policy (20260612032949) asked only for a
-- sign-in, while `plan_attachments` rows follow the plan's visibility. So anyone
-- signed in could list the bucket and open a draft plan's files.
--
-- The migration role can create storage policies but not alter or drop them
-- (0045), so that policy stays and a restrictive one narrows it, as 0062 did for
-- deletes. The subquery runs as the caller, so `plan_attachments`' own RLS
-- decides which files they see and the two can't drift apart.
--
-- `can_see_all_plans()` is beside it for files no row names: storage deletes only
-- what the caller can also read, and the app removes a deleted plan's files after
-- its rows have gone. Everyone who may delete plans or attach files passes it.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'Plan attachment files follow plan visibility'
  ) then
    create policy "Plan attachment files follow plan visibility"
      on storage.objects as restrictive for select
      to authenticated
      using (
        bucket_id <> 'plan-attachments'
        or public.can_see_all_plans()
        or exists (
          select 1 from public.plan_attachments a
          where a.storage_path = objects.name
        )
      );
  end if;
end $$;
