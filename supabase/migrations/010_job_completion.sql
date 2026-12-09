-- StudyHuman order completion: writers mark their jobs completed
-- Run after 009_job_helper_pay.sql
--
-- The client-facing progress tracker (Request received -> Payment
-- confirmed -> In progress -> Completed) needs a real way to reach
-- 'completed' (the request_status enum has had the value since
-- migration 001, but nothing could ever set it): the writer who
-- claimed a job marks it completed when the work is done.
--
-- Two things block that today, and this migration removes exactly
-- those two blocks — nothing else:
--
--   1. RLS: migration 008's only helper UPDATE policy ("Helpers can
--      claim paid unclaimed jobs") requires claimed_by IS NULL, so
--      it can never match a job the writer already claimed. The new
--      policy below matches only the claimer's own in-progress
--      jobs, and its WITH CHECK only accepts the completed result.
--
--   2. The guard trigger (002, claim carve-out added in 008): for a
--      non-owner who is not claiming, it raises 'Not permitted to
--      update this request' — which is what a claimer marking their
--      job completed would hit. The function is replaced with the
--      008 version plus ONE more narrow branch: the claimer moving
--      their own job from 'in_progress' to 'completed'. Ownership,
--      final price, creation time, assignment and the claim fields
--      are all forced unchanged on that branch, exactly as the
--      claim branch forces its fields.

-- =========================================================
-- RLS: COMPLETING A CLAIMED JOB
-- =========================================================

drop policy if exists "Helpers can complete jobs they claimed"
on public.requests;

create policy "Helpers can complete jobs they claimed"
on public.requests
for update
using (
  claimed_by = public.current_helper_id()
  and status = 'in_progress'
)
with check (
  claimed_by = public.current_helper_id()
  and status = 'completed'
);

-- =========================================================
-- GUARD TRIGGER: COMPLETION CARVE-OUT
-- (008's function, plus the completion branch)
-- =========================================================

create or replace function public.guard_request_control_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_helper uuid;
begin
  if auth.uid() is not null
     and not public.is_admin()
  then
    v_helper := public.current_helper_id();

    -- Claim branch (migration 008, unchanged): an approved helper
    -- claiming a paid, still-unclaimed request for themselves.
    if v_helper is not null
       and old.claimed_by is null
       and new.claimed_by = v_helper
       and public.is_request_paid(old.id)
    then
      new.user_id = old.user_id;
      new.final_price = old.final_price;
      new.created_at = old.created_at;
      new.helper_id = v_helper;
      if new.status <> old.status and new.status <> 'in_progress' then
        new.status = old.status;
      end if;
      new.updated_at = now();
      return new;
    end if;

    -- Completion branch (migration 010): the claimer moving their
    -- own in-progress job to 'completed'. Everything else about
    -- the row is forced unchanged.
    if v_helper is not null
       and old.claimed_by = v_helper
       and old.status = 'in_progress'
       and new.status = 'completed'
    then
      new.user_id = old.user_id;
      new.final_price = old.final_price;
      new.created_at = old.created_at;
      new.helper_id = old.helper_id;
      new.claimed_by = old.claimed_by;
      new.claimed_at = old.claimed_at;
      new.updated_at = now();
      return new;
    end if;

    if old.user_id <> auth.uid() then
      raise exception 'Not permitted to update this request';
    end if;

    new.user_id = old.user_id;
    new.helper_id = old.helper_id;
    new.final_price = old.final_price;
    new.status = old.status;
    new.created_at = old.created_at;
  end if;

  new.updated_at = now();

  return new;
end;
$$;
