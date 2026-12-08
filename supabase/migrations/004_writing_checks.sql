-- StudyHuman writing checks
-- Run after 003_payments.sql
--
-- Detail rows for Writing Check submissions (src/routes/ai-writing-check.tsx,
-- via src/lib/data.ts submitWritingCheck). The submission itself is a
-- normal row in "requests" under the seeded "Writing Check" service
-- category — the same shape as survey recruitment, whose details live
-- in "survey_requests". This table holds what "requests" has no column
-- for: the type of review asked for, the writing itself, and the
-- reviewer's instructions. An uploaded file is still shared by email
-- (uploads are not wired — see BACKEND_SETUP.md), so only its name is
-- recorded here.

create table if not exists public.writing_checks (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  review_type text,
  writing_text text,
  instructions text,
  file_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.writing_checks enable row level security;

-- Same ownership pattern as survey_requests (migration 002): access
-- follows ownership of the parent request.
create policy "Users can view writing checks for own requests"
on public.writing_checks
for select
using (
  public.is_request_owner(request_id)
  or public.is_request_helper(request_id)
  or public.is_admin()
);

create policy "Users can create writing checks for own requests"
on public.writing_checks
for insert
with check (
  public.is_request_owner(request_id)
  or public.is_admin()
);

create policy "Users can update writing checks for own requests"
on public.writing_checks
for update
using (
  public.is_request_owner(request_id)
  or public.is_admin()
)
with check (
  public.is_request_owner(request_id)
  or public.is_admin()
);

create policy "Users can delete writing checks for own requests"
on public.writing_checks
for delete
using (
  public.is_request_owner(request_id)
  or public.is_admin()
);

-- Keep updated_at current, same pattern as migration 002.
drop trigger if exists touch_writing_checks_updated_at
on public.writing_checks;

create trigger touch_writing_checks_updated_at
before update on public.writing_checks
for each row
execute function public.touch_updated_at();
