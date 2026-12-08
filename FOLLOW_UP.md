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

1. When the full `src/` app is deployed (item 3), set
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

## 3. Deploying the full app

The full application (`src/`, 14 routes) has never been publicly
deployed — only the static edition in `docs/` is live. Plan: deploy the
app to the owner's Truehost VPS (provisioned December 2026, and
MatchWork already runs on it), and point getstudyhuman.com at it. The
build currently targets Cloudflare (Nitro/`wrangler.jsonc`); a
Node/Nitro or static output for the VPS can be produced from the same
source when the move is scheduled.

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
