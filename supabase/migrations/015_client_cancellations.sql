-- StudyHuman order cancellations: free until work starts,
-- a team decision after that
-- Run after 014_revision_requests.sql
--
-- The owner's rule:
--   - A client cancels FREELY until work starts. Work starts
--     when a writer claims the order (claimed_by is set) — the
--     same line the scope freeze (013) uses.
--   - After that, cancellation is a REQUEST the admin decides:
--     the client files a cancellation_requests row, an admin
--     approves or rejects it, and approval cancels the order.
--   - Paid cancellations are refunded MANUALLY by the owner
--     from PayPal. There is no automated refund anywhere in
--     this migration or the UI, and no copy promises a refund
--     amount or timing — paid cancellations are reviewed by
--     the team (the admin panel lists cancelled paid orders
--     for exactly that check).
--
-- Three pieces:
--   1. guard_request_control_fields gains ONE owner cancel
--      branch (the function is replaced with migration 014's
--      full text plus that branch): the owner may set status
--      'cancelled' ONLY while the order is unclaimed and not
--      completed/cancelled; every other field is forced
--      unchanged. A matching narrow UPDATE policy is added
--      because migration 002's owner update policy only
--      admits 'draft'/'submitted' rows — without it, a cancel
--      on an 'under_review'/'quoted'/'accepted' order would
--      match no policy and never reach the guard. The new
--      policy's WITH CHECK only accepts the cancelled result,
--      so it can only ever perform this one move.
--   2. job_board is replaced with migration 009's exact
--      definition plus one exclusion: cancelled (and
--      completed) requests never appear on the board. A
--      cancelled order simply leaves the board; helper_pay on
--      other orders is untouched, and nothing about payments
--      changes.
--   3. cancellation_requests: the post-claim path. RLS lets
--      the client insert ONLY for their own order while it is
--      'in_progress' (claimed — unclaimed orders cancel
--      directly, never through here) as a fresh 'pending' row,
--      read their own rows, and lets the claiming writer read
--      requests on jobs they claimed. A guard trigger reserves
--      the decision: only an admin may move pending ->
--      approved/rejected (it stamps decided_at); everyone
--      else raises. An AFTER UPDATE trigger then cancels the
--      parent request when a row is approved (it runs as
--      security definer under the admin's call, and the
--      request guard skips admins entirely, so the cancel
--      goes through untouched).

-- =========================================================
-- 1. GUARD TRIGGER ON REQUESTS: OWNER CANCEL CARVE-OUT
-- (migration 014's function, plus ONE narrow branch: the
-- owner cancelling their own UNCLAIMED order. Every other
-- field is forced unchanged.)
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

    -- Completion branch (migration 010, unchanged): the claimer
    -- moving their own in-progress job to 'completed'. Everything
    -- else about the row is forced unchanged.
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

    -- Reopen branch (migration 014, unchanged): the order's owner
    -- reopening their own COMPLETED order because a revision was
    -- just requested on it. Permitted only while an 'open'
    -- revision exists for the request; every other field forced
    -- unchanged.
    if old.user_id = auth.uid()
       and old.status = 'completed'
       and new.status = 'in_progress'
       and exists (
         select 1 from public.revision_requests rr
         where rr.request_id = old.id
           and rr.status = 'open'
       )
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

    -- Cancel branch (migration 015): the order's owner cancelling
    -- their own order BEFORE work starts — the order is still
    -- unclaimed and neither completed nor already cancelled.
    -- Only the status moves; ownership, price, assignment and
    -- the claim fields are all forced unchanged. Once a writer
    -- has claimed the order this branch can never match:
    -- cancellation then goes through cancellation_requests and
    -- an admin decision (below).
    if old.user_id = auth.uid()
       and old.claimed_by is null
       and old.status not in ('completed', 'cancelled')
       and new.status = 'cancelled'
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

-- The narrow policy that lets the cancel update reach the
-- guard for orders past 'submitted' (see header): it admits
-- only the owner's unclaimed, unfinished rows, and its WITH
-- CHECK accepts only the cancelled result.
drop policy if exists "Owners can cancel unclaimed requests"
on public.requests;

create policy "Owners can cancel unclaimed requests"
on public.requests
for update
using (
  user_id = auth.uid()
  and claimed_by is null
  and status not in ('completed', 'cancelled')
)
with check (
  user_id = auth.uid()
  and status = 'cancelled'
);

-- =========================================================
-- 2. JOB BOARD: CANCELLED ORDERS LEAVE THE BOARD
-- (migration 009's definition verbatim, plus the status
-- exclusion in the WHERE clause)
-- =========================================================

create or replace view public.job_board as
select
  r.id as request_id,
  sc.name as service,
  r.subject,
  r.academic_level,
  r.quantity_type,
  r.quantity,
  sr.participant_count,
  r.deadline,
  nullif(
    btrim(
      regexp_replace(
        regexp_replace(
          coalesce(r.description, ''),
          '(?im)^[ \t]*(name|email)[ \t]*:[^\n]*(\n|$)',
          '',
          'g'
        ),
        '(\n[ \t]*){3,}',
        E'\n\n',
        'g'
      )
    ),
    ''
  ) as description,
  r.estimated_min_price,
  r.estimated_max_price,
  r.final_price,
  r.created_at,
  pay.amount as paid_amount,
  case
    when pay.amount is null then null
    else round(pay.amount * 0.30, 2)
  end as helper_pay
from public.requests r
left join public.service_categories sc
  on sc.id = r.service_category_id
left join public.survey_requests sr
  on sr.request_id = r.id
left join lateral (
  select p.amount
  from public.payments p
  where p.request_id = r.id
    and p.status = 'verified'
  order by p.verified_at asc nulls last, p.created_at asc
  limit 1
) pay on true
where r.claimed_by is null
  and r.status not in ('cancelled', 'completed')
  and public.is_request_paid(r.id)
  and (public.is_helper() or public.is_admin());

grant select on public.job_board to authenticated;

comment on view public.job_board is
  'Paid, unclaimed, unfinished requests for approved writers (migration 008), with paid_amount and helper_pay = 30% of the verified payment (migration 009); cancelled and completed requests are excluded (migration 015). Work fields only — never client contact details.';

-- =========================================================
-- 3. CANCELLATION REQUESTS: THE POST-CLAIM PATH
-- =========================================================

create table if not exists public.cancellation_requests (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  note text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

alter table public.cancellation_requests enable row level security;

comment on table public.cancellation_requests is
  'Cancellation requests for orders where work has started (migration 015): the client asks, an admin decides, approval cancels the order. Unclaimed orders cancel directly and never appear here. Paid cancellations are refunded manually by the owner from PayPal — no automated refunds.';

-- =========================================================
-- RLS
-- =========================================================

drop policy if exists "Clients can view own cancellation requests"
on public.cancellation_requests;
create policy "Clients can view own cancellation requests"
on public.cancellation_requests
for select
using (user_id = auth.uid());

drop policy if exists "Writers can view cancellation requests on claimed jobs"
on public.cancellation_requests;
create policy "Writers can view cancellation requests on claimed jobs"
on public.cancellation_requests
for select
using (
  exists (
    select 1 from public.requests r
    where r.id = request_id
      and r.claimed_by = public.current_helper_id()
  )
);

drop policy if exists "Admins can manage cancellation requests"
on public.cancellation_requests;
create policy "Admins can manage cancellation requests"
on public.cancellation_requests
for all
using (public.is_admin())
with check (public.is_admin());

-- Creation gate: the order's owner only, the order IN PROGRESS
-- (claimed — work has started) only, and only as a fresh
-- pending row. Unclaimed orders never reach this table: they
-- cancel directly (guard branch 1 above).
drop policy if exists "Clients can create cancellation requests"
on public.cancellation_requests;
create policy "Clients can create cancellation requests"
on public.cancellation_requests
for insert
with check (
  user_id = auth.uid()
  and public.is_request_owner(request_id)
  and status = 'pending'
  and decided_at is null
  and exists (
    select 1 from public.requests r
    where r.id = request_id
      and r.status = 'in_progress'
  )
);

-- An UPDATE policy for the order's client and its claiming
-- writer, so their update attempts actually reach the guard
-- trigger below — which refuses them. (Without a policy their
-- updates would silently match no rows; the decision belongs
-- to admins alone, and the refusal should be loud.) Admins
-- update under the FOR ALL policy above.
drop policy if exists "Participants can attempt cancellation updates"
on public.cancellation_requests;
create policy "Participants can attempt cancellation updates"
on public.cancellation_requests
for update
using (
  user_id = auth.uid()
  or exists (
    select 1 from public.requests r
    where r.id = request_id
      and r.claimed_by = public.current_helper_id()
  )
)
with check (
  user_id = auth.uid()
  or exists (
    select 1 from public.requests r
    where r.id = request_id
      and r.claimed_by = public.current_helper_id()
  )
);

-- =========================================================
-- GUARD TRIGGER: only admins decide
-- =========================================================

create or replace function public.guard_cancellation_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() then
    -- The decision: pending -> approved / rejected, stamped.
    -- Every other field is frozen on that move.
    if old.status = 'pending'
       and new.status in ('approved', 'rejected')
    then
      new.decided_at := now();
      new.note := old.note;
      new.user_id := old.user_id;
      new.request_id := old.request_id;
      new.created_at := old.created_at;
    end if;
    return new;
  end if;

  raise exception 'Only the StudyHuman team may decide a cancellation request';
end;
$$;

drop trigger if exists guard_cancellation_request_trigger
on public.cancellation_requests;

create trigger guard_cancellation_request_trigger
before update on public.cancellation_requests
for each row
execute function public.guard_cancellation_request();

-- =========================================================
-- APPROVAL CANCELS THE ORDER
-- (AFTER UPDATE: when a request is approved, the parent order
-- is cancelled. The update runs under the deciding admin's
-- call, and guard_request_control_fields skips admins
-- entirely, so the cancel goes through untouched.)
-- =========================================================

create or replace function public.cancel_request_on_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'approved' and old.status <> 'approved' then
    update public.requests
       set status = 'cancelled'
     where id = new.request_id
       and status <> 'cancelled';
  end if;
  return new;
end;
$$;

drop trigger if exists cancel_request_on_approval_trigger
on public.cancellation_requests;

create trigger cancel_request_on_approval_trigger
after update on public.cancellation_requests
for each row
execute function public.cancel_request_on_approval();
