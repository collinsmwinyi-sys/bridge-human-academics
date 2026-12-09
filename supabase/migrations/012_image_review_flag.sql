-- StudyHuman picture checks: review flag for image uploads
-- Run after 011_order_files.sql
--
-- Pictures are checked before upload (see FOLLOW_UP.md): the
-- file name is scanned for contact details, and where the
-- browser offers text detection the image itself is OCR-scanned
-- and rejected if contact details are recognised. Where no text
-- detection exists, the image still uploads — but it must not
-- pretend to have been OCR-checked. This flag is that honesty:
-- needs_review is set on image rows that were uploaded WITHOUT
-- an OCR pass, so a human can review them. Non-image files and
-- OCR-passed images keep the default false.

alter table public.request_files
  add column if not exists needs_review boolean not null default false;

comment on column public.request_files.needs_review is
  'True when an image was uploaded without an OCR contact check (no text detection available in the uploader''s browser) and is subject to human review (migration 012).';
