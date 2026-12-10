-- Migration 022: expert applications (Thomas, 2026-12-10).
--
-- Until now the public "Become an Expert" form on the website had
-- nowhere to go: there was no backend table, so the form explained
-- that applications were not open online yet. This migration gives
-- it one. Anyone (signed in or not) may submit an application; the
-- row lands as 'pending' with no account attached. The team reads
-- and decides applications from the admin panel: approving links
-- the application to the applicant's StudyHuman account (found by
-- email — the applicant must have signed up), creates their
-- verified helpers row and gives the account the expert role;
-- rejecting just marks the row. Only staff (migration 017's
-- is_staff(): admin or staff roles) can read or change rows.

create table if not exists public.expert_applications (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  level text,
  subjects text,
  experience text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  profile_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.expert_applications enable row level security;

-- Public submission: an application may only ever be created as a
-- fresh 'pending' row with no account attached — the link to an
-- account is made by the team at approval time, never by the
-- submitter.
create policy "Anyone can submit an expert application"
on public.expert_applications
for insert
to anon, authenticated
with check (status = 'pending' and profile_id is null);

-- The team reads applications (admin panel list).
create policy "Staff can view expert applications"
on public.expert_applications
for select
to authenticated
using (public.is_staff());

-- The team decides applications (approve / reject from the panel).
create policy "Staff can update expert applications"
on public.expert_applications
for update
to authenticated
using (public.is_staff())
with check (public.is_staff());

-- Keep updated_at current, same pattern as migration 002.
drop trigger if exists touch_expert_applications_updated_at
on public.expert_applications;

create trigger touch_expert_applications_updated_at
before update on public.expert_applications
for each row
execute function public.touch_updated_at();
