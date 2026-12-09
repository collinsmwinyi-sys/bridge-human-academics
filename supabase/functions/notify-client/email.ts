/**
 * Email construction for StudyHuman's automated client emails.
 *
 * No I/O lives here — index.ts loads the submission from the
 * database and hands this module a summary; the module decides the
 * exact message. That keeps the wording unit-testable and means the
 * client (browser) can never influence what an email says or where
 * it goes: index.ts only ever passes a reference, and everything
 * below is derived server-side from the stored submission.
 *
 * Addresses (owner's direction):
 *   From:     hello@getstudyhuman.com, display name "StudyHuman" —
 *             the AUTOMATED sender. (The display name itself is set
 *             on the alias in Zoho; the API sends from the address.)
 *   Reply-To: support@getstudyhuman.com — replies land with the
 *             support staff. The support address is reserved for
 *             humans replying personally, so automation must NEVER
 *             send as support@.
 * Both addresses are aliases of the same Zoho mailbox
 * (admin@matchwork.co.ke), so one Zoho API account sends for both.
 */

export const FROM_ADDRESS = "hello@getstudyhuman.com";
export const FROM_NAME = "StudyHuman";
export const REPLY_TO_ADDRESS = "support@getstudyhuman.com";

export interface BuiltEmail {
  from: string;
  fromName: string;
  replyTo: string;
  to: string;
  subject: string;
  /** Plain-text body. */
  text: string;
  /** Simple HTML body (same words, light structure). */
  html: string;
}

export type SubmissionKind = "request" | "survey" | "writing";

/** What index.ts learned about a submission from the database. */
export interface SubmissionSummary {
  /** The reference the client was shown (the requests row id). */
  reference: string;
  kind: SubmissionKind;
  /** Recipient — the client's own email, from their account/profile
   *  or the contact line they submitted with the request. */
  to: string | null;
  clientName?: string | null;
  /** Service category name, e.g. "Essay & Paper Writing". */
  service?: string | null;
  subject?: string | null;
  academicLevel?: string | null;
  /** The request's deadline / target date, as stored (free text). */
  deadline?: string | null;
}

export interface PaymentSummary {
  /** The reference of the request the payment belongs to. */
  reference: string;
  to: string | null;
  clientName?: string | null;
  service?: string | null;
  subject?: string | null;
  /** Amount actually verified with the provider, major units. */
  amount: number;
  currency: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function usableRecipient(to: string | null | undefined): string | null {
  const value = String(to ?? "").trim();
  return EMAIL_RE.test(value) ? value : null;
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** "Hi Jane," when we know a name, else a plain "Hello,". */
function greeting(name?: string | null): string {
  const first = String(name ?? "").trim().split(/\s+/)[0];
  return first ? `Hi ${first},` : "Hello,";
}

const KIND_NOUN: Record<SubmissionKind, string> = {
  request: "request",
  survey: "survey participants request",
  writing: "AI Check & Humanizing submission",
};

/**
 * "We've received your request" — sent right after an on-site
 * submission is stored. Promises nothing about dates or outcomes:
 * it confirms receipt, recaps what was sent, and lays out the order
 * of what happens next (price confirmed → payment → work begins).
 */
export function buildRequestReceivedEmail(
  sub: SubmissionSummary,
): BuiltEmail | null {
  const to = usableRecipient(sub.to);
  const reference = String(sub.reference ?? "").trim();
  if (!to || !reference) return null;

  const noun = KIND_NOUN[sub.kind] ?? KIND_NOUN.request;
  const subject = `We've received your request — ref ${reference}`;

  const detailLines: string[] = [];
  if (sub.service) detailLines.push(`Service: ${sub.service}`);
  if (sub.subject) detailLines.push(`Subject: ${sub.subject}`);
  if (sub.academicLevel) detailLines.push(`Academic level: ${sub.academicLevel}`);
  if (sub.deadline) detailLines.push(`Target date: ${sub.deadline}`);

  const text = [
    greeting(sub.clientName),
    "",
    `Thank you — we've received your ${noun}, and it's now with the StudyHuman team.`,
    "",
    ...(detailLines.length ? ["What you sent:", ...detailLines, ""] : []),
    `Your reference: ${reference}`,
    "",
    "What happens next:",
    "1. We review your request and confirm the final price with you.",
    "2. You pay by PayPal or card — nothing is charged before you agree the price.",
    "3. Work begins once your payment is confirmed.",
    "",
    "Need to add anything, or change a detail? Reply to this email and our support team will help you.",
    "",
    "Thank you,",
    "StudyHuman",
  ].join("\n");

  const html = [
    `<p>${escHtml(greeting(sub.clientName))}</p>`,
    `<p>Thank you — we've received your ${escHtml(noun)}, and it's now with the StudyHuman team.</p>`,
    ...(detailLines.length
      ? [
          `<p><strong>What you sent:</strong></p><ul>${detailLines
            .map((l) => `<li>${escHtml(l)}</li>`)
            .join("")}</ul>`,
        ]
      : []),
    `<p>Your reference: <strong>${escHtml(reference)}</strong></p>`,
    `<p><strong>What happens next:</strong></p>`,
    `<ol><li>We review your request and confirm the final price with you.</li>` +
      `<li>You pay by PayPal or card — nothing is charged before you agree the price.</li>` +
      `<li>Work begins once your payment is confirmed.</li></ol>`,
    `<p>Need to add anything, or change a detail? Reply to this email and our support team will help you.</p>`,
    `<p>Thank you,<br>StudyHuman</p>`,
  ].join("\n");

  return {
    from: FROM_ADDRESS,
    fromName: FROM_NAME,
    replyTo: REPLY_TO_ADDRESS,
    to,
    subject,
    text,
    html,
  };
}

/**
 * "Payment confirmed" — sent when the verify-paypal function has
 * marked the payment verified (PayPal itself confirmed the capture).
 * Work begins from this point; the email still promises no dates.
 */
export function buildPaymentConfirmedEmail(
  pay: PaymentSummary,
): BuiltEmail | null {
  const to = usableRecipient(pay.to);
  const reference = String(pay.reference ?? "").trim();
  if (!to || !reference) return null;

  const amount = Number(pay.amount);
  const amountLine =
    Number.isFinite(amount) && amount > 0
      ? `${pay.currency || "USD"} ${amount.toFixed(2)}`
      : null;

  const subject = `Payment confirmed — ref ${reference}`;

  const detailLines: string[] = [];
  if (pay.service) detailLines.push(`Service: ${pay.service}`);
  if (pay.subject) detailLines.push(`Subject: ${pay.subject}`);
  if (amountLine) detailLines.push(`Payment received: ${amountLine}`);

  const text = [
    greeting(pay.clientName),
    "",
    "Good news — your payment has been confirmed, and work on your request has begun.",
    "",
    ...(detailLines.length ? [...detailLines, ""] : []),
    `Your reference: ${reference}`,
    "",
    "A member of the StudyHuman team is now looking after your request. If we need anything else from you, we'll be in touch at this email address.",
    "",
    "Questions in the meantime? Reply to this email and our support team will help you.",
    "",
    "Thank you,",
    "StudyHuman",
  ].join("\n");

  const html = [
    `<p>${escHtml(greeting(pay.clientName))}</p>`,
    `<p>Good news — your payment has been confirmed, and work on your request has begun.</p>`,
    ...(detailLines.length
      ? [
          `<ul>${detailLines
            .map((l) => `<li>${escHtml(l)}</li>`)
            .join("")}</ul>`,
        ]
      : []),
    `<p>Your reference: <strong>${escHtml(reference)}</strong></p>`,
    `<p>A member of the StudyHuman team is now looking after your request. If we need anything else from you, we'll be in touch at this email address.</p>`,
    `<p>Questions in the meantime? Reply to this email and our support team will help you.</p>`,
    `<p>Thank you,<br>StudyHuman</p>`,
  ].join("\n");

  return {
    from: FROM_ADDRESS,
    fromName: FROM_NAME,
    replyTo: REPLY_TO_ADDRESS,
    to,
    subject,
    text,
    html,
  };
}

/**
 * The JSON body for Zoho's send endpoint
 * (POST {mail base}/api/accounts/{accountId}/messages). The API
 * takes one content body per send. We send the PLAIN-TEXT body
 * (mailFormat "plaintext") — that is the exact payload shape the
 * proven MatchWork sender uses against this same Zoho organisation.
 * The HTML body (mailFormat "html") was rejected by Zoho's send
 * endpoint with "Invalid Input" (bisect step 1, Dec 2026: format
 * changed first, replyToAddress deliberately kept so the two
 * variables stay isolated). The From display name ("StudyHuman")
 * is the name configured on the hello@ alias in Zoho — the API
 * sends from the address itself.
 *
 * Bisect step 2 (Dec 2026): the plaintext format alone did NOT fix
 * the "Invalid Input" rejection, so the payload now also drops
 * replyToAddress — it was the remaining field-level difference from
 * the proven MatchWork sender, which sends no Reply-To field at
 * all. BuiltEmail.replyTo still exists and the templates still
 * invite replies (both addresses are aliases of the same mailbox,
 * so replies land there either way); only the Zoho payload omits
 * the field. If sends succeed after this step, replyToAddress was
 * the offending field.
 */
export function buildZohoSendPayload(email: BuiltEmail): Record<string, string> {
  return {
    fromAddress: email.from,
    toAddress: email.to,
    subject: email.subject,
    content: email.text,
    mailFormat: "plaintext",
  };
}
