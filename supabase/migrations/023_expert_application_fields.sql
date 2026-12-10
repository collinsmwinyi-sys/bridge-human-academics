-- Migration 023: expert applications keep every field the form asks
-- for (Thomas, 2026-12-10).
--
-- Migration 022 stored only name/email/level/subjects/experience,
-- but the Become an Expert form also asks for country, an hourly
-- rate, an optional project rate and preferred services — those
-- answers were silently dropped on submit. They are stored now,
-- and the admin panel shows them with the application.

alter table public.expert_applications
  add column if not exists country text,
  add column if not exists hourly_rate numeric(10,2),
  add column if not exists project_rate numeric(10,2),
  add column if not exists preferred_services text;
