-- StudyHuman expert payouts: every two weeks, for accepted work
-- Run after 019_expert_notifications.sql
--
-- The owner's rules (2026-12-09):
--   * Experts are paid EVERY TWO WEEKS. The cycle is anchored
--     at 18 Dec 2026 and runs every 14 days from there; the
--     anchor is a named constant in the site code (PAYOUT_ANCHOR
--     in docs/index.html, mirrored in src/lib/data.ts), and both
--     sides are shown the next payout date. The RELEASE itself
--     is manual: the owner runs it from the admin panel when
--     the day comes — nothing here moves money on a timer.
--   * Only ACCEPTED work is paid: a job pays out once the
--     client has accepted it (explicitly, or by the 7-day
--     auto-acceptance — migration 018's is_request_accepted,
--     the one definition used here).
--   * The amount is the job's helper_pay — migration 009's
--     rule, reused verbatim: 30% of the request's EARLIEST
--     verified payment. Change-request earnings ride along:
--     a delivered change (status 'paid_delivered', migration
--     013) pays its writer_pay once its parent order is
--     accepted — the change work is part of the delivery the
--     client accepted. Each job and each change is payable
--     EXACTLY ONCE (unique constraints below are the backstop;
--     a racing second release fails on them and rolls back).
--   * Money out stays OWNER-only, like refunds: staff may view
--     the run (totals, counts, history) but release_payout()
--     refuses anyone who is not is_admin(). The actual money
--     still moves outside the app (the owner's payment route);
--     a payout row is the record that it was released.
--
-- expert_payable_jobs is the run sheet: every accepted,
-- unpaid job and delivered change, with its amount. Gating
-- follows the job_board pattern — the gate is INSIDE the
-- view: the team (is_staff) sees every expert's rows; an
-- expert sees only their own; everyone else sees nothing.

-- =========================================================
-- TABLES
-- =========================================================

create table if not exists public.payouts (
  id uuid primary key default gen_random_uuid(),
  helper_id uuid not null references public.helpers(id) on delete cascade,
  total_amount numeric(12,2) not null,
  currency text not null default 'USD',
  status text not null default 'released'
    check (status in ('released')),
  released_by uuid references public.profiles(id) on delete set null,
  released_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.payout_items (
  id uuid primary key default gen_random_uuid(),
  payout_id uuid not null references public.payouts(id) on delete cascade,
  request_id uuid references public.requests(id) on delete cascade,
  change_request_id uuid references public.change_requests(id) on delete cascade,
  amount numeric(10,2) not null,
  created_at timestamptz not null default now(),
  -- Exactly one subject per item: a job, or a change on a job.
  constraint payout_items_exactly_one_subject
    check ((request_id is not null) <> (change_request_id is not null)),
  -- Payable exactly once. (Postgres unique indexes treat NULLs
  -- as distinct, so each constraint guards its own column's
  -- non-NULL values — precisely the two subject kinds.)
  constraint payout_items_request_once unique (request_id),
  constraint payout_items_change_once unique (change_request_id)
);

alter table public.payouts enable row level security;
alter table public.payout_items enable row level security;

comment on table public.payouts is
  'Expert payout releases (migration 020): one row per release, created only by release_payout() (owner-only). The money itself moves outside the app; this is the record.';
comment on table public.payout_items is
  'The jobs and delivered changes a payout covers (migration 020). request_id / change_request_id are each unique across the table — a job or change is payable exactly once.';

-- =========================================================
-- RLS: team reads all; an expert reads their own; no client
-- writes at all (release_payout is the only writer)
-- =========================================================

drop policy if exists "Team and owner-expert can view payouts"
on public.payouts;
create policy "Team and owner-expert can view payouts"
on public.payouts
for select
using (
  public.is_staff()
  or helper_id = public.current_helper_id()
);

drop policy if exists "Team and owner-expert can view payout items"
on public.payout_items;
create policy "Team and owner-expert can view payout items"
on public.payout_items
for select
using (
  public.is_staff()
  or exists (
    select 1 from public.payouts p
    where p.id = payout_id
      and p.helper_id = public.current_helper_id()
  )
);

-- =========================================================
-- THE RUN SHEET: expert_payable_jobs
-- Job rows carry migration 009's helper_pay computation (30%
-- of the earliest verified payment, lateral-limited exactly as
-- 009/017 write it). Change rows carry the change's writer_pay
-- — the expert's own figure, never final_price.
-- =========================================================

create or replace view public.expert_payable_jobs as
select
  s.helper_id,
  s.request_id,
  s.change_request_id,
  s.kind,
  s.subject,
  s.service,
  s.amount,
  s.currency,
  s.delivered_at,
  s.accepted_at
from (
  -- Jobs: claimed, accepted (018), not cancelled, no revision
  -- currently open (an open revision reopens the order to
  -- in_progress, so the acceptance test already excludes it —
  -- the explicit check keeps the rule true even if a future
  -- flow leaves one behind), and not already paid out.
  select
    r.claimed_by as helper_id,
    r.id as request_id,
    null::uuid as change_request_id,
    'job'::text as kind,
    r.subject,
    sc.name as service,
    round(pay.amount * 0.30, 2) as amount,
    coalesce(pay.currency, 'USD') as currency,
    r.delivered_at,
    r.accepted_at
  from public.requests r
  left join public.service_categories sc
    on sc.id = r.service_category_id
  left join lateral (
    select p.amount, p.currency
    from public.payments p
    where p.request_id = r.id
      and p.status = 'verified'
    order by p.verified_at asc nulls last, p.created_at asc
    limit 1
  ) pay on true
  where r.claimed_by is not null
    and r.status <> 'cancelled'
    and pay.amount is not null
    and public.is_request_accepted(r.id)
    and not exists (
      select 1 from public.revision_requests rr
      where rr.request_id = r.id
        and rr.status = 'open'
    )
    and not exists (
      select 1 from public.payout_items pi
      where pi.request_id = r.id
    )

  union all

  -- Delivered changes: paid by the client and delivered to the
  -- expert as work (013's 'paid_delivered'); the earnings
  -- release once the parent order is accepted, because the
  -- change work is part of what the client accepted.
  select
    r.claimed_by as helper_id,
    cr.request_id,
    cr.id as change_request_id,
    'change'::text as kind,
    r.subject,
    sc.name as service,
    cr.writer_pay as amount,
    'USD'::text as currency,
    r.delivered_at,
    r.accepted_at
  from public.change_requests cr
  join public.requests r on r.id = cr.request_id
  left join public.service_categories sc
    on sc.id = r.service_category_id
  where cr.status = 'paid_delivered'
    and cr.writer_pay is not null
    and cr.writer_pay > 0
    and r.claimed_by is not null
    and r.status <> 'cancelled'
    and public.is_request_accepted(r.id)
    and not exists (
      select 1 from public.payout_items pi
      where pi.change_request_id = cr.id
    )
) s
where public.is_staff()
   or s.helper_id = public.current_helper_id();

grant select on public.expert_payable_jobs to authenticated;

comment on view public.expert_payable_jobs is
  'The payout run sheet (migration 020): accepted, unpaid jobs at helper_pay (30% of the earliest verified payment, migration 009) plus delivered changes at writer_pay, gated inside the view — team sees all, an expert sees only their own.';

-- =========================================================
-- RELEASE: owner-only, atomic, exactly-once
-- =========================================================

create or replace function public.release_payout(p_helper_id uuid)
returns table (payout_id uuid, total_amount numeric, items_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total numeric(12,2);
  v_count integer;
  v_currency text;
  v_id uuid;
begin
  -- Money out is the owner's, like refunds (015): staff may
  -- view the run but can never release it.
  if not public.is_admin() then
    raise exception 'Only the owner can release payouts';
  end if;
  if p_helper_id is null then
    raise exception 'An expert is required';
  end if;

  select
    coalesce(sum(pj.amount), 0),
    count(*),
    coalesce(max(pj.currency), 'USD')
  into v_total, v_count, v_currency
  from public.expert_payable_jobs pj
  where pj.helper_id = p_helper_id;

  if v_count = 0 or v_total <= 0 then
    raise exception 'Nothing payable for this expert right now';
  end if;

  insert into public.payouts
    (helper_id, total_amount, currency, status, released_by, released_at)
  values
    (p_helper_id, v_total, v_currency, 'released', auth.uid(), now())
  returning id into v_id;

  insert into public.payout_items (payout_id, request_id, change_request_id, amount)
  select v_id, pj.request_id, pj.change_request_id, pj.amount
  from public.expert_payable_jobs pj
  where pj.helper_id = p_helper_id;

  -- The expert hears about it in their Updates feed (019). This
  -- is written here, not by a trigger on payouts, because the
  -- items only exist after this insert — the body can name the
  -- real count. (Email is the panel's follow-up call, like the
  -- other expert events.)
  perform public.notify_expert(
    p_helper_id,
    'payout_released',
    null,
    'A payout of $' || to_char(v_total, 'FM999999990.00') ||
      ' was released to you — it covers ' ||
      case when v_count = 1 then '1 piece of accepted work'
           else v_count || ' pieces of accepted work' end ||
      '. See Your pay on your Jobs page for the record.'
  );

  return query select v_id, v_total, v_count;
end;
$$;

revoke all on function public.release_payout(uuid) from public;
grant execute on function public.release_payout(uuid) to authenticated;

comment on function public.release_payout(uuid) is
  'Releases everything currently payable for one expert (migration 020): creates the payout + items from expert_payable_jobs atomically and notifies the expert. Owner-only (is_admin); the unique constraints on payout_items make a second release of the same work impossible.';
