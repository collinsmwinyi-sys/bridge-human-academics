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
- **Client orders + progress** (migration `010_job_completion.sql`):
  clients see their own orders ("My orders" in both editions) with
  a progress tracker derived only from real data — Request received
  → Payment confirmed (their earliest verified payment; "Awaiting
  payment" until then) → In progress (claimed) → Completed. Nothing
  could set `completed` before: 010 adds a claim-only completion
  policy plus a completion carve-out in the guard trigger, so the
  claiming writer can move their own job `in_progress` →
  `completed` (a "Mark as completed" action in My jobs) and nothing
  else can move with it.
- **Order files + contact redaction** (migration
  `011_order_files.sql`): clients and writers exchange files on
  each order (My orders / My jobs in both editions) through the
  private `request-files` bucket (migration 005; signed-URL
  downloads; the order's client, its claiming writer, and admins
  only). 005 already let the claiming writer read/download; 011
  adds the two INSERT permissions a writer needs to upload a
  deliverable, each keyed on `claimed_by = current_helper_id()`.
  Files are labelled by uploader relative to the order owner —
  "From you" / "From your writer" / "From the client" — never by
  name. One shared redactor (`src/lib/redact.ts`, mirrored in the
  static edition, unit-tested) replaces emails, phone numbers and
  wa.me/Telegram links with "[contact removed]" wherever text
  crosses parties: job descriptions at display, file names at
  display, and the STORED copy of readable uploads (txt/md/csv
  are redacted before upload). Enforcement limits, honestly:
  display redaction always runs; document redaction is
  best-effort for text we can read — PDFs (no parser in the
  codebase), docx and images cannot be scanned, and image-embedded
  text is never checked; those uploads carry the standing notice
  "Files are checked where we can read them: please don't include
  contact details in files."
- **Per-order chat** (no new migration — the schema already had
  it): one conversation per order (`conversations.request_id`,
  migration 001), between the order's client and the writer who
  claimed it; migration 002's participant policies already
  restrict reading/writing to exactly those two (plus support
  admins), so a non-participant finds no conversation at all. The
  client starts it (insert policy); the writer joins as the
  conversation's helper. Chat lives on the order (My orders) and
  on the claimed job (My jobs) in both editions; the earlier
  Messages page keeps its general/support threads. Neither side
  is ever named — "Your writer" / "The client". Messages are
  contact-redacted BEFORE sending (never blocked; the sender is
  told when a span was removed) and again at display, and the
  general Messages send path redacts too. Pictures are chat
  attachments via the order's file exchange: the image uploads
  to the order's files, then a message points at it
  (`messages.attachment_url` holds the storage path), so the
  same access rules cover chat pictures.
- **Picture checks + stern warning** (migration
  `012_image_review_flag.sql`): before any picture uploads (file
  exchange or chat, either party), it is checked with what the
  browser honestly offers, in this order: (1) the file name is
  scanned with the shared contact detector — a hit rejects the
  picture; (2) where the browser provides text detection
  (Chrome's `TextDetector`), the image is OCR-scanned and a
  contact hit rejects it (an image cannot be span-redacted, so
  rejection is the honest equivalent); (3) where no text
  detection exists, the picture may upload but its
  `request_files.needs_review` flag is set (migration 012) and it
  is labelled "Under review" — no OCR check is claimed. Every
  picture, checked or not, first shows the stern warning
  ("pictures are checked… account suspended and payments
  withheld") and proceeds ONLY on an explicit "I understand"
  tick — no tick, no upload. Enforcement levels, exactly: file
  names always scanned; OCR only where the platform provides
  it; everything else is warning + review flag, never a claimed
  scan.
- **Revision requests** (migration `014_revision_requests.sql`):
  a revision is NOT a change. A revision fixes the delivered
  work so it meets the client's ORIGINAL instructions — the
  owner's rule is that revisions are **free and uncapped**;
  changing the instructions themselves stays a priced change
  request (migration 013, untouched). The line is stated in the
  UI wherever the client chooses: "Revisions fix work against
  your original instructions — free. Changing the instructions
  themselves is a change request." The flow:
  1. The client, on a COMPLETED order only, submits a revision
     (note — contact-redacted like all cross-party text — plus
     optional files). The insert policy is the gate: the
     order's owner only, the order completed only, a fresh
     `open` row only. Revision files upload through the revision
     form — the one exception to a completed order's closed
     uploads, mirroring change files — and carry
     `revision_request_id`.
  2. The order REOPENS: an AFTER INSERT trigger moves the
     request `completed` → `in_progress` (one new narrow branch
     in the request guard trigger permits exactly that
     transition, by the owner, while an open revision exists;
     every other field is forced unchanged). The client's
     progress tracker falls back to "In progress" on its own,
     because it derives from the status. While a revision is
     open the order is not completed, so a second concurrent
     revision cannot be created — the completed check blocks
     it; after delivery, the client may request another.
  3. The claiming writer sees the open revision prominently on
     the job: the note and its files — visible IMMEDIATELY,
     unlike change files, because they are the work (the two
     file read policies carry an explicit revision pass
     alongside the untouched 013 change gate). The writer
     uploads revised files through the job's normal file area,
     then "Deliver revision": a guard trigger lets the claimer
     move the revision `open` → `delivered` only (it stamps
     `delivered_at` and freezes everything else; the client has
     no update path at all; admins are unrestricted), and the
     job completes again through migration 010's existing
     completion path. Delivered revisions remain as dated
     entries on both sides ("Revision requested …" /
     "Revision delivered …"). No figures exist on a revision,
     so there is nothing to hide: client, claiming writer and
     admins read the same rows under RLS.
- **Order cancellations** (migration
  `015_client_cancellations.sql`): the owner's rule — a client
  cancels **freely until work starts**; work starts when a
  writer claims the order. After that, cancellation is a
  **request the admin decides**. Paid cancellations are
  refunded **manually by the owner from PayPal** — there are
  no automated refunds anywhere, and no UI copy promises a
  refund amount or timing, only that paid cancellations are
  reviewed by the team. The flow:
  1. **Before the claim** (any status except completed /
     cancelled, paid or not): My orders shows "Cancel order"
     behind an inline confirm ("Cancel this order? This can't
     be undone." — a paid order adds "You've paid for this
     order — our team will review the refund."). The cancel is
     one filtered update (`claimed_by is null`); the request
     guard gains exactly one branch for it (owner, unclaimed,
     unfinished → `cancelled`, everything else forced
     unchanged), plus a narrow update policy whose WITH CHECK
     accepts only the cancelled result, since migration 002's
     owner policy only admits draft/submitted rows. If a
     writer claims in the same moment, the update matches
     nothing and the client is pointed at the request path.
  2. **After the claim**: My orders shows "Request
     cancellation" with an optional note (contact-redacted
     like all cross-party text). The insert policy is the
     gate: own order, `in_progress` only, a fresh `pending`
     row. While a request is pending the client sees
     "Cancellation requested — the StudyHuman team is
     deciding." and cannot file another; the claiming writer
     sees one neutral line on the job — "The client has asked
     to cancel this order — the StudyHuman team is deciding."
     — and takes no part in the decision.
  3. **The decision** (Control Panel → "Cancellations", or
     the src admin page): Approve performs ONE update on the
     cancellation request — a guard trigger reserves the move
     to admins (it stamps `decided_at`; everyone else's update
     raises) and an AFTER UPDATE trigger cancels the order
     itself. Reject leaves the order running; the client sees
     "Cancellation declined — your order continues as
     normal." and may ask again later.
  4. **A cancelled order** shows "Cancelled" in place of the
     progress stages (the writer's list badges it the same
     way, so it never just vanishes): uploads and the chat
     composer close with the plain note "This order is
     cancelled.", change/revision actions go away, downloads
     stay available, and the job board excludes cancelled
     (and completed) requests, so a cancelled paid order
     leaves the board at once. The admin card's read-only
     **"Cancelled paid orders — check refunds"** list
     (reference, paid amount, payment date) is the owner's
     manual-refund checklist. Helper pay on other orders is
     untouched; nothing about payments changes.
- **Scope freeze + change requests** (migration
  `013_change_requests.sql`): once an order is PAID and work has
  STARTED (claimed / in progress), the order's scope freezes.
  The client's instructions show read-only ("Your instructions
  (locked — work has started)"), the order's upload controls and
  chat picture attachments close (chat TEXT stays open, downloads
  never lock, writer uploads never lock), and the order states
  plainly that chat messages do not change the instructions —
  only a paid change request does. Before the lock point (unpaid,
  or paid-but-unclaimed) everything works as before. The flow:
  1. Client submits a change request on the locked order (note —
     contact-redacted like all cross-party text — plus optional
     files) and pays NOTHING. Status `pending_quote`.
  2. The claiming writer sees it on the job (note only — the
     files stay hidden) and quotes their price, or declines
     (`declined_by_writer`).
  3. Admin procedure (Control Panel → "Change requests", or the
     src admin page): for a quoted change, the admin may first
     REDUCE the writer's pay (the "Writer pay" box, prefilled
     with the quote), then sets the "Final client price" =
     writer pay + platform fee, and Approves — or Rejects
     outright (`rejected_by_admin`). Example: quote $40 → writer
     pay reduced to $30 → final price $45.
  4. The client sees the approved change with the final price
     only and pays it through the normal PayPal path (an
     additional, server-verified payment on the same request).
  5. On verification the change is DELIVERED: on the writer's job
     it appears as a dated "Change delivered" entry BELOW the
     original instructions (which stay untouched), its files
     become visible in the job's file list, and the writer
     proceeds. An approved-but-unpaid change is NOT delivered and
     its files stay hidden; if a payment verifies after the
     client has left, the next orders load delivers it
     automatically (strict match: own verified payment, exact
     final price, created after approval, not used by another
     change). A guard trigger enforces every transition
     server-side — the writer may only quote/decline, the client
     may only cancel pre-approval or deliver with a verified
     payment for the same request, and approval clamps writer
     pay to at most the quote.
  VISIBILITY of the three figures (enforced at the data layer):
  `writer_quote` (what the writer asked), `writer_pay` (what the
  writer earns — the quote, unless the admin reduced it),
  `final_price` (what the client pays). Writers have NO select
  policy on the table at all; they read the
  `change_requests_writer` view, which has NO `final_price`
  column (nor client id / payment id) and only returns rows for
  jobs they claimed. So when the final price is at or above the
  quote, the writer sees only their own figure — the fee and the
  total exist nowhere in anything they can read. The only figure
  that can differ from their quote in their view is `writer_pay`
  after an admin reduction, which they DO see. Clients read their
  own rows and the UI shows them `final_price` only; admins see
  all three. Change payments are always later than the order
  payment, and migration 009's job board takes the EARLIEST
  verified payment as the order — so a change payment can never
  become "the order" and helper pay for the original job never
  moves (the writer's change pay lives on the change request
  itself and shows in the job's change entry).

**Remaining deploy steps, in order:**

1. **Run migration `008_jobs.sql`** in the Supabase dashboard SQL
   editor (after 007). **Then run migration
   `009_job_helper_pay.sql`** (after 008) — it replaces the
   `job_board` view to add the writer's pay (30% of the verified
   payment; see "Helper pay" above). **Then run migration
   `010_job_completion.sql`** (after 009) — it lets the claiming
   writer mark a job completed (see "Client orders + progress"
   above). **Then run migration `011_order_files.sql`** (after
   010) — it lets the claiming writer upload deliverables to their
   jobs (see "Order files + contact redaction" above). **Then run
   migration `012_image_review_flag.sql`** (after 011) — it adds
   the `needs_review` flag for pictures uploaded without an OCR
   check (see "Picture checks + stern warning" above). **Then run
   migration `013_change_requests.sql`** (after 012) — it adds the
   change_requests table, its guard trigger and writer view, the
   `change_request_id` file marker, and the delivery gate on
   change files (see "Scope freeze + change requests" above).
   **Then run migration `014_revision_requests.sql`** (after
   013) — it adds the revision_requests table, its guard and
   reopen triggers, the `revision_request_id` file marker, the
   reopen carve-out in the request guard trigger, and the
   revision pass in the two file read policies (see "Revision
   requests" above). **Then run migration
   `015_client_cancellations.sql`** (after 014) — it adds the
   cancellation_requests table with its admin-only decision
   guard and approval trigger, the owner cancel branch (and
   matching narrow update policy) in the request guard, and
   the cancelled/completed exclusion in the job_board view
   (see "Order cancellations" above).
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

**Homepage support chat** (no migration — the schema already
expresses it):

- The homepage's **"Chat with us"** button opens the visitor's ONE
  support conversation with the StudyHuman team. A support
  conversation is a `conversations` row with **`request_id` NULL
  and `helper_id` NULL** (student_id = the visitor); migration
  002's insert policy explicitly permits `request_id IS NULL`,
  and admins take part via the `is_admin()` participant policies.
  Reopening resumes the same conversation — a second one is never
  created. This is separate from per-order writer chats
  (request_id set) in every surface.
- **Accounts only**: signed-out visitors — including the anonymous
  sessions form submissions create — are asked to log in or create
  a free account first, "so we can reply to you". No conversation
  is created for them, and there is no name/email/phone form.
- **Admin side**: Control Panel → **"Support chats"** (and the app
  admin's "Homepage support chats") lists them, labelled as
  homepage support chats. Staff reply from there; the visitor
  sees replies only as **"StudyHuman team"** — never a staff
  member's name or email.
- **Privacy**: the shared contact redactor applies to support
  messages exactly as in order chats (sent redacted, sender told).
  Support chat is **text only** — pictures need an order's file
  exchange, which a support conversation doesn't have.
- Deploying is just the site publish (docs) / app deploy — no
  database step.

**Support-chat email alert** (owner-approved; code complete on
branch `feature/support-chat-alerts`):

- When a client sends the **first message** of a homepage support
  chat, the site fire-and-forget calls notify-client's
  `support_first_message` event; the function emails the team
  **one alert per conversation**: from **hello@getstudyhuman.com**
  (display "StudyHuman") to **support@getstudyhuman.com**, subject
  **"New support chat on StudyHuman"**, quoting the client's first
  message (already contact-redacted at write time), naming the
  client when their profile has a name, and linking
  https://getstudyhuman.com/admin.html (Admin → Support chats) as
  the place to reply.
- **One alert only, enforced server-side**: the function sends
  only when the conversation holds exactly one message and the
  caller is that conversation's own client — second messages,
  repeat calls, team replies, and per-order chats never alert.
  The site-side call is best-effort and never affects the chat UI.
- ⚠️ **DEPLOY STEP**: the site change alone is **inert** — after
  merging, **redeploy the `notify-client` Edge Function**
  (dashboard → Edge Functions → Deploy new version, or
  `supabase functions deploy notify-client`) or the alert event
  is unknown to the running function and nothing is sent. No new
  secrets and no migration: it reuses the Zoho secrets already set
  for the client emails (deploy step 3 above).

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
