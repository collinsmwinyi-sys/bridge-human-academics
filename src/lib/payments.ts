import { recordPayment, verifyPayment } from "./data";

/**
 * PayPal Checkout (Smart Buttons) — StudyHuman's only payment
 * integration. One PayPal checkout covers both ways customers asked
 * to pay: from a PayPal account, or by card as a guest.
 *
 * Config-gated, like the Supabase wiring: set VITE_PAYPAL_CLIENT_ID
 * (the client ID from the PayPal developer dashboard — sandbox for
 * testing, live for production) and the buttons appear in the request
 * flow. Without it, `isPaypalConfigured` is false, no SDK is loaded,
 * and the site keeps its previous behaviour (local test states)
 * exactly. Submissions themselves are on-site only — the data layer
 * has no email fallback.
 *
 * Currency is always USD: PayPal does not transact in KES, and
 * StudyHuman's prices are quoted in USD.
 *
 * Honesty rule: a capture completed in the browser is NOT proof of
 * payment. Captures are recorded through the data layer with status
 * 'pending_verification', then the verify-paypal Edge Function is
 * asked to re-check the capture against PayPal's API (only it holds
 * the secret key); the caller is told the outcome — 'verified' only
 * when PayPal itself confirms, otherwise the payment stays pending.
 * See FOLLOW_UP.md for the deploy order.
 */

const clientId = import.meta.env.VITE_PAYPAL_CLIENT_ID as string | undefined;

export const isPaypalConfigured: boolean = Boolean(clientId);

/** PayPal does not transact in KES — charges are always in USD. */
export const PAYPAL_CURRENCY = "USD";

/* --- Minimal typings for the PayPal JS SDK (no SDK package needed) --- */

export interface PaypalCaptureDetails {
  id: string;
  status?: string;
  payer?: { email_address?: string };
  purchase_units?: Array<{
    payments?: {
      captures?: Array<{
        id: string;
        amount?: { value: string; currency_code: string };
      }>;
    };
  }>;
}

interface PaypalActions {
  order: {
    create: (data: unknown) => Promise<string>;
    capture: () => Promise<PaypalCaptureDetails>;
  };
}

interface PaypalButtonsOptions {
  createOrder: (data: unknown, actions: PaypalActions) => Promise<string>;
  onApprove: (data: { orderID: string }, actions: PaypalActions) => Promise<void>;
  onError?: (err: unknown) => void;
  onCancel?: () => void;
}

interface PaypalNamespace {
  Buttons: (options: PaypalButtonsOptions) => {
    render: (container: HTMLElement) => Promise<void>;
  };
}

declare global {
  interface Window {
    paypal?: PaypalNamespace;
  }
}

let sdkPromise: Promise<PaypalNamespace> | null = null;

/** Loads the PayPal JS SDK once. Rejects if it cannot be loaded. */
export function loadPaypalSdk(): Promise<PaypalNamespace> {
  if (window.paypal?.Buttons) return Promise.resolve(window.paypal);
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<PaypalNamespace>((resolve, reject) => {
    const script = document.createElement("script");
    script.src =
      "https://www.paypal.com/sdk/js?client-id=" +
      encodeURIComponent(clientId as string) +
      "&currency=" +
      PAYPAL_CURRENCY +
      "&intent=capture";
    script.onload = () => {
      if (window.paypal?.Buttons) resolve(window.paypal);
      else reject(new Error("PayPal SDK loaded without Buttons"));
    };
    script.onerror = () => {
      sdkPromise = null; // allow a later retry
      reject(new Error("PayPal SDK failed to load"));
    };
    document.head.appendChild(script);
  });
  return sdkPromise;
}

export interface PaypalPaidInfo {
  orderId: string;
  captureId?: string;
  /** True when the capture was stored through the data layer. */
  recorded: boolean;
  /**
   * Server-side verification outcome: 'verified' only when PayPal
   * itself confirmed the capture via the verify-paypal function;
   * 'pending' when confirmation is still outstanding (or the function
   * could not be reached); 'failed' when PayPal's answer contradicted
   * the record; 'unrecorded' when the capture was not even stored.
   */
  verification: "verified" | "pending" | "failed" | "unrecorded";
}

export interface RenderPaypalOptions {
  /** Amount to charge, in USD. Must be > 0. */
  amount: number;
  description: string;
  /** The requests row this payment belongs to, when one exists. */
  requestId?: string;
  onPaid?: (info: PaypalPaidInfo) => void;
  onError?: (message: string) => void;
  onCancel?: () => void;
}

/**
 * Renders PayPal Smart Buttons (PayPal + card) into `container`.
 * On approval the order is captured in the browser and the capture is
 * recorded via recordPayment() with status 'pending_verification' —
 * never as finally paid (see the module note above).
 */
export async function renderPaypalButtons(
  container: HTMLElement,
  options: RenderPaypalOptions,
): Promise<void> {
  if (!isPaypalConfigured) return;
  if (!(options.amount > 0)) {
    options.onError?.("There is no amount to pay yet.");
    return;
  }
  const paypal = await loadPaypalSdk();
  const buttons = paypal.Buttons({
    createOrder: (_data, actions) =>
      actions.order.create({
        intent: "CAPTURE",
        purchase_units: [
          {
            amount: {
              value: options.amount.toFixed(2),
              currency_code: PAYPAL_CURRENCY,
            },
            description: options.description,
          },
        ],
      }),
    onApprove: async (data, actions) => {
      try {
        const details = await actions.order.capture();
        const capture = details.purchase_units?.[0]?.payments?.captures?.[0];
        const result = await recordPayment({
          requestId: options.requestId,
          providerOrderId: data.orderID || details.id,
          providerCaptureId: capture?.id,
          amount: options.amount,
          currency: PAYPAL_CURRENCY,
          payerEmail: details.payer?.email_address,
          rawCapture: details,
        });
        let verification: PaypalPaidInfo["verification"] = "unrecorded";
        if (result.ok && result.id) {
          const verdict = await verifyPayment(result.id);
          verification =
            verdict.status === "verified"
              ? "verified"
              : verdict.status === "failed"
                ? "failed"
                : "pending";
        } else if (result.ok) {
          // Recorded locally only (demo mode): nothing can verify it.
          verification = "pending";
        }
        options.onPaid?.({
          orderId: data.orderID || details.id,
          captureId: capture?.id,
          recorded: result.ok,
          verification,
        });
      } catch {
        options.onError?.(
          "PayPal could not complete the capture. If PayPal shows a charge, contact us before paying again so we can match it to your request.",
        );
      }
    },
    onError: () =>
      options.onError?.(
        "PayPal could not complete the payment — no charge was made. You can try again, or email us and we will arrange payment with you.",
      ),
    onCancel: () => options.onCancel?.(),
  });
  await buttons.render(container);
}
