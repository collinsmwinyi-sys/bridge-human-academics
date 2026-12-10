-- Migration 021: human-friendly order numbers (Thomas, 2026-12-10).
--
-- Every order (requests row) gets a short number clients and the
-- team can quote — SH-1001, SH-1002, ... — assigned automatically
-- by the database when the order is created. Existing orders are
-- numbered oldest-first so the sequence follows history. The raw
-- uuid stays the internal key; order_no is the human reference
-- shown in My orders, on the jobs board and in the admin panel.

create sequence if not exists public.requests_order_no_seq start with 1001;

alter table public.requests
  add column if not exists order_no bigint;

-- Backfill: oldest orders get the lowest numbers.
update public.requests r
set order_no = s.n
from (
  select id, 1000 + row_number() over (order by created_at, id) as n
  from public.requests
  where order_no is null
) s
where r.id = s.id;

-- The next new order continues from the highest number in use.
select setval('public.requests_order_no_seq',
  coalesce((select max(order_no) from public.requests), 1000) + 1, false);

alter table public.requests
  alter column order_no set default nextval('public.requests_order_no_seq');

alter table public.requests
  alter column order_no set not null;

create unique index if not exists requests_order_no_key
  on public.requests (order_no);

-- The jobs board shows the number too, so an expert and a client
-- quoting "SH-1007" are talking about the same order. CREATE OR
-- REPLACE VIEW keeps the existing columns in place and appends
-- order_no last (the rule migrations 009 followed).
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
  end as helper_pay,
  r.order_no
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
