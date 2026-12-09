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
  buildPaymentConfirmedEmail,
  buildRequestReceivedEmail,
  buildZohoSendPayload,
  FROM_ADDRESS,
  type BuiltEmail,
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
  try {
    const body = await req.json();
    kind = String(body?.kind ?? "").trim();
    requestId = String(body?.request_id ?? "").trim();
    paymentId = String(body?.payment_id ?? "").trim();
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
