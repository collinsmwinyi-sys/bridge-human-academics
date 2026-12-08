# StudyHuman Backend Setup

StudyHuman's backend is Supabase (Postgres + Auth + Row Level Security).
The frontend is already wired to it — this document is the exact setup
needed to switch a deployment from local demo mode to the live backend.

## How the wiring works

- `src/lib/supabase.ts` creates the Supabase client from two public env
  vars. If either is missing it exports `null` instead of throwing, and
  the app runs in **local demo mode**.
- `src/lib/data.ts` is the only place that writes data:
  - `submitHelpRequest()` → inserts into `requests`
    (Request Help form, `src/routes/request-help.tsx`)
  - `submitSurveyRequest()` → inserts into `requests` + `survey_requests`
    (Survey Recruitment form, `src/routes/survey-recruitment.tsx`)
  - `submitWritingCheck()` → inserts into `requests` (seeded
    "Writing Check" category) + `writing_checks` (migration 004)
    (AI Writing Check form, `src/routes/ai-writing-check.tsx`).
  - `uploadRequestFile()` → uploads a request form's file to the
    private `request-files` Storage bucket (migration 005) and
    registers it in `request_files`. `submitHelpRequest()` and
    `submitWritingCheck()` call it after their insert when a file
    was chosen; an upload failure surfaces as a warning, not a lost
    submission. In demo mode no upload happens — only the file name
    is recorded, as before.
  - `signUpWithEmail()` / `signInWithEmail()` → Supabase Auth
    (Register / Log in forms). Sign-up passes `full_name` in user
    metadata; the `handle_new_user` trigger (migration 001) creates the
    matching `profiles` row.
  - `listMyRequests()` → reads the user's own `requests` rows for
    the dashboard's "My requests" list (the browser's locally
    recorded submissions in demo mode).
  - Messages: in configured mode the Messages page reads real
    conversations via `listMyConversations()` /
    `listConversationMessages()` and sends into the open
    conversation via `sendConversationMessage()`. In demo mode the
    page keeps its sample threads, and `sendSupportMessage()` still
    persists anything sent there to the user's support
    `conversations` / `messages` rows once a backend exists.
  - `recordPayment()` → records PayPal captures (from
    `src/lib/payments.ts`) into `payments` with status
    `pending_verification` — a browser-side capture is never treated
    as verified payment; see the Payments section below.
  - `listMyPayments()` → reads the user's own `payments` rows for
    the dashboard's "My payments" list (locally recorded payments in
    demo mode). The static edition shows the same list in its
    request view, from the backend when a session exists on the
    device, otherwise from its local records.
- In demo mode the same functions save to `localStorage`
  (`studyhuman_local_requests_v1`, `studyhuman_local_survey_requests_v1`,
  `studyhuman_local_writing_checks_v1`)
  and the forms behave exactly as they did before the backend existed.

## Static edition (docs/)

The GitHub Pages edition mirrors the same behaviour without a build
step. `docs/content.json` carries a `supabase` block:

```json
"supabase": { "url": "", "anonKey": "" }
```

- Both values empty (the default) → **demo mode**: the request form
  prepares an email enquiry exactly as it always has, and no request
  leaves the browser.
- Both values set → the unified request form and the Writing Check
  form also store submissions in the same tables, using plain
  `fetch` against the Supabase REST and Auth endpoints: an anonymous
  session (stored in `localStorage` and refreshed when expired), a
  `service_categories` lookup by name, then inserts into `requests`
  (plus `survey_requests` for survey recruitment, or `writing_checks`
  for the Writing Check form) with the same payload shape as
  `src/lib/data.ts`. Because the static edition has no accounts, the
  visitor's name and email are carried in the request `description`
  text. If a submission fails for any reason, the form falls back to
  the email enquiry so the visitor is never stuck. (The static
  Writing Check form has no file input — files still travel by
  email there; the app's forms upload for real.)
- The block is editable in the Control Panel (`docs/admin.html`,
  "Connections (backend & payments)" card) along with `paypalClientId`
  — no hand-editing of the JSON needed. The panel edits the loaded
  JSON in place and downloads it whole.
- Anonymous sign-ins must be enabled in the Supabase project (step 3
  below) for static-edition submissions to work; without them the
  form quietly stays on the email route.
- Payments mirror the app: with `paypalClientId` set in
  `content.json`, PayPal captures are recorded into the `payments`
  table when the backend is configured, otherwise into `localStorage`
  (`studyhuman_local_payments_v1`) — always as
  `pending_verification`.

## Environment variables

Create `.env.local` (see `.env.example`) or set the variables in the
hosting platform:

```
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

Use the Project URL and the anon/publishable key from
Supabase → Project Settings → API. The frontend must only ever use the
anon key — never put a `service_role` key in frontend code or env vars
that ship to the browser.

## Setup steps (owner)

1. Create a Supabase project at https://supabase.com.
2. Open the project's SQL Editor and run, in order:
   - `supabase/migrations/001_studyhuman_backend.sql`
   - `supabase/migrations/002_security_hardening.sql`
   - `supabase/migrations/003_payments.sql`
   - `supabase/migrations/004_writing_checks.sql`
   - `supabase/migrations/005_request_file_storage.sql` — creates the
     private `request-files` Storage bucket and its access policies.
     The bucket is a plain insert into `storage.buckets`; if the SQL
     Editor refuses writes to the `storage` schema, create the bucket
     by hand instead (Dashboard → Storage → New bucket, name
     `request-files`, **Public bucket off**) and run only the policy
     statements from that file.
3. In Supabase → Authentication → Sign In / Providers, enable
   **Anonymous sign-ins** if visitors should be able to submit a help
   request without an account. Row Level Security requires every
   `requests` row to belong to an auth user (`user_id = auth.uid()`), so
   without anonymous sign-ins, request forms will ask the visitor to log
   in or register first (the forms already handle this with a clear
   message).
4. Decide on email confirmation (Authentication → Providers → Email).
   If confirmation is on, new users must click the emailed link before
   their first sign-in; the Register form tells them this.
5. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` and redeploy /
   restart the dev server.
6. Test: register an account, submit a help request, and confirm rows
   appear in `profiles` and `requests` in the Supabase Table Editor.

## Tables (from the migrations)

- `profiles` — one row per auth user (created by trigger)
- `helpers` — helper directory (public can read verified helpers)
- `service_categories` — seeded list of services used by the request form
- `requests` — help requests and survey requests
- `survey_requests` — survey-specific details, one row per survey request
- `request_files` — one row per uploaded file; `file_url` holds the
  object's path in the private `request-files` Storage bucket
  (migration 005), not a public URL
- `conversations`, `messages` — messaging and support conversations
- `reviews` — helper reviews
- `payments` — PayPal captures recorded by the frontend (migration
  003), always starting as `pending_verification`
- `writing_checks` — Writing Check review payloads (review type, the
  writing, instructions), one row per Writing Check `requests` row
  (migration 004)

All tables have Row Level Security enabled (migration 001, hardened in
002). Students can only see and modify their own rows; admins (profiles
with role `admin`) can manage everything.

## Not wired yet

- **Admin Control Panel.** `src/routes/admin.tsx` still runs on
  browser `localStorage` (live-chat demo data). It does not read
  Supabase yet.
- **Payment verification.** PayPal Checkout itself is wired (next
  section); what does not exist yet is the server-side step that
  verifies captures against PayPal's API before a payment counts as
  verified — see FOLLOW_UP.md item 2.

## Payments (PayPal Checkout)

- `src/lib/payments.ts` loads the PayPal JS SDK only when
  `VITE_PAYPAL_CLIENT_ID` is set (sandbox client ID for testing, live
  for production) and renders Smart Buttons — PayPal account or guest
  card — after a request is submitted, in both the Request Help flow
  (charging the entered budget) and the Survey Recruitment flow
  (charging the computed survey total: the pricing module's
  per-participant estimate plus the entered participant incentives).
  The static edition does the same when `paypalClientId` is set in
  `docs/content.json`, at the request confirmation.
- Charges are always **USD** (PayPal does not transact in KES).
- On approval the order is captured in the browser and recorded via
  `recordPayment()` with status `pending_verification`. That status
  is deliberate: client-side capture alone is not proof of payment.
- The client ID is a public identifier and safe in frontend code.
  The PayPal **secret** key belongs only to the future server-side
  verification step — never put it in env vars that ship to the
  browser or in `docs/content.json`.
