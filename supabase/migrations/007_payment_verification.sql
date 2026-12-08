-- StudyHuman payment verification metadata
-- Run after 003_payments.sql
--
-- The verify-paypal Edge Function (supabase/functions/verify-paypal)
-- records WHEN a capture was verified against PayPal's API and, when
-- verification fails, WHY. The status vocabulary itself is unchanged
-- from migration 003: 'pending_verification' -> 'verified' | 'failed'.

alter table public.payments
  add column if not exists verified_at timestamptz;

alter table public.payments
  add column if not exists verification_reason text;

comment on column public.payments.verified_at is
  'Set by the verify-paypal Edge Function when the capture is verified against PayPal''s API.';
comment on column public.payments.verification_reason is
  'Why the last server-side verification did not pass (null when verified or never attempted).';
