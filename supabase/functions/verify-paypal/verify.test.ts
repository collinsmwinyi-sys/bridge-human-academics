/**
 * Unit tests for the verify-paypal decision logic (verify.ts).
 * Run with:  node --test supabase/functions/verify-paypal/verify.test.ts
 * (Node ≥ 22 with type stripping; Deno's test runner also accepts it.)
 * PayPal responses are mocked — no network, no credentials.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { decideVerification, type PayPalOrder } from "./verify.ts";

const MERCHANT = { merchantId: "7MZWX44QST4VE" };

function orderWith(overrides: {
  captureStatus?: string;
  value?: string;
  currency?: string;
  merchantId?: string;
  email?: string;
  captureId?: string;
}): PayPalOrder {
  return {
    id: "ORDER123",
    status: "COMPLETED",
    purchase_units: [
      {
        payee: {
          merchant_id: overrides.merchantId ?? "7MZWX44QST4VE",
          email_address: overrides.email ?? "collinsmwinyi@gmail.com",
        },
        payments: {
          captures: [
            {
              id: overrides.captureId ?? "CAPTURE123",
              status: overrides.captureStatus ?? "COMPLETED",
              amount: {
                value: overrides.value ?? "25.50",
                currency_code: overrides.currency ?? "USD",
              },
            },
          ],
        },
      },
    ],
  };
}

const EXPECTED = {
  amount: 25.5,
  currency: "USD",
  orderId: "ORDER123",
  captureId: "CAPTURE123",
};

test("completed capture, matching amount/currency/payee → verified", () => {
  const d = decideVerification(EXPECTED, orderWith({}), MERCHANT);
  assert.equal(d.ok, true);
  if (d.ok) assert.equal(d.captureId, "CAPTURE123");
});

test("payee matched by email when no merchant id is configured", () => {
  const d = decideVerification(EXPECTED, orderWith({}), {
    merchantEmail: "CollinsMwinyi@Gmail.com",
  });
  assert.equal(d.ok, true);
});

test("wrong amount → not verified", () => {
  const d = decideVerification(EXPECTED, orderWith({ value: "25.51" }), MERCHANT);
  assert.equal(d.ok, false);
});

test("wrong payee (merchant id) → not verified", () => {
  const d = decideVerification(
    EXPECTED,
    orderWith({ merchantId: "SOMEONEELSE" }),
    MERCHANT,
  );
  assert.equal(d.ok, false);
});

test("wrong payee (email) → not verified", () => {
  const d = decideVerification(EXPECTED, orderWith({ email: "other@example.com" }), {
    merchantEmail: "collinsmwinyi@gmail.com",
  });
  assert.equal(d.ok, false);
});

test("capture still PENDING → not verified", () => {
  const d = decideVerification(
    EXPECTED,
    orderWith({ captureStatus: "PENDING" }),
    MERCHANT,
  );
  assert.equal(d.ok, false);
});

test("PayPal API error (no order) → not verified", () => {
  const d = decideVerification(EXPECTED, null, MERCHANT);
  assert.equal(d.ok, false);
});

test("recorded capture is not on the order → not verified", () => {
  const d = decideVerification(
    EXPECTED,
    orderWith({ captureId: "DIFFERENTCAPTURE" }),
    MERCHANT,
  );
  assert.equal(d.ok, false);
});

test("non-USD capture → not verified", () => {
  const d = decideVerification(
    EXPECTED,
    orderWith({ currency: "EUR" }),
    MERCHANT,
  );
  assert.equal(d.ok, false);
});

test("order id mismatch → not verified", () => {
  const order = orderWith({});
  order.id = "ANOTHERORDER";
  const d = decideVerification(EXPECTED, order, MERCHANT);
  assert.equal(d.ok, false);
});

test("no merchant identity configured → not verified", () => {
  const d = decideVerification(EXPECTED, orderWith({}), {});
  assert.equal(d.ok, false);
});
