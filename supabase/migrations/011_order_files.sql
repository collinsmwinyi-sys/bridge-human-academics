-- StudyHuman order files: the claiming writer can upload
-- Run after 010_job_completion.sql
--
-- Migration 005 created the private 'request-files' bucket with
-- the path convention {owner_user_id}/{request_id}/{file name},
-- and read access for the request's owner, its helper (via
-- requests.helper_id, which the claim flow sets to the claimer)
-- and admins. That already lets the claiming writer READ and
-- download the client's files, and create signed URLs for them.
--
-- What 005 does not allow is the writer ADDING a file: its
-- storage INSERT policy only accepts uploads under the uploader's
-- own id, and the request_files INSERT policy (migration 002)
-- only accepts the request's owner. A writer uploading a
-- deliverable does both under the OWNER's path (the 005
-- convention) with their own uploader id on the metadata row.
--
-- This migration adds exactly those two INSERT permissions, each
-- keyed on the request's claimed_by = current_helper_id() — the
-- claiming writer only, nobody else. Read, delete and every other
-- policy are untouched, and access is never widened beyond the
-- claimer.

-- =========================================================
-- STORAGE: CLAIMING WRITER CAN UPLOAD DELIVERABLES
-- =========================================================

drop policy if exists "Claiming writers can upload request files"
on storage.objects;

create policy "Claiming writers can upload request files"
on storage.objects
for insert
with check (
  bucket_id = 'request-files'
  and exists (
    select 1 from public.requests r
    where r.id::text = (storage.foldername(name))[2]
      and r.user_id::text = (storage.foldername(name))[1]
      and r.claimed_by = public.current_helper_id()
  )
);

-- =========================================================
-- METADATA: CLAIMING WRITER CAN REGISTER THEIR UPLOADS
-- =========================================================

drop policy if exists "Writers can add files to jobs they claimed"
on public.request_files;

create policy "Writers can add files to jobs they claimed"
on public.request_files
for insert
with check (
  user_id = auth.uid()
  and exists (
    select 1 from public.requests r
    where r.id = request_id
      and r.claimed_by = public.current_helper_id()
  )
);
