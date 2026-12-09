-- StudyHuman expert notifications: an "Updates" feed for the
-- expert, written by the events themselves
-- Run after 018_client_acceptance.sql
--
-- Until now an expert learned about the world only by opening
-- the Jobs page and looking: a revision landing, a change
-- needing a quote, a cancellation being decided — nothing told
-- them. This migration gives every expert an Updates feed on
-- their Jobs page, fed by SECURITY DEFINER triggers on the
-- tables where those events already happen, so the feed cannot
-- be forgotten by a UI code path:
--
--   revision requested on their job        -> revision_requested
--   change requested on their job          -> change_quote_needed
--   change approved (priced)               -> change_priced
--   change paid by the client              -> change_paid
--   cancellation requested on their job    -> cancellation_requested
--   cancellation decided                   -> cancellation_decided
--   team message in their team thread      -> team_message
--   payout released                        -> payout_released
--     (written by release_payout itself, migration 020 — the
--     payout row exists before its items do, so the release
--     function is the one place that knows the final shape)
--
-- Rows are addressed to the expert's PROFILE (recipient_id) —
-- that is who signs in — and carry the helpers id alongside for
-- the payout/admin views. Bodies are composed here from stored
-- data: they name the order by its subject and service (which
-- the expert already sees on the job) and quote user text only
-- where that text is already contact-redacted before storage
-- (chat messages; notes are never quoted).
--
-- RLS: an expert reads and marks-read ONLY their own rows; the
-- team may read all (support context). There is deliberately
-- NO insert policy — the definer triggers (and release_payout)
-- are the only writers, so no client can forge an update. A
-- small guard trigger keeps a recipient's updates honest:
-- marking read may move read_at and nothing else.

create table if not exists public.expert_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  helper_id uuid references public.helpers(id) on delete cascade,
  kind text not null
    check (kind in (
      'revision_requested', 'change_quote_needed', 'change_priced',
      'change_paid', 'cancellation_requested', 'cancellation_decided',
      'team_message', 'payout_released'
    )),
  request_id uuid references public.requests(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists expert_notifications_recipient_idx
  on public.expert_notifications (recipient_id, created_at desc);

alter table public.expert_notifications enable row level security;

comment on table public.expert_notifications is
  'The expert Updates feed (migration 019): one row per event on the expert''s jobs, written only by security-definer triggers (and release_payout, migration 020). Experts read/mark-read their own rows; the team reads all.';

-- =========================================================
-- RLS
-- =========================================================

drop policy if exists "Experts can view own notifications"
on public.expert_notifications;
create policy "Experts can view own notifications"
on public.expert_notifications
for select
using (recipient_id = auth.uid() or public.is_staff());

drop policy if exists "Experts can mark own notifications read"
on public.expert_notifications;
create policy "Experts can mark own notifications read"
on public.expert_notifications
for update
using (recipient_id = auth.uid())
with check (recipient_id = auth.uid());

-- =========================================================
-- GUARD: a recipient may only move read_at
-- =========================================================

create or replace function public.guard_expert_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_staff() then
    return new;
  end if;
  if old.recipient_id = auth.uid() then
    new.recipient_id := old.recipient_id;
    new.helper_id := old.helper_id;
    new.kind := old.kind;
    new.request_id := old.request_id;
    new.body := old.body;
    new.created_at := old.created_at;
    return new;
  end if;
  raise exception 'Not permitted to update this notification';
end;
$$;

drop trigger if exists guard_expert_notification_trigger
on public.expert_notifications;

create trigger guard_expert_notification_trigger
before update on public.expert_notifications
for each row
execute function public.guard_expert_notification();

-- =========================================================
-- THE ONE WRITER: notify_expert()
-- Resolves the helper's profile and inserts the row. Every
-- trigger below funnels through here so the addressing rule
-- lives in exactly one place. A helper with no profile (an
-- orphaned application row) simply gets no update.
-- =========================================================

create or replace function public.notify_expert(
  p_helper_id uuid,
  p_kind text,
  p_request_id uuid,
  p_body text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile uuid;
begin
  if p_helper_id is null then
    return;
  end if;
  select h.profile_id into v_profile
  from public.helpers h
  where h.id = p_helper_id;
  if v_profile is null then
    return;
  end if;
  insert into public.expert_notifications
    (recipient_id, helper_id, kind, request_id, body)
  values
    (v_profile, p_helper_id, p_kind, p_request_id, p_body);
end;
$$;

-- "On “<subject>” (<service>)" — how bodies name an order. The
-- subject and service are the same fields the expert's job list
-- already shows them; no client identity is ever included.
create or replace function public.notification_order_label(p_request_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when r.id is null then 'one of your jobs'
    else '“' || coalesce(nullif(btrim(r.subject), ''), 'your job') || '”' ||
      coalesce(' (' || sc.name || ')', '')
  end
  from (select 1) one
  left join public.requests r on r.id = p_request_id
  left join public.service_categories sc on sc.id = r.service_category_id;
$$;

-- =========================================================
-- TRIGGERS: REVISIONS
-- =========================================================

create or replace function public.notify_on_revision_requested()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_helper uuid;
begin
  select r.claimed_by into v_helper
  from public.requests r
  where r.id = new.request_id;
  perform public.notify_expert(
    v_helper,
    'revision_requested',
    new.request_id,
    'A client asked for a revision on ' ||
      public.notification_order_label(new.request_id) ||
      '. Revisions are free fixes against the original instructions — upload the revised files on the job, then deliver the revision.'
  );
  return new;
end;
$$;

drop trigger if exists notify_on_revision_requested_trigger
on public.revision_requests;

create trigger notify_on_revision_requested_trigger
after insert on public.revision_requests
for each row
execute function public.notify_on_revision_requested();

-- =========================================================
-- TRIGGERS: CHANGE REQUESTS (created / priced / paid)
-- =========================================================

create or replace function public.notify_on_change_requested()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_helper uuid;
begin
  select r.claimed_by into v_helper
  from public.requests r
  where r.id = new.request_id;
  perform public.notify_expert(
    v_helper,
    'change_quote_needed',
    new.request_id,
    'A client asked for a change on ' ||
      public.notification_order_label(new.request_id) ||
      ' — it needs your quote. Open the job to price the extra work, or decline it.'
  );
  return new;
end;
$$;

drop trigger if exists notify_on_change_requested_trigger
on public.change_requests;

create trigger notify_on_change_requested_trigger
after insert on public.change_requests
for each row
execute function public.notify_on_change_requested();

create or replace function public.notify_on_change_updated()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_helper uuid;
begin
  select r.claimed_by into v_helper
  from public.requests r
  where r.id = new.request_id;

  -- Priced/approved by the team. writer_pay is the expert's OWN
  -- figure (their quote, possibly reduced) — the one number
  -- they are always allowed to see. final_price never appears.
  if old.status <> 'approved' and new.status = 'approved' then
    perform public.notify_expert(
      v_helper,
      'change_priced',
      new.request_id,
      'A change on ' || public.notification_order_label(new.request_id) ||
        ' was approved. Your pay for this change: $' ||
        to_char(coalesce(new.writer_pay, 0), 'FM999999990.00') ||
        '. It reaches you once the client pays.'
    );
  end if;

  -- Paid: the change and its files are now the expert's work.
  if old.status <> 'paid_delivered' and new.status = 'paid_delivered' then
    perform public.notify_expert(
      v_helper,
      'change_paid',
      new.request_id,
      'The client paid for the change on ' ||
        public.notification_order_label(new.request_id) ||
        ' — the change and its files are on the job for you to do.'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists notify_on_change_updated_trigger
on public.change_requests;

create trigger notify_on_change_updated_trigger
after update on public.change_requests
for each row
execute function public.notify_on_change_updated();

-- =========================================================
-- TRIGGERS: CANCELLATIONS (requested / decided)
-- =========================================================

create or replace function public.notify_on_cancellation_requested()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_helper uuid;
begin
  select r.claimed_by into v_helper
  from public.requests r
  where r.id = new.request_id;
  perform public.notify_expert(
    v_helper,
    'cancellation_requested',
    new.request_id,
    'The client has asked to cancel ' ||
      public.notification_order_label(new.request_id) ||
      ' — the StudyHuman team is deciding. Keep working unless the team tells you otherwise.'
  );
  return new;
end;
$$;

drop trigger if exists notify_on_cancellation_requested_trigger
on public.cancellation_requests;

create trigger notify_on_cancellation_requested_trigger
after insert on public.cancellation_requests
for each row
execute function public.notify_on_cancellation_requested();

create or replace function public.notify_on_cancellation_decided()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_helper uuid;
begin
  if old.status <> 'pending' or new.status not in ('approved', 'rejected') then
    return new;
  end if;
  select r.claimed_by into v_helper
  from public.requests r
  where r.id = new.request_id;
  if new.status = 'approved' then
    perform public.notify_expert(
      v_helper,
      'cancellation_decided',
      new.request_id,
      'The cancellation of ' ||
        public.notification_order_label(new.request_id) ||
        ' was approved — the order is cancelled and the job is closed.'
    );
  else
    perform public.notify_expert(
      v_helper,
      'cancellation_decided',
      new.request_id,
      'The cancellation request on ' ||
        public.notification_order_label(new.request_id) ||
        ' was declined — the order continues as normal.'
    );
  end if;
  return new;
end;
$$;

drop trigger if exists notify_on_cancellation_decided_trigger
on public.cancellation_requests;

create trigger notify_on_cancellation_decided_trigger
after update on public.cancellation_requests
for each row
execute function public.notify_on_cancellation_decided();

-- =========================================================
-- TRIGGER: TEAM MESSAGES (team <-> expert threads)
-- A team thread is a conversations row with request_id NULL
-- and helper_id set (the team-writer chat). A message from
-- anyone OTHER than the expert themselves — i.e. from the
-- team — updates the expert. The expert's own replies never
-- notify them. The quoted text is the stored body, which is
-- contact-redacted before it is stored (every chat surface
-- redacts first), so quoting it here is safe.
-- =========================================================

create or replace function public.notify_on_team_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_helper uuid;
  v_profile uuid;
begin
  select c.helper_id into v_helper
  from public.conversations c
  where c.id = new.conversation_id
    and c.request_id is null
    and c.helper_id is not null;
  if v_helper is null then
    return new;
  end if;
  select h.profile_id into v_profile
  from public.helpers h
  where h.id = v_helper;
  if v_profile is null or new.sender_id = v_profile then
    return new;
  end if;
  perform public.notify_expert(
    v_helper,
    'team_message',
    null,
    'The StudyHuman team sent you a message: “' ||
      left(new.message_body, 140) ||
      '” — reply from Messages from the team on your Jobs page.'
  );
  return new;
end;
$$;

drop trigger if exists notify_on_team_message_trigger
on public.messages;

create trigger notify_on_team_message_trigger
after insert on public.messages
for each row
execute function public.notify_on_team_message();
