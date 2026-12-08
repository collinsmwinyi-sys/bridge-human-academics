-- StudyHuman request file storage
-- Run after 004_writing_checks.sql
--
-- The bucket behind the request_files table (migration 001). Files
-- uploaded through the request flows (src/lib/data.ts
-- uploadRequestFile) live in a PRIVATE bucket named 'request-files'
-- under the path {user_id}/{request_id}/{file name}, and each upload
-- is registered as a row in public.request_files whose file_url is
-- that storage path (not a public URL — the bucket is private, so
-- files are only reachable through these policies or a signed URL).
--
-- Creating the bucket here is a plain insert into storage.buckets,
-- which works from the SQL Editor. If a project's SQL access to the
-- storage schema is restricted, create the bucket by hand instead —
-- Dashboard → Storage → New bucket, name 'request-files', Public
-- bucket OFF — and run only the policies below (BACKEND_SETUP.md).

insert into storage.buckets (id, name, public)
values ('request-files', 'request-files', false)
on conflict (id) do nothing;

-- Who may touch an object follows the same ownership rules as the
-- request_files table (migration 002): the request's owner, the
-- request's helper, and admins. Path segments are compared as text
-- ((storage.foldername(name))[1] is the owner's user id, [2] the
-- request id) so no cast can fail inside a policy.

drop policy if exists "Request participants can read request files"
on storage.objects;

create policy "Request participants can read request files"
on storage.objects
for select
using (
  bucket_id = 'request-files'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (
      select 1 from public.requests r
      where r.id::text = (storage.foldername(name))[2]
      and (
        r.user_id = auth.uid()
        or public.is_request_helper(r.id)
      )
    )
    or public.is_admin()
  )
);

drop policy if exists "Request owners can upload request files"
on storage.objects;

create policy "Request owners can upload request files"
on storage.objects
for insert
with check (
  bucket_id = 'request-files'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Request owners can delete request files"
on storage.objects;

create policy "Request owners can delete request files"
on storage.objects
for delete
using (
  bucket_id = 'request-files'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.is_admin()
  )
);
