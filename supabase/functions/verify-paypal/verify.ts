/**
 * Pure verification decision for a StudyHuman PayPal payment.
 *
 * Given the payments-table row's expectations (amount, currency, the
 * PayPal order/capture ids recorded at checkout) and the order as
 * fetched server-side from PayPal's LIVE API, decide whether the
 * capture may be treated as verified. No I/O lives here — index.ts
 * fetches, this decides — so the rules are unit-testable and can never
 * be bypassed by a client: the browser's own capture object is never
 * an input.
 *
 * Every doubt is a "no": wrong status, wrong amount, wrong currency,
 * wrong payee, a capture that is not on the order, or a server that
 * does not know which merchant it is expecting.
 */

export interface PayPalAmount {
  value: string;
  currency_code: string;
}

export interface PayPalCapture {
  id: string;
  status: string;
  amount?: PayPalAmount;
}

export interface PayPalPayee {
  email_address?: string;
  merchant_id?: string;
}

export interface PayPalPurchaseUnit {
  payee?: PayPalPayee;
  payments?: { captures?: PayPalCapture[] };
}

export interface PayPalOrder {
  id: string;
  status?: string;
  purchase_units?: PayPalPurchaseUnit[];
}

export interface ExpectedPayment {
  /** Expected amount in major units, e.g. 25.5 for $25.50. */
  amount: number;
  currency: string;
  orderId?: string | null;
  captureId?: string | null;
}

export interface MerchantIdentity {
  merchantId?: string;
  merchantEmail?: string;
}

export type VerificationDecision =
  | { ok: true; captureId: string }
  | { ok: false; reason: string };

function toCents(value: number): number {
  return Math.round(value * 100);
}

export function decideVerification(
  expected: ExpectedPayment,
  order: PayPalOrder | null | undefined,
  merchant: MerchantIdentity,
): VerificationDecision {
  if (!order) {
    return { ok: false, reason: "PayPal order could not be loaded." };
  }
  if (expected.orderId && order.id && expected.orderId !== order.id) {
    return {
      ok: false,
      reason: "The PayPal order id does not match the recorded order.",
    };
  }

  const units = order.purchase_units ?? [];

  // Locate the capture: the recorded one when we have its id (it must
  // be on THIS order), otherwise the order's first capture.
  let capture: PayPalCapture | undefined;
  let captureUnit: PayPalPurchaseUnit | undefined;
  if (expected.captureId) {
    for (const unit of units) {
      const found = (unit.payments?.captures ?? []).find(
        (c) => c.id === expected.captureId,
      );
      if (found) {
        capture = found;
        captureUnit = unit;
        break;
      }
    }
    if (!capture) {
      return {
        ok: false,
        reason: "The recorded capture is not part of this PayPal order.",
      };
    }
  } else {
    for (const unit of units) {
      const first = unit.payments?.captures?.[0];
      if (first) {
        capture = first;
        captureUnit = unit;
        break;
      }
    }
    if (!capture) {
      return { ok: false, reason: "The PayPal order has no capture." };
    }
  }

  if (capture.status !== "COMPLETED") {
    return {
      ok: false,
      reason: `The capture status is ${capture.status || "unknown"}, not COMPLETED.`,
    };
  }

  const capturedValue = Number(capture.amount?.value);
  if (!capture.amount || !Number.isFinite(capturedValue)) {
    return { ok: false, reason: "The capture carries no readable amount." };
  }
  if (toCents(capturedValue) !== toCents(expected.amount)) {
    return {
      ok: false,
      reason: `The captured amount ${capture.amount.value} does not match the expected amount ${expected.amount.toFixed(2)}.`,
    };
  }

  const capturedCurrency = capture.amount.currency_code;
  if (capturedCurrency !== "USD") {
    return {
      ok: false,
      reason: `The captured currency is ${capturedCurrency || "unknown"}, not USD.`,
    };
  }
  if (capturedCurrency !== expected.currency) {
    return {
      ok: false,
      reason: `The captured currency ${capturedCurrency} does not match the expected currency ${expected.currency}.`,
    };
  }

  // The money must have landed with StudyHuman, not with anyone else.
  const payee = captureUnit?.payee;
  if (merchant.merchantId) {
    if (!payee?.merchant_id || payee.merchant_id !== merchant.merchantId) {
      return {
        ok: false,
        reason: "The payment was not made to StudyHuman's PayPal account.",
      };
    }
  } else if (merchant.merchantEmail) {
    const payeeEmail = (payee?.email_address ?? "").toLowerCase();
    if (!payeeEmail || payeeEmail !== merchant.merchantEmail.toLowerCase()) {
      return {
        ok: false,
        reason: "The payment was not made to StudyHuman's PayPal account.",
      };
    }
  } else {
    return {
      ok: false,
      reason: "The server does not know which PayPal account to expect.",
    };
  }

  return { ok: true, captureId: capture.id };
}
