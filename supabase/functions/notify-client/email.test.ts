/**
 * Unit tests for the notify-client email builder (email.ts).
 * Run with:  node --test supabase/functions/notify-client/email.test.ts
 * (Node ≥ 22 with type stripping; Deno's test runner also accepts it.)
 * Pure construction — no network, no credentials.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPaymentConfirmedEmail,
  buildRequestReceivedEmail,
  buildZohoSendPayload,
  FROM_ADDRESS,
  REPLY_TO_ADDRESS,
  type SubmissionKind,
} from "./email.ts";

const REF = "1fc5eb45-c9e6-4226-8f5e-3104fa2503c2";

function received(kind: SubmissionKind) {
  return buildRequestReceivedEmail({
    reference: REF,
    kind,
    to: "client@example.com",
    clientName: "Jane Mwangi",
    service: "Essay & Paper Writing",
    subject: "Nursing reflective essay",
    academicLevel: "Undergraduate",
    deadline: "2026-12-20",
  });
}

test("request received: automated From is hello@, never support@", () => {
  const email = received("request");
  assert.ok(email);
  assert.equal(email.from, "hello@getstudyhuman.com");
  assert.equal(email.from, FROM_ADDRESS);
  assert.notEqual(email.from, "support@getstudyhuman.com");
  assert.equal(email.fromName, "StudyHuman");
});

test("request received: Reply-To is the support address", () => {
  const email = received("request");
  assert.ok(email);
  assert.equal(email.replyTo, "support@getstudyhuman.com");
  assert.equal(email.replyTo, REPLY_TO_ADDRESS);
  assert.match(email.text, /Reply to this email and our support team will help you/);
});

test("request received: subject carries the reference; body recaps and sequences next steps", () => {
  const email = received("request");
  assert.ok(email);
  assert.equal(email.subject, `We've received your request — ref ${REF}`);
  assert.match(email.text, /Jane/);
  assert.match(email.text, /Essay & Paper Writing/);
  assert.match(email.text, /Nursing reflective essay/);
  assert.match(email.text, /2026-12-20/);
  // The order the owner set: price confirmed -> pay -> work begins.
  const price = email.text.indexOf("confirm the final price");
  const pay = email.text.indexOf("You pay by PayPal or card");
  const work = email.text.indexOf("Work begins once your payment is confirmed");
  assert.ok(price > -1 && pay > price && work > pay);
  // No invented promises: no delivery dates or guarantees.
  assert.doesNotMatch(email.text, /guarantee|within 24 hours|by tomorrow/i);
  assert.match(email.html, /Nursing reflective essay/);
});

test("request received: survey and writing kinds use their own wording", () => {
  const survey = received("survey");
  assert.ok(survey);
  assert.match(survey.text, /survey participants request/);
  const writing = received("writing");
  assert.ok(writing);
  assert.match(writing.text, /AI Check & Humanizing submission/);
  // Same subject shape for every kind.
  assert.equal(writing.subject, `We've received your request — ref ${REF}`);
});

test("request received: refuses without a usable recipient or reference", () => {
  const base = { reference: REF, kind: "request" as SubmissionKind, service: "Editing & Proofreading" };
  assert.equal(buildRequestReceivedEmail({ ...base, to: null }), null);
  assert.equal(buildRequestReceivedEmail({ ...base, to: "" }), null);
  assert.equal(buildRequestReceivedEmail({ ...base, to: "not-an-email" }), null);
  assert.equal(
    buildRequestReceivedEmail({ reference: "", kind: "request", to: "a@b.com" }),
    null,
  );
});

test("payment confirmed: subject, amount, and work-begun wording", () => {
  const email = buildPaymentConfirmedEmail({
    reference: REF,
    to: "client@example.com",
    clientName: "Jane Mwangi",
    service: "Editing & Proofreading",
    subject: "Thesis chapter 2",
    amount: 25.5,
    currency: "USD",
  });
  assert.ok(email);
  assert.equal(email.subject, `Payment confirmed — ref ${REF}`);
  assert.match(email.text, /payment has been confirmed/);
  assert.match(email.text, /work on your request has begun/);
  assert.match(email.text, /USD 25\.50/);
  assert.equal(email.from, "hello@getstudyhuman.com");
  assert.equal(email.replyTo, "support@getstudyhuman.com");
  assert.doesNotMatch(email.text, /guarantee/i);
});

test("payment confirmed: refuses without a usable recipient or reference", () => {
  const base = { reference: REF, amount: 10, currency: "USD" };
  assert.equal(buildPaymentConfirmedEmail({ ...base, to: null }), null);
  assert.equal(buildPaymentConfirmedEmail({ ...base, to: "nope" }), null);
  assert.equal(
    buildPaymentConfirmedEmail({ reference: " ", to: "a@b.com", amount: 10, currency: "USD" }),
    null,
  );
});

test("Zoho payload: sends from hello@, plaintext format, no replyToAddress field (bisect step 2)", () => {
  const email = received("request");
  assert.ok(email);
  const payload = buildZohoSendPayload(email);
  assert.equal(payload.fromAddress, "hello@getstudyhuman.com");
  assert.notEqual(payload.fromAddress, "support@getstudyhuman.com");
  assert.equal(payload.toAddress, "client@example.com");
  assert.equal(payload.subject, email.subject);
  assert.equal(payload.content, email.text);
  assert.equal(payload.mailFormat, "plaintext");
  // Bisect step 2: the Zoho payload drops replyToAddress (the proven
  // MatchWork sender sends none), even though the BuiltEmail itself
  // still records the Reply-To for the templates.
  assert.ok(!("replyToAddress" in payload));
  assert.equal(email.replyTo, "support@getstudyhuman.com");
});

test("HTML body escapes submission text", () => {
  const email = buildRequestReceivedEmail({
    reference: REF,
    kind: "request",
    to: "client@example.com",
    subject: '<script>alert("x")</script>',
  });
  assert.ok(email);
  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.html, /&lt;script&gt;/);
});
