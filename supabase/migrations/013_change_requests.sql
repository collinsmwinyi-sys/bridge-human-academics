-- StudyHuman change requests: priced scope changes on locked orders
-- Run after 012_image_review_flag.sql
--
-- Once an order is paid AND work has started, its scope freezes.
-- Any change to the initial instructions goes through a change
-- request with the owner's pricing flow:
--   client submits (note + optional files) -> status pending_quote
--   the claiming writer quotes their price, or declines
--   the admin reviews: may reduce the writer's pay, then adds the
--     platform fee on top -> final_price, status approved
--   the client pays final_price (a normal, server-verified payment
--     on the same request) -> status paid_delivered, and only then
--     are the change and its files visible to the writer as work.
--
-- The three figures are kept apart on purpose:
--   writer_quote — what the writer asked;
--   writer_pay   — what the writer earns (starts as the quote;
--                  the admin may reduce it, never raise it above
--                  the quote);
--   final_price  — what the client pays (writer_pay + the
--                  platform fee the admin chose).
-- VISIBILITY (data layer, not just UI): the writer NEVER reads
-- this table directly — there is no writer SELECT policy. Writers
-- read public.change_requests_writer, a view WITHOUT final_price
-- (or user_id / payment_id), gated on claimed_by =
-- current_helper_id(). So when final_price >= writer_quote the
-- writer cannot see the fee or the total anywhere; the only
-- figure that can ever differ from their quote in their view is
-- writer_pay after an admin reduction. Clients read their own
-- rows (the UI shows them final_price only); admins read all.
--
-- A guard trigger enforces who may move what: the writer may
-- only quote or decline (financial fields frozen, writer_pay
-- follows their quote); the client may only cancel before
-- approval, or mark paid_delivered with a VERIFIED payment for
-- the same request; the admin's approval clamps writer_pay to
-- the quote. Payments for changes are ordinary rows on the same
-- request and always LATER than the order payment, so migration
-- 009's "earliest verified payment is the order" rule — and
-- therefore helper_pay — is unaffected by them.

create table if not exists public.change_requests (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  note text not null,
  status text not null default 'pending_quote'
    check (status in ('pending_quote', 'quoted', 'approved',
      'paid_delivered', 'declined_by_writer', 'rejected_by_admin',
      'cancelled')),
  writer_quote numeric(10,2),
  writer_pay numeric(10,2),
  final_price numeric(10,2),
  payment_id uuid references public.payments(id) on delete set null,
  created_at timestamptz not null default now(),
  quoted_at timestamptz,
  decided_at timestamptz,
  delivered_at timestamptz
);

alter table public.change_requests enable row level security;

-- Change attachments: files uploaded with a change request carry
-- its id, so their visibility can be gated on delivery (below).
alter table public.request_files
  add column if not exists change_request_id uuid
    references public.change_requests(id) on delete cascade;

comment on table public.change_requests is
  'Priced scope changes on locked orders (migration 013): client submits, claiming writer quotes, admin sets writer_pay + final_price, client pays, then the change is delivered.';
comment on column public.request_files.change_request_id is
  'Set when the file belongs to a change request; writers can only read such files once that change is paid_delivered (migration 013).';

-- =========================================================
-- RLS
-- =========================================================

drop policy if exists "Clients can view own change requests"
on public.change_requests;
create policy "Clients can view own change requests"
on public.change_requests
for select
using (user_id = auth.uid());

drop policy if exists "Admins can manage change requests"
on public.change_requests;
create policy "Admins can manage change requests"
on public.change_requests
for all
using (public.is_admin())
with check (public.is_admin());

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
);

drop policy if exists "Clients can update own change requests"
on public.change_requests;
create policy "Clients can update own change requests"
on public.change_requests
for update
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists "Writers can quote change requests on claimed jobs"
on public.change_requests;
create policy "Writers can quote change requests on claimed jobs"
on public.change_requests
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
-- WRITER VIEW (no final_price — see header)
-- =========================================================

create or replace view public.change_requests_writer as
select
  cr.id,
  cr.request_id,
  cr.note,
  cr.status,
  cr.writer_quote,
  cr.writer_pay,
  cr.created_at,
  cr.quoted_at,
  cr.decided_at,
  cr.delivered_at
from public.change_requests cr
join public.requests r on r.id = cr.request_id
where r.claimed_by = public.current_helper_id();

grant select on public.change_requests_writer to authenticated;

-- =========================================================
-- GUARD TRIGGER: who may move what
-- =========================================================

create or replace function public.guard_change_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Admins price and decide. On approval, writer_pay is the
  -- figure the admin set (defaulting to the quote) and can never
  -- exceed the writer's quote.
  if public.is_admin() then
    if new.status = 'approved' then
      new.writer_pay := least(
        coalesce(new.writer_pay, new.writer_quote),
        new.writer_quote
      );
      new.decided_at := now();
    elsif new.status = 'rejected_by_admin' then
      new.decided_at := now();
    end if;
    return new;
  end if;

  -- The claiming writer: quote or decline, nothing else moves.
  if exists (
    select 1 from public.requests r
    where r.id = old.request_id
      and r.claimed_by = public.current_helper_id()
  ) then
    if old.status = 'pending_quote'
       and new.status = 'quoted'
       and new.writer_quote is not null
       and new.writer_quote > 0
    then
      new.writer_pay := new.writer_quote;
      new.quoted_at := now();
      new.final_price := old.final_price;
      new.payment_id := old.payment_id;
      new.user_id := old.user_id;
      new.request_id := old.request_id;
      new.note := old.note;
      new.created_at := old.created_at;
      return new;
    end if;
    if old.status in ('pending_quote', 'quoted')
       and new.status = 'declined_by_writer'
    then
      new.writer_quote := old.writer_quote;
      new.writer_pay := old.writer_pay;
      new.final_price := old.final_price;
      new.payment_id := old.payment_id;
      new.user_id := old.user_id;
      new.request_id := old.request_id;
      new.note := old.note;
      new.created_at := old.created_at;
      return new;
    end if;
    raise exception 'Writers may only quote or decline a change request';
  end if;

  -- The client: cancel before approval, or mark delivered with a
  -- verified payment for the same request. Nothing else.
  if old.user_id = auth.uid() then
    if old.status in ('pending_quote', 'quoted')
       and new.status = 'cancelled'
    then
      new.writer_quote := old.writer_quote;
      new.writer_pay := old.writer_pay;
      new.final_price := old.final_price;
      new.payment_id := old.payment_id;
      new.request_id := old.request_id;
      new.note := old.note;
      new.created_at := old.created_at;
      return new;
    end if;
    if old.status = 'approved'
       and new.status = 'paid_delivered'
       and exists (
         select 1 from public.payments p
         where p.id = new.payment_id
           and p.request_id = old.request_id
           and p.status = 'verified'
       )
    then
      new.delivered_at := now();
      new.writer_quote := old.writer_quote;
      new.writer_pay := old.writer_pay;
      new.final_price := old.final_price;
      new.request_id := old.request_id;
      new.note := old.note;
      new.created_at := old.created_at;
      return new;
    end if;
    raise exception 'Clients may only cancel, or deliver with a verified payment';
  end if;

  raise exception 'Not permitted to update this change request';
end;
$$;

drop trigger if exists guard_change_request_trigger
on public.change_requests;

create trigger guard_change_request_trigger
before update on public.change_requests
for each row
execute function public.guard_change_request();

-- =========================================================
-- CHANGE FILES: hidden from writers until delivery
-- (the helper branches of the 002/005 read policies gain the
-- delivery gate; owner and admin branches are unchanged)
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
      change_request_id is null
      or exists (
        select 1 from public.change_requests cr
        where cr.id = change_request_id
          and cr.status = 'paid_delivered'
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
                and rf.change_request_id is not null
            )
            or exists (
              select 1 from public.request_files rf
              join public.change_requests cr
                on cr.id = rf.change_request_id
              where rf.file_url = name
                and cr.status = 'paid_delivered'
            )
          )
        )
      )
    )
    or public.is_admin()
  )
);
