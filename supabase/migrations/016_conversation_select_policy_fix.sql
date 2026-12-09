-- StudyHuman chat fix: a conversation could never be created
-- Run after 015_client_cancellations.sql
--
-- THE BUG (found live 2026-12-09, reproduced in the SQL Editor):
-- the site creates conversations with PostgREST
-- INSERT ... RETURNING (Prefer: return=representation). Postgres
-- checks the returned row against the table's SELECT policies.
-- The SELECT policy on conversations was
--   using (public.is_conversation_participant(id) or public.is_admin())
-- and is_conversation_participant() answers by SELECTing from
-- public.conversations itself. A policy subquery reads the
-- statement's starting snapshot, so the row being inserted is
-- invisible to it: the function answers false for every new
-- conversation, the RETURNING check fails, and the insert dies
-- with 42501 — even though the INSERT policy itself passes (a
-- bare INSERT without RETURNING succeeds). Net effect: no chat
-- (support or per-order) could EVER be created; the conversations
-- and messages tables sat at 0 rows while every other part of
-- the chat worked.
--
-- THE FIX: the conversations SELECT policy stops calling the
-- self-referencing function and compares the candidate row's
-- OWN columns instead — exactly the same participant rule
-- (the conversation's student, its assigned helper, its support
-- admin, or an admin), evaluated against the row itself, which
-- is what RETURNING checks need. is_conversation_participant()
-- itself is NOT changed: the messages policies call it with a
-- conversation_id for a conversation that already exists and is
-- committed, where the lookup works correctly.

drop policy if exists "Participants can view conversations"
on public.conversations;

create policy "Participants can view conversations"
on public.conversations
for select
using (
  student_id = auth.uid()
  or support_admin_id = auth.uid()
  or helper_id = public.current_helper_id()
  or public.is_admin()
);
