-- StudyHuman jobs board for writers
-- Run after 007_payment_verification.sql
--
-- The lifecycle the owner set: a client submits a request -> the
-- client pays -> ONLY when the payment is 'verified' (migration
-- 003/007: a server-side check against PayPal, never a browser
-- claim) does the request become a JOB that writers can see and
-- claim -> a writer claims it and work begins ('in_progress').
-- Before its payment is verified, a request is invisible to
-- writers; client names and emails are never exposed to them.
--
-- This migration adds:
--   * requests.claimed_by / claimed_at — who claimed the job, when.
--   * public.is_helper() / public.current_helper_id() — the
--     approved-writer test, mirroring is_admin() (migration 002).
--     A writer is APPROVED when BOTH hold: their profiles.role is
--     'helper' AND they have a helpers row with is_verified = true.
--     The owner approves a writer by hand in the Supabase dashboard
--     (see FOLLOW_UP.md) — there is deliberately no self-serve
--     approval path.
--   * public.is_request_paid() — security-definer check used by the
--     policies/view below, because writers cannot (and must not)
--     read clients' payments rows directly.
--   * public.job_board — a view exposing ONLY work fields of paid,
--     unclaimed requests, and only to approved helpers/admins. The
--     description is scrubbed of the "Name:"/"Email:" contact lines
--     the static edition embeds in it. (A view is how the field
--     limit is enforced: RLS alone cannot hide columns.)
--   * RLS: helpers can read jobs they claimed, and can UPDATE a
--     paid, unclaimed request only to claim it for themselves.
--   * A claim carve-out in guard_request_control_fields (002): the
--     guard otherwise freezes helper_id/status for non-owners,
--     which would block claiming itself.

-- =========================================================
-- CLAIM COLUMNS
-- =========================================================

alter table public.requests
  add column if not exists claimed_by uuid
    references public.helpers(id) on delete set null;

alter table public.requests
  add column if not exists claimed_at timestamptz;

comment on column public.requests.claimed_by is
  'The helpers row that claimed this job (migration 008). Set only through the claim policy, only once the request is paid.';
comment on column public.requests.claimed_at is
  'When the job was claimed by a writer (migration 008).';

-- =========================================================
-- HELPER IDENTITY (mirrors is_admin in migration 002)
-- =========================================================

create or replace function public.is_helper()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    join public.helpers h on h.profile_id = p.id
    where p.id = auth.uid()
      and p.role = 'helper'
      and h.is_verified = true
  );
$$;

create or replace function public.current_helper_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select h.id
  from public.helpers h
  join public.profiles p on p.id = h.profile_id
  where h.profile_id = auth.uid()
    and p.role = 'helper'
    and h.is_verified = true
  limit 1;
$$;

create or replace function public.is_request_paid(p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.payments
    where request_id = p_request_id
      and status = 'verified'
  );
$$;

-- =========================================================
-- JOB BOARD VIEW (limited fields, helpers only)
-- =========================================================
-- Runs with the view owner's rights, so the WHERE clause — not the
-- requests RLS — is what gates it: paid + unclaimed + the caller is
-- an approved helper (or an admin). Only work fields are selected;
-- there is deliberately no user_id, no client name, no client
-- email. The description scrub removes the "Name:" / "Email:"
-- contact lines the static edition stores inside description text.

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
  r.created_at
from public.requests r
left join public.service_categories sc
  on sc.id = r.service_category_id
left join public.survey_requests sr
  on sr.request_id = r.id
where r.claimed_by is null
  and public.is_request_paid(r.id)
  and (public.is_helper() or public.is_admin());

grant select on public.job_board to authenticated;

-- =========================================================
-- RLS: MY JOBS + CLAIMING
-- =========================================================

drop policy if exists "Helpers can view jobs they claimed"
on public.requests;

create policy "Helpers can view jobs they claimed"
on public.requests
for select
using (
  claimed_by = public.current_helper_id()
);

drop policy if exists "Helpers can claim paid unclaimed jobs"
on public.requests;

create policy "Helpers can claim paid unclaimed jobs"
on public.requests
for update
using (
  public.is_helper()
  and claimed_by is null
  and public.is_request_paid(id)
)
with check (
  claimed_by = public.current_helper_id()
);

-- =========================================================
-- GUARD TRIGGER: CLAIM CARVE-OUT
-- =========================================================
-- Migration 002's guard freezes user_id / helper_id / final_price /
-- status for anyone who is not the request's owner or an admin —
-- right for clients, but it would also block a writer claiming a
-- job (the writer is not the owner). The carve-out below permits
-- exactly one extra transition: an approved helper claiming a paid,
-- still-unclaimed request for themselves. Even then, ownership,
-- final price and creation time are forced unchanged, helper_id is
-- forced to the claimer, and status may only stay put or move to
-- 'in_progress'.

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
