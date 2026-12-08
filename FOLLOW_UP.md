# StudyHuman — Follow-up items blocked on the owner / external accounts

Everything buildable in this repo has been built (privacy & terms pages,
honest launch copy, Supabase wiring with a local-demo fallback,
PayPal Checkout wiring in sandbox/config-gated mode, README).
The items below cannot be finished from the code side — each needs an
account, a payment, a credential, or real-world content from the owner.

## 1. Supabase project (backend go-live)

The database schema, security policies, and all app wiring are done.
To switch the backend on:

1. Create a Supabase project at https://supabase.com (owner's account).
2. Run `supabase/migrations/001_studyhuman_backend.sql`, then
   `002_security_hardening.sql`, then `003_payments.sql`, then
   `004_writing_checks.sql`, then `005_request_file_storage.sql`, in
   the project's SQL Editor. (Migration 005 creates the private
   `request-files` Storage bucket from SQL; if the editor refuses
   writes to the `storage` schema, create that bucket in the
   Dashboard instead — see `BACKEND_SETUP.md` step 2.)
3. Enable **Anonymous sign-ins** in Supabase → Authentication → Sign In /
   Providers (so visitors can submit requests without an account), and
   decide whether email confirmation is required for new accounts.
4. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` wherever the
   full app is hosted, then redeploy. For the static edition, put the
   same two values in the `supabase` block of `docs/content.json`
   (see `BACKEND_SETUP.md`).

Full detail: `BACKEND_SETUP.md`.

## 2. PayPal payments go-live

**Decision (owner):** customers pay by PayPal **and** by card, via
**PayPal Checkout (Smart Buttons)** — one integration covers both
(PayPal account, or card as a guest). No separate card processor and
no M-Pesa integration is being built for StudyHuman.

**Already built** (both editions, config-gated, sandbox-ready):

- App: `src/lib/payments.ts` renders the Smart Buttons in the request
  flow when `VITE_PAYPAL_CLIENT_ID` is set; static edition: the same
  at the request confirmation when `paypalClientId` is set in
  `docs/content.json`. With no client ID, no payment UI loads and
  behaviour is unchanged.
- Captures are recorded through the data layer into the `payments`
  table (migration `003_payments.sql`) with status
  `pending_verification`. Charges are always in **USD** — PayPal does
  not transact in KES.

**Still needed to go live:**

1. A **PayPal Business account (Kenya)** in the owner's name, and its
   **live client ID** set as `VITE_PAYPAL_CLIENT_ID` (app) and/or
   `paypalClientId` in `docs/content.json` (static edition). Until
   then, only sandbox client IDs should be used.
2. **Server-side capture verification.** A browser-side capture is
   not proof of payment. Before any payment is treated as verified,
   a server step — a Supabase Edge Function or the VPS server — must
   re-check the capture against PayPal's API using the **secret**
   key (which must never ship in frontend code) and only then move
   the `payments` row from `pending_verification` to `verified`.
3. **Withdrawals:** PayPal funds are withdrawn to the owner's
   **Equity Bank** account (the owner has one — this route is
   settled, not an open choice).

## 3. Deploying the full app

The full application (`src/`, 14 routes) has never been publicly
deployed — only the static edition in `docs/` is live. Plan: deploy the
app to the owner's Truehost VPS once provisioning completes, alongside
MatchWork, and point getstudyhuman.com at it. The build currently
targets Cloudflare (Nitro/`wrangler.jsonc`); a Node/Nitro or static
output for the VPS can be produced from the same source when the server
is ready.

## 4. Real testimonials, stats, and helper profiles

Public pages currently (and correctly) show **no** learner counts,
ratings, testimonials, or named helper profiles — the earlier invented
ones were removed. Before any numbers go back on the site, collect:

- Testimonials from real learners/researchers, with their permission.
- Real helper profiles: verified name, qualifications, photo, and —
  only after real sessions — ratings and session counts.
- Usage statistics from the live backend (Supabase), not estimates.

In the static edition these live in `docs/content.json` (helpers,
testimonials, stats) and are editable in the Control Panel
(`docs/admin.html`); in the app they belong in the `helpers` and
`reviews` tables.

## 5. Smaller items

- **Admin Control Panel**: `src/routes/admin.tsx` still runs on
  browser localStorage demo data. A real operations view reads from
  Supabase once item 1 is done, restricted to `role = 'admin'`
  profiles (RLS policies already allow this).
- **Helper verification workflow**: applications are collected, but the
  credential-review and approval workflow behind "verified helper"
  status needs to be run by the owner (process decision, then a small
  admin UI on top of the `helpers` table).
