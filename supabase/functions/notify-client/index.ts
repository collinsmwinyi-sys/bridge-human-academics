/**
 * notify-client — StudyHuman's automated client emails.
 *
 * Two emails, both sent from hello@getstudyhuman.com (display name
 * "StudyHuman") with Reply-To support@getstudyhuman.com:
 *
 *   1. "We've received your request" — the site calls this
 *      fire-and-forget right after an on-site submission is stored:
 *        POST { "kind": "request_received", "request_id": "<uuid>" }
 *   2. "Payment confirmed" — the verify-paypal function calls this
 *      (server-to-server, service role) at the moment it marks a
 *      payment verified:
 *        POST { "kind": "payment_confirmed", "payment_id": "<uuid>" }
 *
 * One more event, addressed to the team rather than the client:
 *
 *   3. "New support chat" — the site calls this fire-and-forget
 *      right after a client sends the FIRST message of a homepage
 *      support chat, so staff get one email alert per conversation
 *      instead of having to watch the admin panel:
 *        POST { "type": "support_first_message",
 *               "conversation_id": "<uuid>" }
 *      The caller must be the conversation's own client (their JWT
 *      decides), the conversation must be a support conversation
 *      (request_id and helper_id both NULL), and the alert is
 *      de-duplicated here: it is sent only when the conversation
 *      holds EXACTLY ONE message — the one just sent. Later
 *      messages, repeat calls, and team replies never re-alert.
 *
 * A fourth family, addressed to the EXPERT on a job (the in-app
 * half of these events is the expert_notifications feed,
 * migration 019 — the triggers there are the system of record;
 * these emails are the out-of-app copy):
 *
 *   4. Expert events — the acting client or panel calls this
 *      fire-and-forget right after the action, with only a
 *      reference, and the recipient and facts are loaded here:
 *        POST { "kind": "revision_requested",
 *               "revision_id": "<uuid>" }        (the client)
 *        POST { "kind": "change_quote_needed",
 *               "change_request_id": "<uuid>" }  (the client)
 *        POST { "kind": "change_ready",
 *               "change_request_id": "<uuid>" }  (the client,
 *               after their change payment verified and the
 *               change was marked paid_delivered)
 *        POST { "kind": "cancellation_requested",
 *               "cancellation_id": "<uuid>" }    (the client)
 *        POST { "kind": "cancellation_decided",
 *               "cancellation_id": "<uuid>" }    (the deciding
 *               team member)
 *        POST { "kind": "payout_released",
 *               "payout_id": "<uuid>" }          (the owner,
 *               after release_payout — migration 020)
 *        POST { "kind": "team_message",
 *               "conversation_id": "<uuid>" }    (the team member
 *               who sent a team↔expert thread's first message)
 *      Every one is validated against the caller's JWT and the
 *      stored state: the caller must be the event's own actor
 *      (the requesting client, a team member, the owner), the
 *      record must be in the state the event claims (a revision
 *      still open, a change still awaiting its quote / already
 *      paid, a cancellation pending / decided, a payout that
 *      exists), and team_message de-duplicates exactly like the
 *      support alert — it sends only when the thread holds
 *      EXACTLY ONE message, sent by the caller.
 *
 * The caller supplies ONLY a reference. Everything the email says —
 * recipient, service, subject, dates — is loaded here, server-side,
 * from the stored submission, so no client can steer an email to
 * someone else or put words in it.
 *
 * Sending is via the Zoho Mail API over HTTPS (the pattern proven on
 * MatchWork): OAuth2 refresh token → access token → POST to the
 * mailbox's send endpoint. hello@ and support@ are aliases of the
 * mailbox (admin@matchwork.co.ke), so the mailbox sends as hello@.
 *
 * Config-gated: without the Zoho secrets the function answers
 * { sent: false, reason: "not_configured" } and the site behaves
 * exactly as it did before this function existed — the confirmation
 * screens never depend on email.
 *
 * Secrets (Supabase dashboard → Edge Functions → notify-client →
 * Secrets; never in code, never in chat):
 *   ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET / ZOHO_REFRESH_TOKEN
 *   ZOHO_MAIL_ACCOUNT_ID  (optional — else resolved from the API)
 *   ZOHO_ACCOUNTS_URL     (optional, default https://accounts.zoho.com)
 *   ZOHO_MAIL_API_BASE    (optional, default https://mail.zoho.com)
 * SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are provided by the
 * platform. Credentials are never logged. Outcomes ARE logged —
 * one line per call: the failure reason (stage + Zoho's error
 * text) or the sent kind — so a silent Zoho-stage failure can be
 * read in the function's logs instead of guessed at. Account
 * resolution also logs which of the mailbox's own addresses were
 * found (never the account id or any token).
 */

// @ts-ignore: remote module, resolved by Deno at deploy time.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildExpertEventEmail,
  buildPaymentConfirmedEmail,
  buildRequestReceivedEmail,
  buildSupportChatAlertEmail,
  buildZohoSendPayload,
  FROM_ADDRESS,
  type BuiltEmail,
  type ExpertEventKind,
  type SubmissionKind,
} from "./email.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Every failure return goes through here so the outcome is visible
 *  in the function's logs. Only the reason string is logged — it is
 *  a stage label plus Zoho's error text (verified: no error path in
 *  this file can place a credential, a recipient address, or email
 *  content into a reason). Never log cfg values or tokens. */
function fail(reason: string, status = 200): Response {
  console.error(`notify-client: not sent — ${reason}`);
  return json({ sent: false, reason }, status);
}

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

const ZOHO_TIMEOUT_MS = 15000;

class StageError extends Error {
  stage: string;
  constructor(stage: string, message: string) {
    super(message);
    this.stage = stage;
  }
}

async function zohoFetch(
  url: string,
  options: RequestInit,
  stage: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ZOHO_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (e) {
    throw new StageError(
      stage,
      e instanceof Error && e.name === "AbortError"
        ? `timed out after ${ZOHO_TIMEOUT_MS / 1000}s`
        : e instanceof Error
          ? e.message
          : "network error",
    );
  } finally {
    clearTimeout(timer);
  }
}

interface ZohoConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  accountId: string;
  accountsBase: string;
  mailBase: string;
}

async function zohoAccessToken(cfg: ZohoConfig): Promise<string> {
  const res = await zohoFetch(`${cfg.accountsBase}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
    }).toString(),
  }, "token");
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new StageError(
      "token",
      data.error_description || data.error ||
        `token endpoint replied HTTP ${res.status} without an access token`,
    );
  }
  return String(data.access_token);
}

async function zohoAccountId(cfg: ZohoConfig, token: string): Promise<string> {
  if (cfg.accountId) return cfg.accountId;
  const res = await zohoFetch(`${cfg.mailBase}/api/accounts`, {
    headers: { Authorization: `Zoho-oauthtoken ${token}` },
  }, "account");
  const data = await res.json().catch(() => ({}));
  const accounts: Row[] = Array.isArray(data?.data) ? data.data : [];
  if (!res.ok || !accounts.length) {
    throw new StageError(
      "account",
      data?.status?.description ||
        `accounts endpoint replied HTTP ${res.status} without accounts`,
    );
  }
  const ownsFrom = (acct: Row) =>
    (Array.isArray(acct.emailAccounts) ? acct.emailAccounts : []).some(
      (ea: Row) =>
        String(ea?.mailId ?? "").toLowerCase() === FROM_ADDRESS.toLowerCase(),
    );
  const match = accounts.find(ownsFrom);
  const chosen = match ?? accounts[0];
  const id = chosen?.accountId ?? chosen?.account_id;
  if (!id) {
    throw new StageError("account", "the accounts response carried no account id");
  }
  // Account-stage diagnostics: WHICH mailbox was resolved and whether
  // the From address was actually found among its addresses — the two
  // things a silent accounts[0] fallback would hide. Only the mailbox's
  // own addresses are logged (business data, visible in any mail
  // header); never the account id, tokens, or credentials.
  const mailIds = (Array.isArray(chosen?.emailAccounts) ? chosen.emailAccounts : [])
    .map((ea: Row) => String(ea?.mailId ?? ""))
    .filter((mailId: string) => mailId !== "");
  console.log(
    `notify-client: account resolved — accounts=${accounts.length} ` +
      `ownsFromMatch=${match !== undefined} mailIds=[${mailIds.join(", ")}]`,
  );
  return String(id);
}

/** One send through the Zoho Mail API. Throws StageError on failure. */
async function zohoSend(cfg: ZohoConfig, email: BuiltEmail): Promise<void> {
  const token = await zohoAccessToken(cfg);
  const accountId = await zohoAccountId(cfg, token);
  const res = await zohoFetch(
    `${cfg.mailBase}/api/accounts/${encodeURIComponent(accountId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Zoho-oauthtoken ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildZohoSendPayload(email)),
    },
    "send",
  );
  const data = await res.json().catch(() => ({}));
  const code = Number(data?.status?.code);
  if (!res.ok || code !== 200) {
    // Log Zoho's FULL status object (code, description, and any
    // detail fields) — the StageError below only carries the short
    // description, and a bare "Invalid Input" is not enough to act
    // on. The status object holds no credentials.
    console.error(
      `notify-client: zoho send rejected — http=${res.status} ` +
        `status=${JSON.stringify(data?.status ?? null)}`,
    );
    throw new StageError(
      "send",
      data?.status?.description || `send endpoint replied HTTP ${res.status}`,
    );
  }
}

/** Pulls "Label: value" lines the static edition embeds in the
 *  request description (it has no accounts, so the visitor's name
 *  and email ride along there). Server-side data only. */
function descriptionLine(description: unknown, label: string): string | null {
  const text = String(description ?? "");
  const match = text.match(new RegExp(`^${label}:\\s*(.+)$`, "im"));
  return match ? match[1].trim() : null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return fail("POST only.", 405);
  }

  // Config gate FIRST: unconfigured email must look like a clean
  // "not switched on" to every caller, whatever the request holds.
  const cfg: ZohoConfig = {
    clientId: Deno.env.get("ZOHO_CLIENT_ID") ?? "",
    clientSecret: Deno.env.get("ZOHO_CLIENT_SECRET") ?? "",
    refreshToken: Deno.env.get("ZOHO_REFRESH_TOKEN") ?? "",
    accountId: Deno.env.get("ZOHO_MAIL_ACCOUNT_ID") ?? "",
    accountsBase: (Deno.env.get("ZOHO_ACCOUNTS_URL") ??
      "https://accounts.zoho.com").replace(/\/+$/, ""),
    mailBase: (Deno.env.get("ZOHO_MAIL_API_BASE") ??
      "https://mail.zoho.com").replace(/\/+$/, ""),
  };
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!cfg.clientId || !cfg.clientSecret || !cfg.refreshToken ||
      !supabaseUrl || !serviceRoleKey) {
    return fail("not_configured");
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return fail("Sign-in required.", 401);
  }

  let kind = "";
  let requestId = "";
  let paymentId = "";
  let conversationId = "";
  let revisionId = "";
  let changeRequestId = "";
  let cancellationId = "";
  let payoutId = "";
  try {
    const body = await req.json();
    // The client emails name the event "kind"; the support-chat
    // alert names it "type" (its callers were specified that way).
    // Both spellings are accepted so neither caller can break.
    kind = String(body?.kind ?? body?.type ?? "").trim();
    requestId = String(body?.request_id ?? "").trim();
    paymentId = String(body?.payment_id ?? "").trim();
    conversationId = String(body?.conversation_id ?? "").trim();
    revisionId = String(body?.revision_id ?? "").trim();
    changeRequestId = String(body?.change_request_id ?? "").trim();
    cancellationId = String(body?.cancellation_id ?? "").trim();
    payoutId = String(body?.payout_id ?? "").trim();
  } catch {
    return fail("Invalid request body.", 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);

  /** Loads a request row plus the bits the templates need. */
  async function loadRequest(id: string) {
    const { data: request } = await admin
      .from("requests")
      .select(
        "id, user_id, subject, academic_level, deadline, description, service_categories(name)",
      )
      .eq("id", id)
      .maybeSingle();
    if (!request) return null;
    const row = request as Row;
    const { data: profile } = await admin
      .from("profiles")
      .select("email, full_name")
      .eq("id", row.user_id)
      .maybeSingle();
    const to =
      (profile as Row | null)?.email ||
      descriptionLine(row.description, "Email");
    const clientName =
      (profile as Row | null)?.full_name ||
      descriptionLine(row.description, "Name");
    const category = row.service_categories as Row | null;
    return {
      reference: String(row.id),
      to: to ? String(to) : null,
      clientName: clientName ? String(clientName) : null,
      service: category?.name ? String(category.name) : null,
      subject: row.subject ? String(row.subject) : null,
      academicLevel: row.academic_level ? String(row.academic_level) : null,
      deadline: row.deadline ? String(row.deadline) : null,
      description: row.description,
    };
  }

  let email: BuiltEmail | null = null;

  if (kind === "request_received") {
    if (!requestId) {
      return fail("request_id is required.", 400);
    }
    const loaded = await loadRequest(requestId);
    if (!loaded) return fail("not_found", 404);
    // Which form did this come from? The detail tables decide.
    let subKind: SubmissionKind = "request";
    const { data: survey } = await admin
      .from("survey_requests")
      .select("id")
      .eq("request_id", requestId)
      .maybeSingle();
    if (survey) {
      subKind = "survey";
    } else {
      const { data: writing } = await admin
        .from("writing_checks")
        .select("id")
        .eq("request_id", requestId)
        .maybeSingle();
      if (writing) subKind = "writing";
    }
    email = buildRequestReceivedEmail({ ...loaded, kind: subKind });
  } else if (kind === "payment_confirmed") {
    if (!paymentId) {
      return fail("payment_id is required.", 400);
    }
    const { data: payment } = await admin
      .from("payments")
      .select("id, request_id, amount, currency, status")
      .eq("id", paymentId)
      .maybeSingle();
    if (!payment) return fail("not_found", 404);
    const pay = payment as Row;
    // Never announce a payment this function cannot see verified —
    // the email says "work has begun", which is only true then.
    if (pay.status !== "verified") {
      return fail("payment_not_verified");
    }
    if (!pay.request_id) {
      return fail("payment_has_no_request");
    }
    const loaded = await loadRequest(String(pay.request_id));
    if (!loaded) return fail("not_found", 404);
    email = buildPaymentConfirmedEmail({
      reference: loaded.reference,
      to: loaded.to,
      clientName: loaded.clientName,
      service: loaded.service,
      subject: loaded.subject,
      amount: Number(pay.amount),
      currency: String(pay.currency ?? "USD"),
    });
  } else if (kind === "support_first_message") {
    if (!conversationId) {
      return fail("conversation_id is required.", 400);
    }
    // The caller must be the conversation's own client: resolve
    // who the JWT belongs to before trusting anything else. The
    // admin client's getUser validates the token with the Auth
    // server — a forged or expired token resolves to no user.
    const token = authHeader.slice("Bearer ".length).trim();
    const { data: callerData } = await admin.auth.getUser(token);
    const caller = callerData?.user;
    if (!caller) {
      return fail("Sign-in required.", 401);
    }
    const { data: conversation } = await admin
      .from("conversations")
      .select("id, student_id, request_id, helper_id")
      .eq("id", conversationId)
      .maybeSingle();
    if (!conversation) return fail("not_found", 404);
    const conv = conversation as Row;
    if (String(conv.student_id) !== caller.id) {
      return fail("not_your_conversation", 403);
    }
    // Support conversations only: a per-order chat (request_id
    // set) or a helper chat must never alert the whole team.
    if (conv.request_id !== null || conv.helper_id !== null) {
      return fail("not_a_support_conversation", 400);
    }
    // De-duplication, decided here and nowhere else: the alert
    // goes out only when the conversation holds EXACTLY ONE
    // message — the first one, which the caller has just sent.
    // A second message, a repeat call, or a team reply arriving
    // first all leave the count different from one, and the call
    // simply answers without sending.
    const { data: messages } = await admin
      .from("messages")
      .select("message_body, created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });
    const msgs = (messages ?? []) as Row[];
    if (msgs.length !== 1) {
      return fail("not_first_message");
    }
    const { data: profile } = await admin
      .from("profiles")
      .select("full_name")
      .eq("id", conv.student_id)
      .maybeSingle();
    email = buildSupportChatAlertEmail({
      clientName: (profile as Row | null)?.full_name
        ? String((profile as Row).full_name)
        : null,
      firstMessage: String(msgs[0].message_body ?? ""),
    });
    if (!email) {
      return fail("no_message");
    }
  } else if (
    kind === "revision_requested" || kind === "change_quote_needed" ||
    kind === "change_ready" || kind === "cancellation_requested" ||
    kind === "cancellation_decided" || kind === "payout_released" ||
    kind === "team_message"
  ) {
    // Expert events (family 4 in the header): the caller is the
    // event's own actor, proven by their JWT; everything else —
    // the expert's address, the order's label, the payout total —
    // is loaded from the database, never from the request body.
    const token = authHeader.slice("Bearer ".length).trim();
    const { data: callerData } = await admin.auth.getUser(token);
    const caller = callerData?.user;
    if (!caller) {
      return fail("Sign-in required.", 401);
    }
    const { data: callerProfile } = await admin
      .from("profiles")
      .select("role")
      .eq("id", caller.id)
      .maybeSingle();
    const callerRole = String((callerProfile as Row | null)?.role ?? "");
    const callerIsTeam = callerRole === "admin" || callerRole === "staff";

    /** The expert behind a helpers row: email + display name. */
    async function expertContact(helperId: unknown) {
      if (!helperId) return { to: null as string | null, expertName: null as string | null };
      const { data: helper } = await admin
        .from("helpers")
        .select("profile_id, display_name")
        .eq("id", String(helperId))
        .maybeSingle();
      const h = helper as Row | null;
      if (!h?.profile_id) return { to: null, expertName: null };
      const { data: profile } = await admin
        .from("profiles")
        .select("email, full_name")
        .eq("id", h.profile_id)
        .maybeSingle();
      const p = profile as Row | null;
      return {
        to: p?.email ? String(p.email) : null,
        expertName: h.display_name
          ? String(h.display_name)
          : p?.full_name
            ? String(p.full_name)
            : null,
      };
    }

    /** An order's subject + service, for the email's wording. */
    async function orderLabel(requestIdValue: unknown) {
      if (!requestIdValue) return { subject: null as string | null, service: null as string | null };
      const { data: request } = await admin
        .from("requests")
        .select("subject, service_categories(name)")
        .eq("id", String(requestIdValue))
        .maybeSingle();
      const r = request as Row | null;
      const category = r?.service_categories as Row | null;
      return {
        subject: r?.subject ? String(r.subject) : null,
        service: category?.name ? String(category.name) : null,
      };
    }

    /** The claiming expert of a request, or null when unclaimed. */
    async function claimerOf(requestIdValue: unknown) {
      if (!requestIdValue) return null;
      const { data: request } = await admin
        .from("requests")
        .select("claimed_by")
        .eq("id", String(requestIdValue))
        .maybeSingle();
      const claimedBy = (request as Row | null)?.claimed_by;
      return claimedBy ? String(claimedBy) : null;
    }

    const evKind = kind as ExpertEventKind;

    if (kind === "revision_requested") {
      if (!revisionId) return fail("revision_id is required.", 400);
      const { data: revision } = await admin
        .from("revision_requests")
        .select("id, request_id, user_id, status")
        .eq("id", revisionId)
        .maybeSingle();
      if (!revision) return fail("not_found", 404);
      const rev = revision as Row;
      if (String(rev.user_id) !== caller.id) {
        return fail("not_your_revision", 403);
      }
      // Only a live revision is worth an email — a repeat call
      // after delivery finds it closed and sends nothing.
      if (rev.status !== "open") return fail("revision_not_open");
      const claimer = await claimerOf(rev.request_id);
      if (!claimer) return fail("job_not_claimed");
      email = buildExpertEventEmail({
        kind: evKind,
        ...(await expertContact(claimer)),
        ...(await orderLabel(rev.request_id)),
      });
    } else if (kind === "change_quote_needed" || kind === "change_ready") {
      if (!changeRequestId) return fail("change_request_id is required.", 400);
      const { data: change } = await admin
        .from("change_requests")
        .select("id, request_id, user_id, status")
        .eq("id", changeRequestId)
        .maybeSingle();
      if (!change) return fail("not_found", 404);
      const ch = change as Row;
      if (String(ch.user_id) !== caller.id) {
        return fail("not_your_change_request", 403);
      }
      if (kind === "change_quote_needed" && ch.status !== "pending_quote") {
        return fail("change_not_pending_quote");
      }
      if (kind === "change_ready" && ch.status !== "paid_delivered") {
        return fail("change_not_paid");
      }
      const claimer = await claimerOf(ch.request_id);
      if (!claimer) return fail("job_not_claimed");
      email = buildExpertEventEmail({
        kind: evKind,
        ...(await expertContact(claimer)),
        ...(await orderLabel(ch.request_id)),
      });
    } else if (kind === "cancellation_requested" || kind === "cancellation_decided") {
      if (!cancellationId) return fail("cancellation_id is required.", 400);
      const { data: cancellation } = await admin
        .from("cancellation_requests")
        .select("id, request_id, user_id, status")
        .eq("id", cancellationId)
        .maybeSingle();
      if (!cancellation) return fail("not_found", 404);
      const cx = cancellation as Row;
      if (kind === "cancellation_requested") {
        if (String(cx.user_id) !== caller.id) {
          return fail("not_your_cancellation", 403);
        }
        if (cx.status !== "pending") return fail("cancellation_not_pending");
      } else {
        // The decision is the team's to announce: only a team
        // caller, and only once the decision is on the record.
        if (!callerIsTeam) return fail("team_only", 403);
        if (cx.status !== "approved" && cx.status !== "rejected") {
          return fail("cancellation_not_decided");
        }
      }
      const claimer = await claimerOf(cx.request_id);
      if (!claimer) return fail("job_not_claimed");
      email = buildExpertEventEmail({
        kind: evKind,
        ...(await expertContact(claimer)),
        ...(await orderLabel(cx.request_id)),
        decision: kind === "cancellation_decided"
          ? (cx.status as "approved" | "rejected")
          : null,
      });
    } else if (kind === "payout_released") {
      if (!payoutId) return fail("payout_id is required.", 400);
      // Releasing money is the owner's act (release_payout
      // refuses everyone else), so the announcement is the
      // owner's too.
      if (callerRole !== "admin") return fail("owner_only", 403);
      const { data: payout } = await admin
        .from("payouts")
        .select("id, helper_id, total_amount, currency, status")
        .eq("id", payoutId)
        .maybeSingle();
      if (!payout) return fail("not_found", 404);
      const po = payout as Row;
      if (po.status !== "released") return fail("payout_not_released");
      email = buildExpertEventEmail({
        kind: evKind,
        ...(await expertContact(po.helper_id)),
        amount: Number(po.total_amount),
        currency: po.currency ? String(po.currency) : "USD",
      });
    } else if (kind === "team_message") {
      if (!conversationId) {
        return fail("conversation_id is required.", 400);
      }
      if (!callerIsTeam) return fail("team_only", 403);
      const { data: conversation } = await admin
        .from("conversations")
        .select("id, request_id, helper_id")
        .eq("id", conversationId)
        .maybeSingle();
      if (!conversation) return fail("not_found", 404);
      const conv = conversation as Row;
      // Team↔expert threads only: a support conversation alerts
      // through support_first_message, and an order chat never
      // emails anyone.
      if (conv.request_id !== null || conv.helper_id === null) {
        return fail("not_a_team_conversation", 400);
      }
      // De-duplication, as with the support alert: only the
      // thread's FIRST message emails the expert, and only when
      // the caller is the one who sent it. The panel fires this
      // on every team send; later sends answer without sending.
      const { data: messages } = await admin
        .from("messages")
        .select("sender_id, message_body, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });
      const msgs = (messages ?? []) as Row[];
      if (msgs.length !== 1 || String(msgs[0].sender_id) !== caller.id) {
        return fail("not_first_message");
      }
      email = buildExpertEventEmail({
        kind: evKind,
        ...(await expertContact(conv.helper_id)),
        firstMessage: String(msgs[0].message_body ?? ""),
      });
      if (!email) return fail("no_message");
    }
  } else {
    return fail("Unknown kind.", 400);
  }

  if (!email) {
    // No usable recipient on the stored submission — nothing to send,
    // and nothing the client did wrong.
    return fail("no_recipient");
  }

  try {
    await zohoSend(cfg, email);
  } catch (e) {
    const err = e instanceof StageError
      ? e
      : new StageError("send", e instanceof Error ? e.message : "send failed");
    return fail(`${err.stage}: ${err.message}`);
  }
  console.log(`notify-client: ${kind} email sent (sent:true)`);
  return json({ sent: true });
});
