# StudyHuman

**Human academic support, ethically delivered.**

StudyHuman is a marketplace that connects learners — from high school to
PhD — with real human helpers for:

- Essay & paper writing (original work, written from scratch by humans)
- Survey participants (consent-based, privacy-respecting recruitment)
- Editing & proofreading
- PowerPoint presentations
- Data analysis & maths
- AI Check & Humanizing (human review of writing style and originality
  risks, plus humanizing that keeps the writer's voice)

The positioning is originality-first: all work is produced by real
people — never AI-generated, never plagiarised — and helpers never sit
exams or impersonate a learner. Clients remain responsible for how they
use the work they receive. See the Privacy Policy and Terms of Service
in the product for the full position.

- Live site: https://getstudyhuman.com
- Contact: hello@getstudyhuman.com

## Repository structure

This repo contains **two editions** of the same product:

| Path | What it is | Status |
| --- | --- | --- |
| `src/` | The full application — TanStack Start + Vite + Tailwind v4, 14 routes | Built, never publicly deployed yet |
| `docs/` | A hand-written static edition (single-page site + `admin.html` Control Panel) | **This is what is live today** on GitHub Pages |
| `supabase/` | Database migrations for the Supabase backend | Written; waiting on a Supabase project (see below) |
| `BACKEND_SETUP.md` | Exact steps to connect the Supabase backend | — |
| `FOLLOW_UP.md` | Everything blocked on the owner / external accounts | — |
| `STUDYHUMAN_CHANGES.md` | Earlier product change notes | Historical |

### The full app (`src/`)

Routes: home, pricing, request-help, survey-recruitment, writing check
(`/ai-writing-check`), become-helper, register, login, dashboard,
messages, referrals, admin, privacy, terms.

```bash
npm install
npm run dev      # local development
npm run build    # production build (Cloudflare/Nitro output in .output/)
npm run preview  # preview the production build
```

### The static edition (`docs/`)

`docs/index.html` is a self-contained page that renders its content from
`docs/content.json` (with an embedded fallback copy inside the HTML that
must be kept identical — it is regenerated whenever content changes).
`docs/admin.html` is the owner's Control Panel for editing that content
in the browser (local only; edits are downloaded and committed manually).
`docs/CNAME` sets the `getstudyhuman.com` custom domain.

To view it: serve the `docs/` folder with any static file server, e.g.
`npx serve docs`.

## Backend status

The Supabase backend is **live**. The project ("StudyHuman", ref
`obzkgxuliusqirxswgfg`) exists, migrations 001–006 are applied, and
anonymous sign-ins are enabled:

- Schema + Row Level Security: `supabase/migrations/001_studyhuman_backend.sql`
  and `002_security_hardening.sql` (plus 003 payments, 004 writing
  checks, 005 file storage, 006 service-category rename).
- The static edition is connected: the `supabase` block in
  `docs/content.json` carries the project URL and anon key, and its
  forms submit on-site to the same tables (proven end to end).
- The app code talks to Supabase through `src/lib/data.ts` whenever
  `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set (requests,
  survey requests, auth, support messages). The `src/` app is not
  deployed yet, so until its env vars are set at deploy time it runs
  in local demo mode: forms save to browser `localStorage` and
  nothing leaves the device.
  Full detail: [BACKEND_SETUP.md](BACKEND_SETUP.md).

The static edition mirrors the same wiring without a build step:
submissions are on-site only — with the `supabase` block filled in
(the live state) forms submit to Supabase; with it empty they explain
that online requests are not open yet. There is no email-enquiry
path. See [BACKEND_SETUP.md](BACKEND_SETUP.md).

## Payments status

Payments are **PayPal Checkout (Smart Buttons)** — one integration
that lets customers pay from a PayPal account or by card as a guest.
It is built in both editions, config-gated the same way as the
backend:

- App: `src/lib/payments.ts`, switched on by `VITE_PAYPAL_CLIENT_ID`.
- Static edition: switched on by `paypalClientId` in
  `docs/content.json`.
- Charges are always in **USD** — PayPal does not transact in KES.
- Completed captures are recorded (Supabase `payments` table,
  migration `003_payments.sql`) with status `pending_verification`:
  a browser-side capture is never treated as final proof of payment
  until a server-side check verifies it with PayPal.

With no client ID configured (the current state), nothing
payment-related loads and the sites behave exactly as before: price
estimates and on-site request submission. Going live needs the
owner's PayPal Business account and live client ID, plus the
server-side verification step — see [FOLLOW_UP.md](FOLLOW_UP.md).

## Deployment

- **Today:** the static edition (`docs/`) is served by GitHub Pages at
  https://getstudyhuman.com.
- **Next:** both StudyHuman and MatchWork move to the owner's Truehost
  VPS (provisioned December 2026; MatchWork already runs there); the
  full `src/` app will be deployed there at that point (its build
  currently targets Cloudflare via `wrangler.jsonc`, which can be
  adapted).
- Supabase stays cloud-hosted (supabase.com) regardless of where the
  frontend runs.

## Content honesty note

The site is at launch stage. Public pages must not show invented
learner counts, helper ratings, testimonials, or university
affiliations. Homepage helper cards are labelled example profiles, and
the "What you can expect" section states service commitments instead of
quotes. Real numbers and testimonials may be published only once they
are collected from real users (see FOLLOW_UP.md).

