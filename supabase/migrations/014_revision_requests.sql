-- StudyHuman revision requests: clients ask for the delivered
-- work to be revised against the ORIGINAL instructions
-- Run after 013_change_requests.sql
--
-- A revision is NOT a change. The owner's line:
--   - A revision fixes work so it meets the instructions the
--     client originally gave. Revisions are FREE and uncapped.
--   - Changing the instructions themselves is a CHANGE request
--     (migration 013, priced) — that behaviour is untouched here.
--
-- Flow:
--   the order's client, on a COMPLETED order only, submits a
--     revision (note + optional files) -> status 'open'
--   the order REOPENS: an AFTER INSERT trigger moves the request
--     completed -> in_progress, so the job is live work again
--   the claiming writer uploads revised files through the job's
--     normal file area, then "Deliver revision": the revision
--     moves open -> delivered and the job completes again via
--     migration 010's existing completion path
--   the client may then request another revision — no cap.
--
-- Enforcement:
--   - The INSERT policy is the creation gate: only the order's
--     owner, only while the order's status is 'completed', only
--     as a fresh 'open' row. (While a revision is open the order
--     is in_progress, so a second concurrent revision cannot be
--     created — the completed check blocks it.)
--   - A guard trigger on revision_requests: the claiming writer
--     may ONLY move open -> delivered (delivered_at is set by
--     the trigger; every other field is frozen); the client has
--     NO update path at all; admins are unrestricted.
--   - The reopen itself needs one new narrow branch in
--     guard_request_control_fields (replaced below with
--     migration 010's full text plus that branch): the AFTER
--     INSERT trigger's update runs with the client's auth.uid(),
--     and the 010 owner fall-through would force the status back
--     to 'completed'. The new branch permits exactly the
--     completed -> in_progress transition, by the owner, while
--     an 'open' revision exists for the request — every other
--     field forced unchanged.
--
-- Files: revision attachments upload through the revision form
-- (the order is otherwise scope-locked for client uploads —
-- revision files are the exception, mirroring change files) and
-- carry revision_request_id. Unlike change files, they are
-- visible to the claiming writer IMMEDIATELY — they are the
-- work. The two read policies migration 013 replaced are
-- replaced again below with the revision branch added; the 013
-- change-file delivery gate is kept exactly as it was.

create table if not exists public.revision_requests (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  note text not null,
  status text not null default 'open'
    check (status in ('open', 'delivered')),
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);

alter table public.revision_requests enable row level security;

-- Revision attachments: files uploaded with a revision request
-- carry its id, so the read policies below can pass them to the
-- claiming writer immediately (no delivery gate — see header).
alter table public.request_files
  add column if not exists revision_request_id uuid
    references public.revision_requests(id) on delete cascade;

comment on table public.revision_requests is
  'Free revisions of delivered work against the original instructions (migration 014): client submits on a completed order, the order reopens, the claiming writer delivers the revision and the job completes again. Instruction changes are change_requests (013), not revisions.';
comment on column public.request_files.revision_request_id is
  'Set when the file belongs to a revision request; visible to the claiming writer immediately (migration 014). Change-request files (change_request_id) stay gated on delivery (migration 013).';

-- =========================================================
-- RLS
-- =========================================================

drop policy if exists "Clients can view own revision requests"
on public.revision_requests;
create policy "Clients can view own revision requests"
on public.revision_requests
for select
using (user_id = auth.uid());

drop policy if exists "Writers can view revisions on jobs they claimed"
on public.revision_requests;
create policy "Writers can view revisions on jobs they claimed"
on public.revision_requests
for select
using (
  exists (
    select 1 from public.requests r
    where r.id = request_id
      and r.claimed_by = public.current_helper_id()
  )
);

drop policy if exists "Admins can manage revision requests"
on public.revision_requests;
create policy "Admins can manage revision requests"
on public.revision_requests
for all
using (public.is_admin())
with check (public.is_admin());

-- Creation gate: the order's owner only, the order COMPLETED
-- only, and only as a fresh open row. The reopen trigger below
-- does the rest.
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
      and r.status = 'completed'
  )
);

drop policy if exists "Writers can deliver revisions on claimed jobs"
on public.revision_requests;
create policy "Writers can deliver revisions on claimed jobs"
on public.revision_requests
for update
using (
  exists (
    select 1 from public.requests r
    where r.id = request_id
      and r.claimed_by = public.current_helper_id()
  )
)
with check (
  exists (
    select 1 from public.requests r
    where r.id = request_id
      and r.claimed_by = public.current_helper_id()
  )
);

-- =========================================================
-- GUARD TRIGGER: who may move what
-- (the claimer may only deliver; the client may not update at
-- all; admins are unrestricted)
-- =========================================================

create or replace function public.guard_revision_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin() then
    return new;
  end if;

  -- The claiming writer: deliver an open revision, nothing else.
  if exists (
    select 1 from public.requests r
    where r.id = old.request_id
      and r.claimed_by = public.current_helper_id()
  ) then
    if old.status = 'open' and new.status = 'delivered' then
      new.delivered_at := now();
      new.note := old.note;
      new.user_id := old.user_id;
      new.request_id := old.request_id;
      new.created_at := old.created_at;
      return new;
    end if;
    raise exception 'Writers may only deliver an open revision';
  end if;

  raise exception 'Not permitted to update this revision request';
end;
$$;

drop trigger if exists guard_revision_request_trigger
on public.revision_requests;

create trigger guard_revision_request_trigger
before update on public.revision_requests
for each row
execute function public.guard_revision_request();

-- =========================================================
-- REOPEN: a new revision reopens its order
-- (completed -> in_progress; the guard branch below is what
-- lets this update through)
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
     and status = 'completed';
  return new;
end;
$$;

drop trigger if exists reopen_request_for_revision_trigger
on public.revision_requests;

create trigger reopen_request_for_revision_trigger
after insert on public.revision_requests
for each row
execute function public.reopen_request_for_revision();

-- =========================================================
-- GUARD TRIGGER ON REQUESTS: REOPEN CARVE-OUT
-- (migration 010's function, plus ONE narrow branch: the owner
-- reopening their own completed order while an open revision
-- exists for it — exactly the transition the trigger above
-- performs. Every other field is forced unchanged.)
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

    -- Reopen branch (migration 014): the order's owner reopening
    -- their own COMPLETED order because a revision was just
    -- requested on it (the revision_requests AFTER INSERT
    -- trigger performs this update with the owner's auth.uid()).
    -- Permitted only while an 'open' revision exists for the
    -- request; ownership, price, assignment and claim fields are
    -- all forced unchanged.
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
-- REVISION FILES: visible to the claiming writer immediately
-- (the helper branches of the two read policies migration 013
-- replaced gain the revision pass; the 013 change-file
-- delivery gate is unchanged)
-- =========================================================

drop policy if exists "Request participants can view files"
on public.request_files;

create policy "Request participants can view files"
on public.request_files
for select
using (
  public.is_request_owner(request_id)
  or (
    public.is_request_helper(request_id)
    and (
      (
        change_request_id is null
        and revision_request_id is null
      )
      or exists (
        select 1 from public.change_requests cr
        where cr.id = change_request_id
          and cr.status = 'paid_delivered'
      )
      or exists (
        select 1 from public.revision_requests rr
        where rr.id = revision_request_id
          and rr.request_id = request_id
          and exists (
            select 1 from public.requests r
            where r.id = rr.request_id
              and r.claimed_by = public.current_helper_id()
          )
      )
    )
  )
  or public.is_admin()
);

drop policy if exists "Request participants can read request files"
on storage.objects;

create policy "Request participants can read request files"
on storage.objects
for select
using (
  bucket_id = 'request-files'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (
      select 1 from public.requests r
      where r.id::text = (storage.foldername(name))[2]
      and (
        r.user_id = auth.uid()
        or (
          public.is_request_helper(r.id)
          and (
            not exists (
              select 1 from public.request_files rf
              where rf.file_url = name
                and (
                  rf.change_request_id is not null
                  or rf.revision_request_id is not null
                )
            )
            or exists (
              select 1 from public.request_files rf
              join public.change_requests cr
                on cr.id = rf.change_request_id
              where rf.file_url = name
                and cr.status = 'paid_delivered'
            )
            or exists (
              select 1 from public.request_files rf
              join public.revision_requests rr
                on rr.id = rf.revision_request_id
              join public.requests r2
                on r2.id = rr.request_id
              where rf.file_url = name
                and r2.id = r.id
                and r2.claimed_by = public.current_helper_id()
            )
          )
        )
      )
    )
    or public.is_admin()
  )
);
