-- StudyHuman jobs board: helper pay (30% of the order)
-- Run after 008_jobs.sql
--
-- The owner's pay rule: the writer who does a job is paid 30% of
-- the order — "the order" being the amount the client actually
-- paid, i.e. the request's VERIFIED payment (migration 003/007),
-- never the estimate. Migration 008 is already applied to the live
-- database, so this migration does not edit it; it REPLACES the
-- job_board view with the same columns and gating, plus two new
-- columns appended at the end (Postgres requires CREATE OR REPLACE
-- VIEW to keep existing columns in place and append new ones last):
--
--   * paid_amount — the amount of the request's verified payment.
--     If a request somehow has several verified payments, the
--     earliest verified one is the order. The view runs with the
--     view owner's rights, so it may read public.payments
--     internally — but it exposes ONLY this amount number: no
--     payer, no provider ids, nothing else from the payments row.
--   * helper_pay — round(paid_amount * 0.30, 2): what the writer
--     who claims this job will be paid.
--
-- Everything else is migration 008 unchanged: paid + unclaimed +
-- approved-helper/admin gating, the description scrub of the
-- "Name:"/"Email:" contact lines, and no client identity fields.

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
  and public.is_request_paid(r.id)
  and (public.is_helper() or public.is_admin());

grant select on public.job_board to authenticated;

comment on view public.job_board is
  'Paid, unclaimed requests for approved writers (migration 008), with paid_amount and helper_pay = 30% of the verified payment (migration 009). Work fields only — never client contact details.';
