/**
 * verify-paypal — server-side verification for StudyHuman payments.
 *
 * A capture completed in the browser is NOT proof of payment (see
 * migration 003): the client records it as 'pending_verification' and
 * then calls this function with the payments-row id. Only this
 * function — holding the PayPal SECRET, which never ships to a
 * browser — may move a row to 'verified' or 'failed', and only after
 * re-checking the order against PayPal's LIVE API:
 *
 *   - capture status is COMPLETED
 *   - captured amount equals the row's expected amount
 *   - captured currency is USD and matches the row
 *   - the payee is StudyHuman's own PayPal account
 *
 * Anything else — a mismatch, a PayPal outage, missing configuration —
 * leaves the row unpaid. Definitive mismatches (PayPal answered and
 * the answer disagrees with the row) mark the row 'failed' with the
 * reason; transient problems leave it 'pending_verification' so a
 * later call can retry. On the fresh transition to 'verified' (only
 * there — never on the idempotent re-check) the function also asks
 * notify-client to email the client "Payment confirmed"; that email
 * is best-effort and never affects the verdict.
 *
 * Secrets (Supabase dashboard → Edge Functions → verify-paypal →
 * Secrets; never in code, never in chat):
 *   PAYPAL_CLIENT_ID     the Live app's client id
 *   PAYPAL_SECRET        the Live app's secret
 *   PAYPAL_MERCHANT_ID   StudyHuman's PayPal merchant id (preferred)
 *   PAYPAL_MERCHANT_EMAIL  fallback payee check: the account email
 * SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are
 * provided by the platform.
 *
 * Request:  POST { "payment_id": "<payments row uuid>" }
 *           with the caller's Supabase JWT (anon key + user/anonymous
 *           session — the same auth the site already uses; RLS lets a
 *           caller see only their own payments, admins any).
 * Response: { status: "verified" | "failed" | "pending_verification"
 *             | <row's current status>, reason?: string }
 */

// @ts-ignore: remote module, resolved by Deno at deploy time.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { decideVerification, type PayPalOrder } from "./verify.ts";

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

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ status: "error", reason: "POST only." }, 405);
  }

  // ---- caller ------------------------------------------------------
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ status: "error", reason: "Sign-in required." }, 401);
  }

  let paymentId = "";
  try {
    const body = await req.json();
    paymentId = String(body?.payment_id ?? "").trim();
  } catch {
    return json({ status: "error", reason: "Invalid request body." }, 400);
  }
  if (!paymentId) {
    return json({ status: "error", reason: "payment_id is required." }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json(
      { status: "pending_verification", reason: "Verification is not configured on the server." },
      503,
    );
  }

  // Load the row AS THE CALLER (RLS: own payments only, or admin), so
  // nobody can verify — or probe — somebody else's payment.
  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: callerData } = await callerClient.auth.getUser();
  if (!callerData?.user) {
    return json({ status: "error", reason: "Sign-in required." }, 401);
  }
  const { data: row, error: loadError } = await callerClient
    .from("payments")
    .select(
      "id, user_id, provider, provider_order_id, provider_capture_id, amount, currency, status",
    )
    .eq("id", paymentId)
    .single();
  if (loadError || !row) {
    return json({ status: "error", reason: "Payment not found." }, 404);
  }
  const payment = row as Row;

  // Idempotent: an already-verified (or refunded) row stays as it is.
  if (payment.status === "verified") {
    return json({ status: "verified", already: true });
  }
  if (payment.status === "refunded") {
    return json({ status: "refunded" });
  }
  if (payment.provider !== "paypal") {
    return json({
      status: payment.status,
      reason: "Only PayPal payments can be verified here.",
    });
  }

  // ---- PayPal configuration ----------------------------------------
  const clientId = Deno.env.get("PAYPAL_CLIENT_ID") ?? "";
  const secret = Deno.env.get("PAYPAL_SECRET") ?? "";
  const merchantId = Deno.env.get("PAYPAL_MERCHANT_ID") ?? "";
  const merchantEmail = Deno.env.get("PAYPAL_MERCHANT_EMAIL") ?? "";
  if (!clientId || !secret || (!merchantId && !merchantEmail)) {
    // Not configured: never guess, never mark paid.
    return json(
      { status: "pending_verification", reason: "Verification is not configured on the server." },
      503,
    );
  }

  const orderId = payment.provider_order_id as string | null;
  if (!orderId) {
    return json({
      status: "pending_verification",
      reason: "The payment record has no PayPal order id to check.",
    });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);

  async function markFailed(reason: string): Promise<Response> {
    await admin
      .from("payments")
      .update({ status: "failed", verification_reason: reason })
      .eq("id", paymentId);
    return json({ status: "failed", reason });
  }

  // ---- ask PayPal ----------------------------------------------------
  let order: PayPalOrder;
  try {
    const tokenRes = await fetch("https://api-m.paypal.com/v1/oauth2/token", {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${clientId}:${secret}`),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    if (!tokenRes.ok) throw new Error(`token HTTP ${tokenRes.status}`);
    const token = (await tokenRes.json()).access_token as string;
    if (!token) throw new Error("no access token");

    const orderRes = await fetch(
      `https://api-m.paypal.com/v2/checkout/orders/${encodeURIComponent(orderId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!orderRes.ok) throw new Error(`order HTTP ${orderRes.status}`);
    order = (await orderRes.json()) as PayPalOrder;
  } catch {
    // PayPal unreachable or erroring: leave the row pending so the
    // check can be retried — never failed, never verified, on doubt.
    return json({
      status: "pending_verification",
      reason: "PayPal could not be reached to confirm the payment yet.",
    });
  }

  const decision = decideVerification(
    {
      amount: Number(payment.amount),
      currency: String(payment.currency ?? "USD"),
      orderId,
      captureId: (payment.provider_capture_id as string | null) ?? null,
    },
    order,
    { merchantId: merchantId || undefined, merchantEmail: merchantEmail || undefined },
  );

  if (!decision.ok) {
    // PayPal answered and the answer disagrees with the row: that is
    // definitive, so record it.
    return markFailed(decision.reason);
  }

  const { error: updateError } = await admin
    .from("payments")
    .update({
      status: "verified",
      verified_at: new Date().toISOString(),
      verification_reason: null,
    })
    .eq("id", paymentId);
  if (updateError) {
    return json({
      status: "pending_verification",
      reason: "Verification passed but could not be saved yet.",
    });
  }

  // The payment is verified — tell the client (notify-client sends
  // "Payment confirmed — work on your request has begun" from
  // hello@getstudyhuman.com). Best-effort and fire-and-forget in
  // spirit: this runs only on the fresh transition (the idempotent
  // path above returns earlier), and a failed email — function not
  // deployed, Zoho not configured — must never change the verdict.
  try {
    await fetch(`${supabaseUrl}/functions/v1/notify-client`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${serviceRoleKey}`,
        apikey: serviceRoleKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ kind: "payment_confirmed", payment_id: paymentId }),
    });
  } catch {
    // Email is a courtesy copy of the verdict, never part of it.
  }

  return json({ status: "verified", captureId: decision.captureId });
});
