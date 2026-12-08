# StudyHuman — Follow-up items blocked on the owner / external accounts

Everything buildable in this repo has been built (privacy & terms pages,
honest launch copy, Supabase wiring with a local-demo fallback,
PayPal Checkout wiring in sandbox/config-gated mode, README).
The items below cannot be finished from the code side — each needs an
account, a payment, a credential, or real-world content from the owner.

## 1. Supabase project (backend go-live) — DONE for the static edition

The project was created (December 2026, ref `obzkgxuliusqirxswgfg`),
migrations 001–006 were all run, **Anonymous sign-ins** are enabled,
and the static edition's `docs/content.json` carries the project URL
and anon key — live submissions were proven end to end. What remains
of this item:

1. When the full `src/` app is deployed (item 4), set
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in its hosting
   environment so it uses the same project instead of local demo
   mode.
2. Owner decision still open: whether email confirmation is required
   for new accounts (Authentication → Providers → Email).

Full detail: `BACKEND_SETUP.md`.

## 2. PayPal payments go-live — code complete; deploy in THIS order

**Decision (owner):** customers pay by PayPal **and** by card, via
**PayPal Checkout (Smart Buttons)** — one integration covers both
(PayPal account, or card as a guest). No separate card processor and
no M-Pesa integration is being built for StudyHuman.

**Done:**

- The owner's **PayPal Business account** exists (business name
  "StudyHuman", merchant ID `7MZWX44QST4VE`, account email
  collinsmwinyi@gmail.com), with a dedicated Live app named
  "StudyHuman". Its **Live Client ID** is a public identifier and is
  already set in `docs/content.json` (+ the embedded copy in
  `docs/index.html`) and in `.env.example` as `VITE_PAYPAL_CLIENT_ID`.
- **Server-side capture verification is built:** the Edge Function
  `supabase/functions/verify-paypal/` re-checks every recorded
  capture against PayPal's LIVE API (status COMPLETED, amount,
  USD currency, payee = StudyHuman) and only then moves the
  `payments` row from `pending_verification` to `verified` (or
  `failed`, with the reason in `verification_reason`; migration
  `007_payment_verification.sql` adds `verified_at` /
  `verification_reason`). Both clients call it right after recording
  a capture and show the verdict honestly — "verified" only when
  PayPal confirms, otherwise a confirmation-pending message.
- Captures are recorded into the `payments` table (migration
  `003_payments.sql`) with status `pending_verification`. Charges
  are always in **USD** — PayPal does not transact in KES.

> ⚠️ **DEPLOY ORDER MATTERS.** The Client ID is already in the site
> config, so **publishing the config change turns the live Pay
> buttons ON**. Do NOT publish it until steps (a)–(c) below are
> done — otherwise clients can pay while nothing can verify their
> payments (rows would sit at `pending_verification`).

**Remaining deploy steps, in order:**

1. **Run migration `007_payment_verification.sql`** in the Supabase
   dashboard SQL editor (adds `verified_at` + `verification_reason`).
2. **Deploy the `verify-paypal` Edge Function** (Supabase dashboard
   → Edge Functions → Deploy, or `supabase functions deploy
   verify-paypal`).
3. **Set the function's secrets** (dashboard → Edge Functions →
   verify-paypal → Secrets). The Secret moves browser-to-Supabase
   only — never through chat, never into this repo:
   - `PAYPAL_CLIENT_ID` = `BAA-oGKjpD1wXDdP-n_TKcbgrj3CslaXM-pg5fNiTrkJL1VbS5sC6dOj0vuXzkr9Of61qpT3PmKwoZIbJ0` (the Live ID above)
   - `PAYPAL_SECRET` = the "StudyHuman" Live app's secret, copied
     from developer.paypal.com (Apps & Credentials → Live → StudyHuman)
   - `PAYPAL_MERCHANT_ID` = `7MZWX44QST4VE`
4. **Only then publish** the site config change (the branch carrying
   the Client ID) so the Pay buttons go live with verification
   already behind them.
5. **Test with a small real payment** (e.g. the cheapest request):
   pay by card as a guest, confirm the note under the buttons ends
   at "Payment confirmed", and check the `payments` row shows
   `verified` with `verified_at` set.
6. **Withdrawals:** PayPal funds are withdrawn to the owner's
   **Equity Bank** account (the owner has one — this route is
   settled, not an open choice).

## 3. Client emails + writers' jobs board — code complete; deploy steps

**Decisions (owner):** automated emails ("we've received your
request", "payment confirmed — work has begun") are sent from
**hello@getstudyhuman.com** (display name "StudyHuman") — never
from support@: that address is reserved for human staff replies.
Replies to automated emails go to **support@getstudyhuman.com**
(the Reply-To on every automated email). Work starts only once a
request is **paid and verified**, and paid work appears on a jobs
dashboard where writers claim it.

**Done in code:**

- **notify-client Edge Function** (`supabase/functions/notify-client/`):
  sends via the **Zoho Mail API over HTTPS** (refresh token →
  access token → send; the mailbox is admin@matchwork.co.ke and
  hello@/support@getstudyhuman.com are its aliases). Callers pass
  only a reference; the function loads the submission server-side.
  "Request received" fires from both clients after a submission;
  "Payment confirmed" is triggered by verify-paypal itself at the
  moment it marks a payment `verified`. Config-gated on the Zoho
  secrets — unset, it answers "not_configured" and the site behaves
  exactly as before.
- **Jobs board** (migration `008_jobs.sql`): `requests.claimed_by`
  / `claimed_at`; `is_helper()` / `current_helper_id()`; the
  `job_board` view (paid + unclaimed requests, work fields only —
  the description is scrubbed of the "Name:"/"Email:" lines the
  static edition embeds, so client contact details never reach
  writers); a claim-only update policy plus a claim carve-out in
  the request guard trigger. Both editions show Available jobs with
  a Claim button and a My jobs list; non-writers see a plain
  "Writers only" notice.
- **Helper pay — 30% of the order** (migration
  `009_job_helper_pay.sql`, owner's rule): the writer who does a
  job is paid 30% of the amount the client actually paid (the
  request's verified payment). 008 was already applied live, so
  009 replaces the `job_board` view with the same columns plus
  `paid_amount` (the earliest verified payment's amount — the only
  payments field the view exposes) and `helper_pay`
  (`round(paid_amount * 0.30, 2)`). Both editions show "Your pay:
  $X (30% of the order)" on Available and My jobs cards; where the
  view's figure is unavailable (older view, or a claimed job read
  back from `requests`), the cards fall back to 30% of the final
  price, else 30% of the estimate.

**Remaining deploy steps, in order:**

1. **Run migration `008_jobs.sql`** in the Supabase dashboard SQL
   editor (after 007). **Then run migration
   `009_job_helper_pay.sql`** (after 008) — it replaces the
   `job_board` view to add the writer's pay (30% of the verified
   payment; see "Helper pay" above).
2. **Deploy the `notify-client` Edge Function** (dashboard → Edge
   Functions → Deploy, or `supabase functions deploy notify-client`).
3. **Give notify-client its Zoho secrets** (dashboard → Edge
   Functions → notify-client → Secrets). The Zoho app is the same
   "MatchWork" Self Client used by MatchWork's mailer:
   - `ZOHO_CLIENT_ID` / `ZOHO_CLIENT_SECRET` = the Self Client's
     values (from the Zoho API Console — handle them
     browser-to-Supabase only, never through chat).
   - `ZOHO_REFRESH_TOKEN` = a refresh token for the mailbox,
     obtained by a one-time OAuth code exchange in the Zoho API
     Console (Self Client → Generate Code, scope
     `ZohoMail.messages.CREATE,ZohoMail.accounts.READ`) and set
     directly in the Supabase secret field — it never passes
     through chat or this repo.
   - Optional: `ZOHO_MAIL_ACCOUNT_ID` (the mailbox's Zoho mail
     account id, visible in the Zoho Mail admin console) skips the
     account lookup; unset, the function finds the account that
     owns hello@getstudyhuman.com itself.
4. **Test the emails**: submit a request on the live site and
   confirm the "We've received your request" email arrives from
   **StudyHuman <hello@getstudyhuman.com>**; reply to it and
   confirm the reply lands at **support@getstudyhuman.com**. Then
   make the small test payment (item 2, step 5) and confirm the
   "Payment confirmed" email arrives the same way.
5. **Approving writers** (no self-serve path, by design): in the
   Supabase dashboard → Table Editor —
   - `profiles`: set the writer's `role` to `helper`;
   - `helpers`: make sure a row exists with `profile_id` = the
     writer's user id and set `is_verified` to `true`.
   Both together make them an approved writer: the jobs board
   appears for them and claiming works. To remove a writer, set
   `is_verified` back to `false` (or the role back to `student`).
6. **Seeing claimed state**: Table Editor → `requests` — `claimed_by`
   (the helpers row), `claimed_at`, and `status` (`in_progress`
   once claimed). The Control Panel has no jobs UI yet; the table
   editor is the operations view for now.

## 4. Deploying the full app

The full application (`src/`, 14 routes) has never been publicly
deployed — only the static edition in `docs/` is live. Plan: deploy the
app to the owner's Truehost VPS (provisioned December 2026, and
MatchWork already runs on it), and point getstudyhuman.com at it. The
build currently targets Cloudflare (Nitro/`wrangler.jsonc`); a
Node/Nitro or static output for the VPS can be produced from the same
source when the move is scheduled.

## 5. Real testimonials, stats, and helper profiles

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

## 6. Smaller items

- **Admin Control Panel**: `src/routes/admin.tsx` still runs on
  browser localStorage demo data. A real operations view reads from
  Supabase once item 1 is done, restricted to `role = 'admin'`
  profiles (RLS policies already allow this).
- **Helper verification workflow**: applications are collected, but the
  credential-review and approval workflow behind "verified helper"
  status needs to be run by the owner (process decision, then a small
  admin UI on top of the `helpers` table).
