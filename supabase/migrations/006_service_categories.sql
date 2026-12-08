-- StudyHuman service category rebuild
-- Run after 005_request_file_storage.sql
--
-- Renames the seeded service_categories rows (migration 001) to the
-- current six-service list. Every rename is an UPDATE by exact current
-- name, so existing requests keep pointing at the same category row —
-- only its name (and description) changes.
--
--   Research Guidance             -> Essay & Paper Writing
--   Data Analysis Guidance        -> Data Analysis & Maths
--   Presentation Support          -> PowerPoint Presentations
--   Survey Participant Recruitment -> Survey Participants
--   Writing Check                 -> AI Check & Humanizing
--
-- 'Editing and Proofreading' is renamed to 'Editing & Proofreading',
-- the name the site displays and looks up, and inserted only if a
-- database is somehow missing the row under either name.
-- 'Tutoring support' and 'Formatting and Citations' are left
-- untouched: no longer offered, but harmless for historical requests.

update public.service_categories
set name = 'Essay & Paper Writing',
    description = 'Original essays and papers written from scratch by a human writer, to the client''s brief.',
    base_price = 12
where name = 'Research Guidance';

update public.service_categories
set name = 'Data Analysis & Maths',
    description = 'Data analysis and maths worked through and explained: SPSS, R, Stata, Python, statistics.',
    base_price = 15
where name = 'Data Analysis Guidance';

update public.service_categories
set name = 'PowerPoint Presentations',
    description = 'PowerPoint presentations: clear, well-structured slides with speaker notes.',
    base_price = 8
where name = 'Presentation Support';

update public.service_categories
set name = 'Survey Participants',
    description = 'Ethical recruitment of survey participants for research.',
    base_price = 0.75
where name = 'Survey Participant Recruitment';

update public.service_categories
set name = 'AI Check & Humanizing',
    description = 'Human review of writing for AI-like patterns and originality risks, plus humanizing that keeps the writer''s voice.',
    base_price = 6
where name = 'Writing Check';

update public.service_categories
set name = 'Editing & Proofreading',
    description = 'Human editing, proofreading, clarity, and structure support.',
    base_price = 6
where name = 'Editing and Proofreading';

insert into public.service_categories (name, description, base_price)
select 'Editing & Proofreading',
       'Human editing, proofreading, clarity, and structure support.',
       6
where not exists (
  select 1 from public.service_categories
  where name in ('Editing & Proofreading', 'Editing and Proofreading')
);
