-- StudyHuman staff roles: the team can run operations; the
-- owner keeps team management, prices and payments
-- Run after 016_conversation_select_policy_fix.sql
--
-- The owner's rule (2026-12-09):
--   - The owner admin can add STAFF accounts.
--   - Staff can do EVERYTHING in the admin panel EXCEPT:
--       (1) team management — adding/removing staff, changing
--           staff/admin roles;
--       (2) site prices;
--       (3) payment settings.
--     Those three stay owner-only, enforced HERE (RLS policies
--     and guard triggers), not just hidden in the panel.
--   - Staff approving new writers (helpers) IS allowed.
--   - Staff replies to clients still appear as "StudyHuman
--     team" — nothing about the chat code changes; staff simply
--     gain access to the same conversations/messages policies.
--
-- What this migration does:
--   1. Adds 'staff' to the user_role enum and a new helper
--      public.is_staff() (role 'admin' or 'staff'), mirroring
--      is_admin()'s shape. All role comparisons in this file go
--      through ::text so the migration never has to USE the new
--      enum value inside the transaction that creates it.
--   2. Widens OPERATIONS access from is_admin() to is_staff():
--      profiles reads, helpers, requests (+ its guard), survey
--      details, writing checks, request files (table + storage),
--      conversations, messages, reviews, change requests (+ its
--      guard), revision requests (+ its guard), cancellation
--      requests (+ its guard), and the job_board view. Every
--      recreated policy/guard keeps its other conditions
--      byte-for-byte from the migration that last defined it.
--   3. Keeps OWNER-ONLY:
--      - payments policies (003) — untouched: payment data and
--        settings are the owner's. The ONE team window onto
--        payment data is the cancelled_paid_orders view
--        (section 14): it exposes exactly the refund checklist
--        (cancelled orders with a verified payment — reference,
--        subject, service, client name, amount, currency,
--        payment dates) and nothing else, gated by is_staff()
--        inside the view itself. The payments TABLE policies
--        do not widen, and the panel reads the list from the
--        view for owner and staff alike.
--        (Owner decision 2026-12-09: staff CAN see the
--        cancelled-paid refund list.)
--      - service_categories management (001) — untouched: base
--        prices are site prices.
--      - "Admins can manage profiles" (002) — untouched: the
--        general profile write path IS role management.
--   4. Role changes: replaces guard_profile_sensitive_fields
--      (002) so a role change RAISES unless the caller is an
--      admin — with ONE exception: a staff (or admin) caller may
--      set ANOTHER profile's role from 'student' to 'helper'
--      (writer approval). A narrow new UPDATE policy ("Staff can
--      approve writers") lets that one move reach the guard;
--      its WITH CHECK accepts only the 'helper' result.
--      The guard does not fire when auth.uid() is null, so SQL
--      Editor / service-role / postgres maintenance can always
--      repair roles by hand.
--
-- Policy names are kept identical to the migrations that created
-- them ("Admins can manage …" etc.) to avoid churn; the name is
-- cosmetic — the expression is what changes.

-- =========================================================
-- 1. THE 'staff' ROLE + is_staff()
-- =========================================================

alter type public.user_role add value if not exists 'staff';

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role::text in ('admin', 'staff')
  );
$$;

comment on function public.is_staff() is
  'True when the caller is on the StudyHuman team: profile role admin (owner) or staff (migration 017). Operations access keys on this; team management, prices and payments stay is_admin() only.';

-- =========================================================
-- 2. PROFILES: staff read all; role changes guarded (below)
-- =========================================================

drop policy if exists "Users can view own profile"
on public.profiles;

create policy "Users can view own profile"
on public.profiles
for select
using (id = auth.uid() or public.is_staff());

-- "Admins can manage profiles" (002) is deliberately NOT
-- recreated: it stays is_admin() only — it is the role-
-- management write path.

-- The one staff write on profiles: approving a writer. The
-- USING admits only students (never staff/admin rows, never
-- the caller's own row), and the WITH CHECK accepts only the
-- 'helper' result, so this policy can only ever perform that
-- one move. The guard trigger in section 3 enforces the same
-- rule a second time.
drop policy if exists "Staff can approve writers"
on public.profiles;

create policy "Staff can approve writers"
on public.profiles
for update
using (
  public.is_staff()
  and role::text = 'student'
  and id <> auth.uid()
)
with check (
  role::text = 'helper'
);

-- =========================================================
-- 3. ROLE-CHANGE GUARD (replaces 002's silent freeze)
-- =========================================================
-- 002's guard silently reset role/email for non-admins. The
-- role part is replaced by a loud rule: a role CHANGE raises
-- unless the caller is an admin, or a team member approving a
-- student as a helper. Email/created_at stay frozen for
-- non-admins exactly as in 002. auth.uid() null (SQL Editor,
-- service role) never fires the rule.

create or replace function public.guard_profile_sensitive_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null then
    if new.role is distinct from old.role then
      if public.is_admin() then
        -- The owner admin may change any role (promote to
        -- staff/admin, demote, approve writers).
        null;
      elsif public.is_staff()
         and old.id <> auth.uid()
         and old.role::text = 'student'
         and new.role::text = 'helper'
      then
        -- Writer approval: a team member turning a student
        -- account into a helper. Nothing else about staff or
        -- admin roles can move through here.
        null;
      else
        raise exception 'Only a StudyHuman admin may change profile roles (staff may only approve a student as a helper)';
      end if;
    end if;

    if not public.is_admin() then
      new.email = old.email;
      new.created_at = old.created_at;
    end if;
  end if;

  new.updated_at = now();

  return new;
end;
$$;

-- The trigger itself is 002's, unchanged (it already points at
-- this function); restated so this migration is self-contained.
drop trigger if exists guard_profile_sensitive_fields_trigger
on public.profiles;

create trigger guard_profile_sensitive_fields_trigger
before update on public.profiles
for each row
execute function public.guard_profile_sensitive_fields();

-- =========================================================
-- 4. HELPERS: staff can see unverified rows and manage them
-- (writer approval is a staff job)
-- =========================================================

drop policy if exists "Public can view verified helpers"
on public.helpers;

create policy "Public can view verified helpers"
on public.helpers
for select
using (is_verified = true or public.is_staff());

drop policy if exists "Admins can manage helpers"
on public.helpers;

create policy "Admins can manage helpers"
on public.helpers
for all
using (public.is_staff())
with check (public.is_staff());

-- =========================================================
-- 5. REQUESTS: staff operate orders
-- =========================================================

drop policy if exists "Admins can manage requests"
on public.requests;

create policy "Admins can manage requests"
on public.requests
for all
using (public.is_staff())
with check (public.is_staff());

-- The request guard (015's full text) bypassed admins so their
-- updates were not frozen/raised; staff need the same bypass
-- or the widened policy above would still be blocked by the
-- guard for any order that is not their own. ONLY the gate
-- changes: is_admin() -> is_staff(). Every branch is 015's,
-- unchanged.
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

    -- Cancel branch (migration 015, unchanged): the order's owner
    -- cancelling their own order BEFORE work starts — the order
    -- is still unclaimed and neither completed nor already
    -- cancelled. Only the status moves; every other field forced
    -- unchanged.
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
-- 6. SURVEY DETAILS + WRITING CHECKS (order detail rows)
-- =========================================================

drop policy if exists "Users can view related survey requests"
on public.survey_requests;

create policy "Users can view related survey requests"
on public.survey_requests
for select
using (
  public.is_request_owner(request_id)
  or public.is_request_helper(request_id)
  or public.is_staff()
);

drop policy if exists "Users can create survey details for own requests"
on public.survey_requests;

create policy "Users can create survey details for own requests"
on public.survey_requests
for insert
with check (
  public.is_request_owner(request_id)
  or public.is_staff()
);

drop policy if exists "Users can update survey details for own requests"
on public.survey_requests;

create policy "Users can update survey details for own requests"
on public.survey_requests
for update
using (
  public.is_request_owner(request_id)
  or public.is_staff()
)
with check (
  public.is_request_owner(request_id)
  or public.is_staff()
);

drop policy if exists "Users can delete survey details for own requests"
on public.survey_requests;

create policy "Users can delete survey details for own requests"
on public.survey_requests
for delete
using (
  public.is_request_owner(request_id)
  or public.is_staff()
);

drop policy if exists "Users can view writing checks for own requests"
on public.writing_checks;

create policy "Users can view writing checks for own requests"
on public.writing_checks
for select
using (
  public.is_request_owner(request_id)
  or public.is_request_helper(request_id)
  or public.is_staff()
);

drop policy if exists "Users can create writing checks for own requests"
on public.writing_checks;

create policy "Users can create writing checks for own requests"
on public.writing_checks
for insert
with check (
  public.is_request_owner(request_id)
  or public.is_staff()
);

drop policy if exists "Users can update writing checks for own requests"
on public.writing_checks;

create policy "Users can update writing checks for own requests"
on public.writing_checks
for update
using (
  public.is_request_owner(request_id)
  or public.is_staff()
)
with check (
  public.is_request_owner(request_id)
  or public.is_staff()
);

drop policy if exists "Users can delete writing checks for own requests"
on public.writing_checks;

create policy "Users can delete writing checks for own requests"
on public.writing_checks
for delete
using (
  public.is_request_owner(request_id)
  or public.is_staff()
);

-- =========================================================
-- 7. REQUEST FILES (table + storage): staff operate orders
-- (014's read policies verbatim, admin arm widened; 002's
-- add/delete policies likewise)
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
  or public.is_staff()
);

drop policy if exists "Request owners can add files"
on public.request_files;

create policy "Request owners can add files"
on public.request_files
for insert
with check (
  (
    user_id = auth.uid()
    and public.is_request_owner(request_id)
  )
  or public.is_staff()
);

drop policy if exists "Request owners can delete files"
on public.request_files;

create policy "Request owners can delete files"
on public.request_files
for delete
using (
  public.is_request_owner(request_id)
  or public.is_staff()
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
    or public.is_staff()
  )
);

drop policy if exists "Request owners can delete request files"
on storage.objects;

create policy "Request owners can delete request files"
on storage.objects
for delete
using (
  bucket_id = 'request-files'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.is_staff()
  )
);

-- =========================================================
-- 8. CONVERSATIONS + MESSAGES: staff run support chats
-- (replies still display to clients as "StudyHuman team" —
-- that label is the client's UI, not the sender's identity)
-- =========================================================

drop policy if exists "Participants can view conversations"
on public.conversations;

create policy "Participants can view conversations"
on public.conversations
for select
using (
  student_id = auth.uid()
  or support_admin_id = auth.uid()
  or helper_id = public.current_helper_id()
  or public.is_staff()
);

drop policy if exists "Admins can manage conversations"
on public.conversations;

create policy "Admins can manage conversations"
on public.conversations
for all
using (public.is_staff())
with check (public.is_staff());

drop policy if exists "Participants can view messages"
on public.messages;

create policy "Participants can view messages"
on public.messages
for select
using (
  public.is_conversation_participant(conversation_id)
  or public.is_staff()
);

drop policy if exists "Participants can send messages"
on public.messages;

create policy "Participants can send messages"
on public.messages
for insert
with check (
  sender_id = auth.uid()
  and (
    public.is_conversation_participant(conversation_id)
    or public.is_staff()
  )
);

-- =========================================================
-- 9. REVIEWS: moderation is operations
-- =========================================================

drop policy if exists "Public can view public reviews"
on public.reviews;

create policy "Public can view public reviews"
on public.reviews
for select
using (is_public = true or public.is_staff());

drop policy if exists "Admins can manage reviews"
on public.reviews;

create policy "Admins can manage reviews"
on public.reviews
for all
using (public.is_staff())
with check (public.is_staff());

-- =========================================================
-- 10. CHANGE REQUESTS: staff price and decide
-- (per-change pricing is operations — the writer_pay reduction
-- + platform fee flow. SITE prices stay owner-only, section 12
-- note. The guard's first branch widens; every other branch is
-- 013's, unchanged.)
-- =========================================================

drop policy if exists "Admins can manage change requests"
on public.change_requests;

create policy "Admins can manage change requests"
on public.change_requests
for all
using (public.is_staff())
with check (public.is_staff());

create or replace function public.guard_change_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Team members price and decide. On approval, writer_pay is
  -- the figure the team set (defaulting to the quote) and can
  -- never exceed the writer's quote.
  if public.is_staff() then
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

-- =========================================================
-- 11. REVISION REQUESTS: staff are unrestricted, like admins
-- =========================================================

drop policy if exists "Admins can manage revision requests"
on public.revision_requests;

create policy "Admins can manage revision requests"
on public.revision_requests
for all
using (public.is_staff())
with check (public.is_staff());

create or replace function public.guard_revision_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_staff() then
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

-- =========================================================
-- 12. CANCELLATION REQUESTS: staff decide
-- =========================================================

drop policy if exists "Admins can manage cancellation requests"
on public.cancellation_requests;

create policy "Admins can manage cancellation requests"
on public.cancellation_requests
for all
using (public.is_staff())
with check (public.is_staff());

create or replace function public.guard_cancellation_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_staff() then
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

-- cancel_request_on_approval (015) needs no change: it fires on
-- the status move itself, and the requests update it performs
-- runs under the decider's call — the widened request guard
-- (section 5) now skips team members, so a staff approval
-- cancels the order exactly as an admin approval does.

-- =========================================================
-- 13. JOB BOARD: staff see the board (015's view, gate widened)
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
  and (public.is_helper() or public.is_staff());

grant select on public.job_board to authenticated;

comment on view public.job_board is
  'Paid, unclaimed, unfinished requests for approved writers (migration 008), with paid_amount and helper_pay = 30% of the verified payment (migration 009); cancelled and completed requests are excluded (migration 015); the whole StudyHuman team (admin + staff) may also view it (migration 017). Work fields only — never client contact details.';

-- =========================================================
-- 14. CANCELLED PAID ORDERS: the team's refund-checklist view
-- =========================================================
-- The refund checklist — orders cancelled after a verified
-- payment, which the team checks against PayPal for manual
-- refunds — is built from the payments table, and the payments
-- policies stay owner-only (section 15). The owner's decision
-- (2026-12-09) is that staff see this list, so it gets its own
-- narrow view, following the job_board pattern (008/009/015):
-- the view runs as its owner, the team gate sits INSIDE the
-- WHERE (public.is_staff() — admins qualify, since is_staff()
-- covers admin + staff), so a non-team caller gets zero rows
-- even with the grant below. It exposes ONLY the checklist
-- fields — no provider ids, no payer email, no raw capture —
-- and it is the single staff window onto payment data.

create or replace view public.cancelled_paid_orders as
select
  r.id as request_id,
  r.subject,
  sc.name as service,
  cl.full_name as client_name,
  pay.amount,
  pay.currency,
  pay.created_at as payment_created_at,
  pay.verified_at as payment_verified_at
from public.requests r
left join public.service_categories sc
  on sc.id = r.service_category_id
left join public.profiles cl
  on cl.id = r.user_id
join lateral (
  select p.amount, p.currency, p.created_at, p.verified_at
  from public.payments p
  where p.request_id = r.id
    and p.status = 'verified'
  order by p.verified_at asc nulls last, p.created_at asc
  limit 1
) pay on true
where r.status = 'cancelled'
  and public.is_staff();

grant select on public.cancelled_paid_orders to authenticated;

comment on view public.cancelled_paid_orders is
  'The refund checklist: orders cancelled after a verified payment, with the earliest verified payment''s amount, currency and dates (migration 017). Visible to the StudyHuman team only — the is_staff() gate is inside the view, so other callers get zero rows. The payments table itself stays owner-only; this view is the single team window onto exactly this list.';

-- =========================================================
-- 15. KEPT OWNER-ONLY (no statements — recorded for audit)
-- =========================================================
-- - public.payments policies (003): "Users can view own
--   payments" keeps its is_admin() arm; there are still no
--   staff update/delete paths, and no staff SELECT on the
--   table itself — the team's only window onto payment data
--   is the cancelled_paid_orders view (section 14).
--   Payment data/settings = owner.
-- - public.service_categories "Admins can manage service
--   categories" (001): keeps is_admin() — base_price is a site
--   price.
-- - public.profiles "Admins can manage profiles" (002): keeps
--   is_admin() — the unrestricted profile write path is role
--   management.
-- - public.is_admin() itself: unchanged; it remains the test
--   for the three owner-only areas above.
