-- StudyHuman client acceptance: delivered work is reviewed by
-- the client before it counts as done — and before it is paid
-- Run after 017_staff_roles.sql
--
-- The owner's rule (2026-12-09): experts are paid only for tasks
-- the CLIENT HAS ACCEPTED, so delivery and completion become
-- two different moments:
--
--   the claiming expert marks the job done -> status 'delivered',
--     delivered_at stamped. The order is finished work awaiting
--     the client's decision — NOT final yet.
--   the client reviews and either:
--     * ACCEPTS -> status 'completed', accepted_at/accepted_by
--       stamped. The order is final from here: no revisions, no
--       cancellation (the standing completed-order rules), and
--       the job becomes PAYABLE (migration 020).
--     * asks for a FREE REVISION (migration 014's flow) -> the
--       order reopens to 'in_progress', the expert re-delivers,
--       and the client decides again. Revisions live strictly
--       BEFORE acceptance.
--   the client does nothing for 7 days after (re)delivery ->
--     the job COUNTS as accepted. There is no cron on this
--     stack, so acceptance is computed, not stored: the helper
--     is_request_accepted() below is the one definition every
--     reader uses — a request is accepted when its status is
--     'completed' (explicitly accepted, or legacy — see below),
--     or when it is 'delivered' with delivered_at more than 7
--     days ago. Both sides are shown the date ("Auto-accepts on
--     <date> if you don't respond"), and the client site lazily
--     PATCHes a past-deadline delivered order to 'completed'
--     when the client views it, so the stored state converges;
--     the computed definition is the source of truth either way.
--
-- STATE REPRESENTATION: a new enum value 'delivered' on
-- request_status, plus delivered_at / accepted_at / accepted_by
-- columns on requests. The stamps are written by ONE dedicated
-- trigger (stamp_request_delivery_acceptance) that watches the
-- transitions themselves, so every path — the expert's filtered
-- update, the client's accept, a staff member tidying up — is
-- stamped the same way, and reopening (revision or paid change)
-- clears the stamps for the next round. NOTE the enum rule:
-- ALTER TYPE ... ADD VALUE cannot be USED inside the same
-- transaction that adds it, so every comparison against
-- 'delivered' in THIS migration is written status::text =
-- 'delivered'. Later migrations may compare directly.
--
-- LEGACY ORDERS: orders already 'completed' when this migration
-- runs were delivered under the old flow, where 'completed' was
-- the end of the line. They stay 'completed' and count as
-- accepted (is_request_accepted says so) — the work was finished
-- long ago and is payable under migration 020 like any accepted
-- job. One courtesy is preserved: a legacy completed order
-- (delivered_at AND accepted_at both NULL — the marker that it
-- never passed through the new flow) may still be given a free
-- revision, exactly as before this migration; the reopen moves
-- it into the new flow and it converges from there.
--
-- INTERPLAY, decided conservatively:
--   * Change requests (013): instruction changes stay available
--     until acceptance — on 'in_progress' orders (as today) and
--     on 'delivered' ones. The insert policy gains the missing
--     parent-status gate: no change may be created on a
--     'completed' (accepted/final) or 'cancelled' order. When a
--     change on a DELIVERED order is paid, the order reopens to
--     'in_progress' (an AFTER UPDATE trigger, mirroring 014's
--     revision reopen) so the expert actually does the change
--     work and delivers again; the client then accepts as usual.
--   * Cancellations (015): a delivered-but-unaccepted order may
--     still be the subject of a cancellation REQUEST (the team
--     decides — work has started, so the free-cancel line is
--     unchanged). The insert policy's parent-status test widens
--     from 'in_progress' to 'in_progress'/'delivered'. And the
--     approval trigger is tightened: it now cancels the parent
--     only while the parent is 'in_progress' or 'delivered', so
--     an approval can never cancel an order the client has
--     already accepted in the meantime.

-- =========================================================
-- 1. THE 'delivered' STATUS + ACCEPTANCE COLUMNS
-- =========================================================

alter type public.request_status add value if not exists 'delivered';

alter table public.requests
  add column if not exists delivered_at timestamptz;

alter table public.requests
  add column if not exists accepted_at timestamptz;

alter table public.requests
  add column if not exists accepted_by uuid
    references public.profiles(id) on delete set null;

comment on column public.requests.delivered_at is
  'When the claiming expert most recently marked this job delivered (migration 018). Cleared whenever the order reopens.';
comment on column public.requests.accepted_at is
  'When the client accepted the delivered work (migration 018). NULL on legacy completed orders, which count as accepted by status alone.';
comment on column public.requests.accepted_by is
  'The profile that accepted the work (migration 018) — the order''s client on the accept path.';

-- =========================================================
-- 2. THE STAMP TRIGGER: transitions carry their own stamps
-- (BEFORE UPDATE; fires alongside the guard — the two touch
-- disjoint columns: the guard forces ownership/price/claim
-- fields, this trigger owns delivered_at/accepted_at/
-- accepted_by and nothing else)
-- =========================================================

create or replace function public.stamp_request_delivery_acceptance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- A fresh delivery starts a fresh review window: stamp the
  -- delivery, clear any earlier acceptance.
  if new.status::text = 'delivered'
     and old.status::text <> 'delivered'
  then
    new.delivered_at := now();
    new.accepted_at := null;
    new.accepted_by := null;
  end if;

  -- Acceptance (explicit, or a staff member completing an
  -- order): stamp it once; never rewrite an existing stamp.
  if new.status::text = 'completed'
     and old.status::text <> 'completed'
  then
    if new.accepted_at is null then
      new.accepted_at := now();
    end if;
    if new.accepted_by is null then
      new.accepted_by := auth.uid();
    end if;
  end if;

  -- Reopening (a revision, or a paid change on a delivered
  -- order): the delivery/acceptance stamps belong to the
  -- finished round — clear them so the next delivery starts
  -- its own 7-day window.
  if new.status::text = 'in_progress'
     and old.status::text in ('delivered', 'completed')
  then
    new.delivered_at := null;
    new.accepted_at := null;
    new.accepted_by := null;
  end if;

  return new;
end;
$$;

drop trigger if exists stamp_request_delivery_acceptance_trigger
on public.requests;

create trigger stamp_request_delivery_acceptance_trigger
before update on public.requests
for each row
execute function public.stamp_request_delivery_acceptance();

-- =========================================================
-- 3. ACCEPTED, THE ONE DEFINITION (explicit or auto)
-- =========================================================

create or replace function public.is_request_accepted(p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.requests r
    where r.id = p_request_id
      and r.claimed_by is not null
      and (
        -- Explicitly accepted (the accept path lands on
        -- 'completed'), or a legacy order completed under the
        -- old flow — final either way.
        r.status::text = 'completed'
        or (
          -- Auto-acceptance: delivered more than 7 days ago
          -- and the client never responded.
          r.status::text = 'delivered'
          and r.delivered_at is not null
          and r.delivered_at < now() - interval '7 days'
        )
      )
  );
$$;

comment on function public.is_request_accepted(uuid) is
  'Migration 018: a claimed request counts as accepted when it is completed (explicit client acceptance, or legacy completion), or delivered more than 7 days ago (auto-acceptance). The single definition payout eligibility (020) and both UIs mirror.';

-- =========================================================
-- 4. GUARD TRIGGER ON REQUESTS: DELIVER / ACCEPT / REOPEN
-- (migration 017's function — the staff bypass and every
-- existing branch — with three changes: the completion branch
-- now lands on 'delivered'; a new owner ACCEPT branch; the
-- reopen branch also admits 'delivered' orders and gains a
-- paid-change sibling. 'delivered' is compared via ::text
-- throughout — see the header's enum note.)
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
     and not public.is_staff()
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

    -- Delivery branch (migration 010, retargeted by 018): the
    -- claimer moving their own in-progress job to 'delivered'.
    -- The work now awaits the client's review; the stamp
    -- trigger sets delivered_at and clears any old acceptance.
    -- Everything else about the row is forced unchanged.
    if v_helper is not null
       and old.claimed_by = v_helper
       and old.status = 'in_progress'
       and new.status::text = 'delivered'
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

    -- Accept branch (migration 018): the order's owner accepting
    -- delivered work — 'delivered' -> 'completed'. The stamp
    -- trigger records accepted_at/accepted_by; every other
    -- field is forced unchanged. From 'completed' the standing
    -- rules apply: final, no revisions, no cancellation.
    if old.user_id = auth.uid()
       and old.status::text = 'delivered'
       and new.status::text = 'completed'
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

    -- Reopen branch (migration 014, widened by 018): the order's
    -- owner reopening their own DELIVERED order — or a legacy
    -- COMPLETED one — because a revision was just requested on
    -- it (the revision_requests AFTER INSERT trigger performs
    -- this update with the owner's auth.uid()). Permitted only
    -- while an 'open' revision exists for the request; every
    -- other field forced unchanged.
    if old.user_id = auth.uid()
       and old.status::text in ('completed', 'delivered')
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

    -- Paid-change reopen branch (migration 018): the order's
    -- owner reopening their own DELIVERED order because a change
    -- on it was just paid (the change_requests AFTER UPDATE
    -- trigger below performs this update with the client's
    -- auth.uid()). Permitted only while a 'paid_delivered'
    -- change exists for the request; every other field forced
    -- unchanged. The expert then does the change work and
    -- delivers again.
    if old.user_id = auth.uid()
       and old.status::text = 'delivered'
       and new.status = 'in_progress'
       and exists (
         select 1 from public.change_requests cr
         where cr.request_id = old.id
           and cr.status = 'paid_delivered'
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

    -- Cancel branch (migration 015, unchanged): the order's owner
    -- cancelling their own order BEFORE work starts — the order
    -- is still unclaimed and neither completed nor already
    -- cancelled. Only the status moves; ownership, price,
    -- assignment and the claim fields are all forced unchanged.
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

-- =========================================================
-- 5. RLS: THE TWO NEW MOVES GET THEIR NARROW POLICIES
-- =========================================================

-- The delivery update must reach the guard: migration 010's
-- policy admitted the 'completed' result; it now admits the
-- 'delivered' one (same USING — the claimer's own in-progress
-- jobs — and a WITH CHECK that accepts only that result).
drop policy if exists "Helpers can complete jobs they claimed"
on public.requests;

create policy "Helpers can deliver jobs they claimed"
on public.requests
for update
using (
  claimed_by = public.current_helper_id()
  and status = 'in_progress'
)
with check (
  claimed_by = public.current_helper_id()
  and status::text = 'delivered'
);

-- The accept update likewise: migration 002's owner policy only
-- admits draft/submitted rows, so without this narrow policy an
-- accept on a delivered order would match no policy and never
-- reach the guard. It admits only the owner's delivered rows,
-- and its WITH CHECK accepts only the completed result.
drop policy if exists "Owners can accept delivered orders"
on public.requests;

create policy "Owners can accept delivered orders"
on public.requests
for update
using (
  user_id = auth.uid()
  and status::text = 'delivered'
)
with check (
  user_id = auth.uid()
  and status::text = 'completed'
);

-- =========================================================
-- 6. REVISIONS MOVE TO DELIVERED ORDERS (migration 014's
-- insert policy, retargeted): a revision may be created while
-- the order awaits the client's decision ('delivered'), or on
-- a LEGACY completed order (never delivered/accepted under the
-- new flow — both stamps NULL). An accepted order takes no
-- revisions: the route after acceptance is a new order, not a
--  fix. The reopen trigger is replaced below so it admits
--  'delivered' parents as well as legacy 'completed' ones
--  (014's version matched 'completed' only); the guard branch
--  above now admits both sources too.
-- =========================================================

create or replace function public.reopen_request_for_revision()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.requests
     set status = 'in_progress'
   where id = new.request_id
     and status::text in ('completed', 'delivered');
  return new;
end;
$$;

drop policy if exists "Clients can create revision requests"
on public.revision_requests;

create policy "Clients can create revision requests"
on public.revision_requests
for insert
with check (
  user_id = auth.uid()
  and public.is_request_owner(request_id)
  and status = 'open'
  and delivered_at is null
  and exists (
    select 1 from public.requests r
    where r.id = request_id
      and (
        r.status::text = 'delivered'
        or (
          r.status::text = 'completed'
          and r.delivered_at is null
          and r.accepted_at is null
        )
      )
  )
);

-- =========================================================
-- 7. CHANGE REQUESTS: CLOSED AFTER ACCEPTANCE (migration
-- 013's insert policy gains the parent-status gate it never
-- had) + A PAID CHANGE ON A DELIVERED ORDER REOPENS IT
-- =========================================================

drop policy if exists "Clients can create change requests"
on public.change_requests;

create policy "Clients can create change requests"
on public.change_requests
for insert
with check (
  user_id = auth.uid()
  and public.is_request_owner(request_id)
  and status = 'pending_quote'
  and writer_quote is null
  and writer_pay is null
  and final_price is null
  and payment_id is null
  and exists (
    select 1 from public.requests r
    where r.id = request_id
      and r.status::text not in ('completed', 'cancelled')
  )
);

-- The reopen itself (mirrors 014's revision reopen): when a
-- change becomes paid_delivered and its order is sitting
-- 'delivered', the order goes back to 'in_progress' so the
-- expert does the change work and delivers again. On an
-- in-progress order nothing moves — the change simply joins
-- the work already under way.
create or replace function public.reopen_request_for_paid_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'paid_delivered' and old.status <> 'paid_delivered' then
    update public.requests
       set status = 'in_progress'
     where id = new.request_id
       and status::text = 'delivered';
  end if;
  return new;
end;
$$;

drop trigger if exists reopen_request_for_paid_change_trigger
on public.change_requests;

create trigger reopen_request_for_paid_change_trigger
after update on public.change_requests
for each row
execute function public.reopen_request_for_paid_change();

-- =========================================================
-- 8. CANCELLATIONS ON DELIVERED ORDERS (migration 015's
-- insert policy widened; the approval trigger tightened so an
-- approval can never cancel an accepted order)
-- =========================================================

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
      and r.status::text in ('in_progress', 'delivered')
  )
);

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
       and status::text in ('in_progress', 'delivered');
  end if;
  return new;
end;
$$;
