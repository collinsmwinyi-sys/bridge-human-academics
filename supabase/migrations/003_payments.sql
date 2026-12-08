-- StudyHuman payments (PayPal Checkout)
-- Run after 002_security_hardening.sql
--
-- One row per PayPal capture recorded by the frontend (src/lib/data.ts
-- recordPayment, docs/ static edition). A client-side capture is NOT
-- proof of payment: rows start as 'pending_verification', and only a
-- server-side verification step — a Supabase Edge Function or the VPS
-- server checking the capture against PayPal's API with the secret
-- key — may move a row to 'verified' or 'failed'. See FOLLOW_UP.md.

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid references public.requests(id) on delete set null,
  provider text not null default 'paypal',
  provider_order_id text,
  provider_capture_id text,
  amount numeric(10,2) not null check (amount > 0),
  currency text not null default 'USD',
  status text not null default 'pending_verification'
    check (status in ('pending_verification', 'verified', 'failed', 'refunded')),
  payer_email text,
  raw_capture jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.payments enable row level security;

create policy "Users can record own payments"
on public.payments
for insert
with check (user_id = auth.uid());

create policy "Users can view own payments"
on public.payments
for select
using (user_id = auth.uid() or public.is_admin());

-- Deliberately no update/delete policies for regular users: status
-- changes (verification, refunds) are made server-side with the
-- service role, which bypasses RLS.

-- Keep updated_at current on those server-side status changes, same
-- pattern as migration 002.
drop trigger if exists touch_payments_updated_at
on public.payments;

create trigger touch_payments_updated_at
before update on public.payments
for each row
execute function public.touch_updated_at();
