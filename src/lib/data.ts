import { supabase, isSupabaseConfigured } from "./supabase";

/**
 * StudyHuman data layer.
 *
 * Every write the site makes goes through here. Two modes:
 *
 * - Supabase mode (VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY set):
 *   requests, survey requests, auth, and support messages are stored in
 *   the Supabase tables created by supabase/migrations/001 + 002.
 *   Row Level Security requires every row to belong to an auth user
 *   (`user_id = auth.uid()`), so submissions need a session: the signed-in
 *   user if there is one, otherwise an anonymous session (requires
 *   "Anonymous sign-ins" enabled in the Supabase project's Auth settings —
 *   see BACKEND_SETUP.md). If neither is possible the caller gets a clear
 *   error instead of a silent fake success.
 *
 * - Local demo mode (env vars absent): the same calls save to
 *   localStorage and report mode "local", preserving the original demo
 *   behaviour of the site.
 */

export type DataMode = "supabase" | "local";

export interface WriteResult {
  ok: boolean;
  mode: DataMode;
  id?: string;
  error?: string;
  /** Non-fatal problem the caller should surface (e.g. the request
   *  saved but its file upload failed). */
  warning?: string;
  needsEmailConfirmation?: boolean;
}

const LOCAL_REQUESTS_KEY = "studyhuman_local_requests_v1";
const LOCAL_SURVEY_KEY = "studyhuman_local_survey_requests_v1";
const LOCAL_WRITING_KEY = "studyhuman_local_writing_checks_v1";
const LOCAL_PAYMENTS_KEY = "studyhuman_local_payments_v1";

function saveLocal(key: string, record: Record<string, unknown>): WriteResult {
  try {
    const raw = localStorage.getItem(key);
    const list: unknown[] = raw ? JSON.parse(raw) : [];
    list.push({ ...record, saved_at: new Date().toISOString() });
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Storage unavailable (private mode, quotas) — the demo flow still
    // completes from the user's point of view.
  }
  return { ok: true, mode: "local" };
}

/** Returns the current auth user, creating an anonymous session if allowed. */
async function ensureUserId(): Promise<string | null> {
  if (!supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user) return sessionData.session.user.id;
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.user) return null;
  return data.user.id;
}

/** Form service labels → service_categories names (migrations 001
 *  and 006). The request form's options already are the category
 *  names; only short-form aliases need entries here. */
const SERVICE_CATEGORY_MAP: Record<string, string> = {
  Editing: "Editing & Proofreading",
  Proofreading: "Editing & Proofreading",
  "AI Check": "AI Check & Humanizing",
  Humanizing: "AI Check & Humanizing",
};

async function findCategoryId(serviceLabel?: string): Promise<string | null> {
  if (!supabase || !serviceLabel) return null;
  const name = SERVICE_CATEGORY_MAP[serviceLabel] ?? serviceLabel;
  const { data } = await supabase
    .from("service_categories")
    .select("id")
    .eq("name", name)
    .maybeSingle();
  return data?.id ?? null;
}

export interface HelpRequestInput {
  academicLevel: string;
  subject?: string;
  service?: string;
  deadline?: string;
  description?: string;
  budget?: string;
  /** A real file to upload with the request (Supabase mode). In
   *  local demo mode only its name is recorded. */
  file?: File;
  fileName?: string;
}

export async function submitHelpRequest(input: HelpRequestInput): Promise<WriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    const { file, ...rest } = input;
    return saveLocal(LOCAL_REQUESTS_KEY, {
      ...rest,
      fileName: input.fileName ?? file?.name,
      kind: "help_request",
    });
  }
  const userId = await ensureUserId();
  if (!userId) {
    return {
      ok: false,
      mode: "supabase",
      error:
        "Please log in or create an account so we can attach this request to you — then submit again.",
    };
  }
  const notes: string[] = [];
  if (input.service) notes.push(`Service: ${input.service}`);
  if (input.budget) notes.push(`Budget (USD): ${input.budget}`);
  const description = [input.description?.trim(), notes.join("\n")]
    .filter(Boolean)
    .join("\n\n");
  const { data, error } = await supabase
    .from("requests")
    .insert({
      user_id: userId,
      service_category_id: await findCategoryId(input.service),
      subject: input.subject?.trim() || null,
      academic_level: input.academicLevel || "Undergraduate",
      deadline: input.deadline?.trim() || "Not specified",
      description: description || null,
      status: "submitted",
      ethical_support_confirmed: true,
    })
    .select("id")
    .single();
  if (error) return { ok: false, mode: "supabase", error: error.message };
  notifyRequestReceived(data.id);
  if (input.file) {
    const upload = await uploadRequestFile(data.id, input.file, userId);
    if (!upload.ok) {
      return {
        ok: true,
        mode: "supabase",
        id: data.id,
        warning:
          "Your request was submitted, but the file could not be uploaded. The team has your request and will ask for the file if they need it.",
      };
    }
  }
  return { ok: true, mode: "supabase", id: data.id };
}

export interface SurveyRequestInput {
  researchTitle: string;
  academicLevel: string;
  institution?: string;
  targetParticipants?: string;
  country?: string;
  participantCount?: number;
  completionTime?: string;
  incentive?: string;
  deadline?: string;
  surveyLink?: string;
  notes?: string;
}

export async function submitSurveyRequest(input: SurveyRequestInput): Promise<WriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    return saveLocal(LOCAL_SURVEY_KEY, { ...input, kind: "survey_request" });
  }
  const userId = await ensureUserId();
  if (!userId) {
    return {
      ok: false,
      mode: "supabase",
      error:
        "Please log in or create an account so we can attach this request to you — then submit again.",
    };
  }
  const description = [
    input.notes?.trim(),
    input.institution ? `Institution: ${input.institution}` : "",
    input.completionTime ? `Estimated completion time: ${input.completionTime}` : "",
    input.incentive ? `Incentive per participant: ${input.incentive}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const { data: request, error } = await supabase
    .from("requests")
    .insert({
      user_id: userId,
      service_category_id: await findCategoryId("Survey Participants"),
      subject: input.researchTitle.trim(),
      academic_level: input.academicLevel || "Undergraduate",
      deadline: input.deadline?.trim() || "Not specified",
      description: description || null,
      status: "submitted",
      ethical_support_confirmed: true,
    })
    .select("id")
    .single();
  if (error) return { ok: false, mode: "supabase", error: error.message };
  const { error: surveyError } = await supabase.from("survey_requests").insert({
    request_id: request.id,
    participant_count: input.participantCount && input.participantCount > 0 ? input.participantCount : 1,
    target_country: input.country?.trim() || null,
    participant_type: input.targetParticipants?.trim() || null,
    survey_link: input.surveyLink?.trim() || null,
    screening_requirements: input.notes?.trim() || null,
  });
  if (surveyError) return { ok: false, mode: "supabase", error: surveyError.message };
  notifyRequestReceived(request.id);
  return { ok: true, mode: "supabase", id: request.id };
}

export interface WritingCheckInput {
  /** The submitter's name and email — collected by the form and carried
   *  in the request description, as the static edition does, so a
   *  reviewer can reply. */
  name?: string;
  email?: string;
  academicLevel: string;
  subject?: string;
  reviewType?: string;
  deadline?: string;
  budget?: string;
  writingText?: string;
  instructions?: string;
  /** A real file to upload with the submission (Supabase mode). In
   *  local demo mode only its name is recorded. */
  file?: File;
  fileName?: string;
}

/**
 * AI Check & Humanizing submissions (AI Check & Humanizing page). The
 * submission is a `requests` row under the "AI Check & Humanizing"
 * category (migration 006), whatever review type was picked — the
 * same shape as survey recruitment — with the review payload (review
 * type, the writing itself, instructions) in the `writing_checks`
 * detail table (migration 004). Local demo mode saves to localStorage
 * like the other forms.
 */
export async function submitWritingCheck(input: WritingCheckInput): Promise<WriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    const { file, ...rest } = input;
    return saveLocal(LOCAL_WRITING_KEY, {
      ...rest,
      fileName: input.fileName ?? file?.name,
      kind: "writing_check",
    });
  }
  const userId = await ensureUserId();
  if (!userId) {
    return {
      ok: false,
      mode: "supabase",
      error:
        "Please log in or create an account so we can attach this submission to you — then submit again.",
    };
  }
  const notes: string[] = [];
  if (input.name) notes.push(`Name: ${input.name}`);
  if (input.email) notes.push(`Email: ${input.email}`);
  if (input.reviewType) notes.push(`Review type: ${input.reviewType}`);
  if (input.budget) notes.push(`Budget (USD): ${input.budget}`);
  const description = [input.instructions?.trim(), notes.join("\n")]
    .filter(Boolean)
    .join("\n\n");
  const { data, error } = await supabase
    .from("requests")
    .insert({
      user_id: userId,
      service_category_id: await findCategoryId("AI Check & Humanizing"),
      subject: input.subject?.trim() || null,
      academic_level: input.academicLevel || "Undergraduate",
      deadline: input.deadline?.trim() || "Not specified",
      description: description || null,
      status: "submitted",
      ethical_support_confirmed: true,
    })
    .select("id")
    .single();
  if (error) return { ok: false, mode: "supabase", error: error.message };
  const { error: checkError } = await supabase.from("writing_checks").insert({
    request_id: data.id,
    review_type: input.reviewType?.trim() || null,
    writing_text: input.writingText?.trim() || null,
    instructions: input.instructions?.trim() || null,
    file_name: input.fileName?.trim() || input.file?.name || null,
  });
  if (checkError) return { ok: false, mode: "supabase", error: checkError.message };
  notifyRequestReceived(data.id);
  if (input.file) {
    const upload = await uploadRequestFile(data.id, input.file, userId);
    if (!upload.ok) {
      return {
        ok: true,
        mode: "supabase",
        id: data.id,
        warning:
          "Your submission was received, but the file could not be uploaded. The team has your submission and will ask for the file if they need it.",
      };
    }
  }
  return { ok: true, mode: "supabase", id: data.id };
}

/* ---------------------------- file uploads ---------------------------- */

/** Private Storage bucket created by migration 005. Objects live at
 *  {user_id}/{request_id}/{file name}; request_files.file_url stores
 *  that path (the bucket is private — no public URLs). */
export const REQUEST_FILES_BUCKET = "request-files";

/**
 * Uploads one file for an existing request and registers it in
 * `request_files`. Only real uploads are recorded — callers in local
 * demo mode never reach this (they keep the file name only). If the
 * metadata insert fails after the upload, the orphaned object is
 * removed again on a best-effort basis.
 */
export async function uploadRequestFile(
  requestId: string,
  file: File,
  userId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "File uploads need the backend to be connected." };
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || "file";
  const path = `${userId}/${requestId}/${Date.now()}-${safeName}`;
  const { error: uploadError } = await supabase.storage
    .from(REQUEST_FILES_BUCKET)
    .upload(path, file, { contentType: file.type || undefined });
  if (uploadError) return { ok: false, error: uploadError.message };
  const { error: insertError } = await supabase.from("request_files").insert({
    request_id: requestId,
    user_id: userId,
    file_name: file.name,
    file_url: path,
    file_type: file.type || null,
    file_size: file.size,
  });
  if (insertError) {
    await supabase.storage.from(REQUEST_FILES_BUCKET).remove([path]).catch(() => undefined);
    return { ok: false, error: insertError.message };
  }
  return { ok: true };
}

/* --------------------------- notifications --------------------------- */

/**
 * Asks the notify-client Edge Function to email the client "We've
 * received your request" (sent from hello@getstudyhuman.com,
 * Reply-To support@getstudyhuman.com). Fire-and-forget by design:
 * the function is config-gated (no Zoho secrets → it answers
 * "not_configured" and nothing is sent), and whether the email goes
 * out or not must never affect the submission's own result — the
 * confirmation the client sees is the on-site one. Only the request
 * reference crosses the wire; the function loads everything else
 * server-side from the stored submission.
 */
export function notifyRequestReceived(requestId: string): void {
  if (!isSupabaseConfigured || !supabase || !requestId) return;
  try {
    void supabase.functions
      .invoke("notify-client", {
        body: { kind: "request_received", request_id: requestId },
      })
      .catch(() => undefined);
  } catch {
    // Fire-and-forget: even a synchronous failure is swallowed.
  }
}

/* ------------------------------ payments ----------------------------- */

export interface PaymentInput {
  requestId?: string;
  providerOrderId?: string;
  providerCaptureId?: string;
  amount: number;
  currency?: string;
  payerEmail?: string;
  rawCapture?: unknown;
}

/**
 * Records a PayPal capture (see src/lib/payments.ts). The status is
 * ALWAYS 'pending_verification': a browser-side capture is not proof
 * of payment, and only a server-side check against PayPal's API may
 * verify it (migration 003, FOLLOW_UP.md). In local demo mode the
 * record goes to localStorage like everything else.
 */
export async function recordPayment(input: PaymentInput): Promise<WriteResult> {
  const record = {
    provider: "paypal",
    provider_order_id: input.providerOrderId ?? null,
    provider_capture_id: input.providerCaptureId ?? null,
    amount: input.amount,
    currency: input.currency ?? "USD",
    status: "pending_verification",
    payer_email: input.payerEmail ?? null,
  };
  if (!isSupabaseConfigured || !supabase) {
    return saveLocal(LOCAL_PAYMENTS_KEY, { ...record, request_id: input.requestId ?? null });
  }
  const userId = await ensureUserId();
  if (!userId) {
    return {
      ok: false,
      mode: "supabase",
      error: "Payment completed with PayPal, but there is no session to record it under.",
    };
  }
  const { data, error } = await supabase
    .from("payments")
    .insert({
      ...record,
      user_id: userId,
      request_id: input.requestId ?? null,
      raw_capture: input.rawCapture ?? null,
    })
    .select("id")
    .single();
  if (error) return { ok: false, mode: "supabase", error: error.message };
  return { ok: true, mode: "supabase", id: data.id };
}

export interface PaymentVerification {
  /** The payments row's status after the check. */
  status: string;
  reason?: string;
}

/**
 * Asks the verify-paypal Edge Function to re-check a recorded capture
 * against PayPal's API (the secret key lives only in the function).
 * Resolves with the function's verdict; any failure — function
 * unreachable, not deployed yet, local demo mode — resolves as
 * 'pending_verification', never as verified.
 */
export async function verifyPayment(paymentId: string): Promise<PaymentVerification> {
  if (!isSupabaseConfigured || !supabase || !paymentId) {
    return { status: "pending_verification" };
  }
  try {
    const { data, error } = await supabase.functions.invoke("verify-paypal", {
      body: { payment_id: paymentId },
    });
    if (error || !data || typeof data !== "object") {
      return { status: "pending_verification" };
    }
    const verdict = data as { status?: unknown; reason?: unknown };
    return {
      status: typeof verdict.status === "string" ? verdict.status : "pending_verification",
      reason: typeof verdict.reason === "string" ? verdict.reason : undefined,
    };
  } catch {
    return { status: "pending_verification" };
  }
}

export interface PaymentRecord {
  id?: string;
  amount: number;
  currency: string;
  status: string;
  createdAt?: string;
  providerOrderId?: string | null;
  providerCaptureId?: string | null;
}

/** Human label for a payment status — honest wording, never "Paid"
 *  for a capture nobody has verified server-side yet. */
export function paymentStatusLabel(status: string): string {
  switch (status) {
    case "pending_verification":
      return "Pending verification";
    case "verified":
      return "Verified";
    case "failed":
      return "Failed";
    case "refunded":
      return "Refunded";
    default:
      return status;
  }
}

/**
 * The signed-in user's own payments ("My payments" on the dashboard).
 * Supabase mode reads the user's `payments` rows (RLS restricts the
 * select to their own); no session means no rows to show — it does
 * NOT create an anonymous session just to look. Local demo mode reads
 * the locally recorded payments. Newest first.
 */
export async function listMyPayments(): Promise<{ mode: DataMode; payments: PaymentRecord[] }> {
  if (!isSupabaseConfigured || !supabase) {
    try {
      const raw = localStorage.getItem(LOCAL_PAYMENTS_KEY);
      const list: Array<Record<string, unknown>> = raw ? JSON.parse(raw) : [];
      return {
        mode: "local",
        payments: list
          .map((r) => ({
            amount: Number(r.amount) || 0,
            currency: String(r.currency ?? "USD"),
            status: String(r.status ?? "pending_verification"),
            createdAt: typeof r.saved_at === "string" ? r.saved_at : undefined,
            providerOrderId: (r.provider_order_id as string | null) ?? null,
            providerCaptureId: (r.provider_capture_id as string | null) ?? null,
          }))
          .reverse(),
      };
    } catch {
      return { mode: "local", payments: [] };
    }
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { mode: "supabase", payments: [] };
  const { data, error } = await supabase
    .from("payments")
    .select("id, amount, currency, status, created_at, provider_order_id, provider_capture_id")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });
  if (error || !data) return { mode: "supabase", payments: [] };
  return {
    mode: "supabase",
    payments: data.map((r) => ({
      id: r.id,
      amount: Number(r.amount) || 0,
      currency: r.currency ?? "USD",
      status: r.status ?? "pending_verification",
      createdAt: r.created_at ?? undefined,
      providerOrderId: r.provider_order_id,
      providerCaptureId: r.provider_capture_id,
    })),
  };
}

/* ---------------------------- my requests ---------------------------- */

export interface MyRequestRecord {
  id?: string;
  title: string;
  academicLevel?: string;
  status: string;
  deadline?: string;
  createdAt?: string;
}

/** Human label for a stored request status ("submitted",
 *  "in_progress", …) without inventing workflow states. */
export function requestStatusLabel(status: string): string {
  const words = status.replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : status;
}

function readLocalList(key: string): Array<Record<string, unknown>> {
  try {
    const raw = localStorage.getItem(key);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? (list as Array<Record<string, unknown>>) : [];
  } catch {
    return [];
  }
}

/**
 * The user's own requests for the dashboard's "My requests" list.
 * Supabase mode reads the signed-in user's `requests` rows (RLS
 * restricts the select to their own); no session means no rows —
 * it does NOT create an anonymous session just to look. Local demo
 * mode reads the submissions recorded in this browser by the three
 * forms (help, survey, writing check). Newest first.
 */
export async function listMyRequests(): Promise<{ mode: DataMode; requests: MyRequestRecord[] }> {
  if (!isSupabaseConfigured || !supabase) {
    const fromLocal = (
      key: string,
      titleOf: (r: Record<string, unknown>) => string,
    ): MyRequestRecord[] =>
      readLocalList(key).map((r) => ({
        title: titleOf(r),
        academicLevel: typeof r.academicLevel === "string" ? r.academicLevel : undefined,
        status: "submitted",
        deadline: typeof r.deadline === "string" ? r.deadline : undefined,
        createdAt: typeof r.saved_at === "string" ? r.saved_at : undefined,
      }));
    const all = [
      ...fromLocal(LOCAL_REQUESTS_KEY, (r) =>
        String(r.subject || r.service || "Help request")),
      ...fromLocal(LOCAL_SURVEY_KEY, (r) =>
        String(r.researchTitle || "Survey recruitment request")),
      ...fromLocal(LOCAL_WRITING_KEY, (r) =>
        String(r.subject || r.reviewType || "Writing check")),
    ];
    all.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
    return { mode: "local", requests: all };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { mode: "supabase", requests: [] };
  const { data, error } = await supabase
    .from("requests")
    .select("id, subject, academic_level, deadline, status, created_at, service_categories(name)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });
  if (error || !data) return { mode: "supabase", requests: [] };
  return {
    mode: "supabase",
    requests: data.map((r) => {
      const category = (r as { service_categories?: { name?: string } | null }).service_categories;
      return {
        id: r.id,
        title: r.subject || category?.name || "Request",
        academicLevel: r.academic_level ?? undefined,
        status: r.status ?? "submitted",
        deadline: r.deadline ?? undefined,
        createdAt: r.created_at ?? undefined,
      };
    }),
  };
}

/* ------------------------------- auth ------------------------------- */

const LOCAL_USER_KEY = "studyhuman_local_user_v1";

export interface CurrentUser {
  email: string;
  name?: string;
}

function saveLocalUser(user: CurrentUser): void {
  try {
    localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(user));
  } catch {
    // Storage unavailable — the demo flow still completes.
  }
}

function readLocalUser(): CurrentUser | null {
  try {
    const raw = localStorage.getItem(LOCAL_USER_KEY);
    const parsed = raw ? (JSON.parse(raw) as CurrentUser) : null;
    return parsed && parsed.email ? parsed : null;
  } catch {
    return null;
  }
}

function userFromSession(session: { user?: { email?: string | null; user_metadata?: Record<string, unknown> } } | null): CurrentUser | null {
  const user = session?.user;
  if (!user || !user.email) return null;
  const name = user.user_metadata?.full_name;
  return { email: user.email, name: typeof name === "string" && name ? name : undefined };
}

/** The signed-in user, if any. Supabase mode reads the real auth
 *  session; local demo mode reads the on-device marker the sign-in /
 *  sign-up flows below record (no password is ever stored). */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    return userFromSession(data.session);
  }
  return readLocalUser();
}

/** Subscribe to signed-in state changes. Returns an unsubscribe
 *  function. Supabase mode uses the client's auth listener; local
 *  demo mode follows cross-tab storage changes (same-tab updates are
 *  picked up by callers re-reading getCurrentUser after an action). */
export function onCurrentUserChange(cb: (user: CurrentUser | null) => void): () => void {
  if (supabase) {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      cb(userFromSession(session));
    });
    return () => data.subscription.unsubscribe();
  }
  const handler = (e: StorageEvent) => {
    if (e.key === LOCAL_USER_KEY) cb(readLocalUser());
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

export async function signInWithEmail(email: string, password: string): Promise<WriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    saveLocalUser({ email });
    return { ok: true, mode: "local" };
  }
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { ok: false, mode: "supabase", error: error.message };
  return { ok: true, mode: "supabase" };
}

export interface SignUpInput {
  email: string;
  password: string;
  fullName: string;
  country?: string;
  academicLevel?: string;
  subjectArea?: string;
  helpNeeded?: string;
}

export async function signUpWithEmail(input: SignUpInput): Promise<WriteResult> {
  if (!isSupabaseConfigured || !supabase) {
    saveLocalUser({ email: input.email, name: input.fullName });
    return { ok: true, mode: "local" };
  }
  const { data, error } = await supabase.auth.signUp({
    email: input.email,
    password: input.password,
    options: {
      data: {
        full_name: input.fullName,
        country: input.country ?? "",
        academic_level: input.academicLevel ?? "",
        subject_area: input.subjectArea ?? "",
        help_needed: input.helpNeeded ?? "",
      },
    },
  });
  if (error) return { ok: false, mode: "supabase", error: error.message };
  // The handle_new_user trigger (migration 001) creates the profiles row
  // from this metadata. No session means the project requires email
  // confirmation before the first sign-in.
  return { ok: true, mode: "supabase", needsEmailConfirmation: !data.session };
}

export async function signOutUser(): Promise<void> {
  try {
    localStorage.removeItem(LOCAL_USER_KEY);
  } catch {
    // Nothing to clear.
  }
  if (supabase) await supabase.auth.signOut();
}

/* ----------------------------- messages ----------------------------- */

export interface ConversationThread {
  id: string;
  title: string;
  subtitle: string;
  status: string;
  updatedAt?: string;
}

export interface ConversationMessage {
  id?: string;
  fromMe: boolean;
  text: string;
  createdAt?: string;
}

/**
 * The signed-in user's real conversations for the Messages page
 * (configured mode only — the page keeps its demo threads in local
 * demo mode and never calls this). RLS restricts the select to
 * conversations the user participates in. No session → no threads.
 */
export async function listMyConversations(): Promise<{ mode: DataMode; threads: ConversationThread[] }> {
  if (!isSupabaseConfigured || !supabase) return { mode: "local", threads: [] };
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { mode: "supabase", threads: [] };
  const { data, error } = await supabase
    .from("conversations")
    .select("id, status, updated_at, helper_id, helpers(display_name, title)")
    .order("updated_at", { ascending: false });
  if (error || !data) return { mode: "supabase", threads: [] };
  return {
    mode: "supabase",
    threads: data.map((c) => {
      const helper = (c as { helpers?: { display_name?: string; title?: string } | null }).helpers;
      return {
        id: c.id,
        title: helper?.display_name || "StudyHuman Support",
        subtitle: helper?.title || "Support conversation",
        status: c.status ?? "open",
        updatedAt: c.updated_at ?? undefined,
      };
    }),
  };
}

/** Messages of one conversation, oldest first. `fromMe` is resolved
 *  against the current session user. */
export async function listConversationMessages(
  conversationId: string,
): Promise<ConversationMessage[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return [];
  const { data, error } = await supabase
    .from("messages")
    .select("id, sender_id, message_body, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return data.map((m) => ({
    id: m.id,
    fromMe: m.sender_id === user.id,
    text: m.message_body,
    createdAt: m.created_at ?? undefined,
  }));
}

/** Sends a message into an existing conversation (configured mode). */
export async function sendConversationMessage(
  conversationId: string,
  body: string,
): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return false;
  const { error } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    sender_id: user.id,
    message_body: body,
  });
  return !error;
}

/**
 * Persists a message to the signed-in user's support conversation.
 * The Messages page calls it in local demo mode (where the page
 * still renders its demo threads); in configured mode the page
 * sends into the open conversation via sendConversationMessage
 * instead. No-ops in local demo mode or when there is no session
 * (support chat requires an account once the backend is live).
 */
export async function sendSupportMessage(body: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return false;
  let conversationId: string | null = null;
  const { data: existing } = await supabase
    .from("conversations")
    .select("id")
    .eq("student_id", user.id)
    .is("helper_id", null)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing) {
    conversationId = existing.id;
  } else {
    const { data: created, error } = await supabase
      .from("conversations")
      .insert({ student_id: user.id, status: "open" })
      .select("id")
      .single();
    if (error) return false;
    conversationId = created.id;
  }
  const { error } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    sender_id: user.id,
    message_body: body,
  });
  return !error;
}

/* -------------------------------- jobs ------------------------------- */

/**
 * The writers' jobs board (migration 008). A request becomes a JOB
 * only when a payment against it is 'verified' — before that it is
 * invisible to writers. The board itself is the `job_board` view,
 * which exposes only work fields (service, subject, level, quantity,
 * deadline, description, estimate) and only to approved helpers:
 * signed-in users whose profile role is 'helper' with a verified
 * helpers row — the same test the database's is_helper() makes.
 * Client names and emails never reach this layer.
 */

export interface ApprovedHelper {
  helperId: string;
  displayName?: string;
}

/**
 * The signed-in user's approved-helper identity, or null when they
 * are not an approved writer (the normal case — most visitors are
 * clients). Mirrors public.is_helper() / current_helper_id() in
 * migration 008. Local demo mode has no writers: always null.
 */
export async function getApprovedHelper(): Promise<ApprovedHelper | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile || profile.role !== "helper") return null;
  const { data: helper } = await supabase
    .from("helpers")
    .select("id, display_name, is_verified")
    .eq("profile_id", user.id)
    .maybeSingle();
  if (!helper || !helper.is_verified) return null;
  return { helperId: helper.id, displayName: helper.display_name ?? undefined };
}

export interface JobRecord {
  requestId: string;
  service?: string;
  subject?: string;
  academicLevel?: string;
  quantityType?: string;
  quantity?: number;
  participantCount?: number;
  deadline?: string;
  description?: string;
  estimatedMin?: number;
  estimatedMax?: number;
  finalPrice?: number;
  /** The verified payment amount for this request (migration 009). */
  paidAmount?: number;
  /** The writer's pay: 30% of paidAmount, computed by the view. */
  helperPay?: number;
  createdAt?: string;
}

/** Paid, unclaimed jobs from the job_board view (helpers only —
 *  the view itself returns nothing to anyone else). Newest first. */
export async function listAvailableJobs(): Promise<JobRecord[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("job_board")
    .select(
      "request_id, service, subject, academic_level, quantity_type, quantity, participant_count, deadline, description, estimated_min_price, estimated_max_price, final_price, created_at, paid_amount, helper_pay",
    )
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data.map((r) => ({
    requestId: r.request_id,
    service: r.service ?? undefined,
    subject: r.subject ?? undefined,
    academicLevel: r.academic_level ?? undefined,
    quantityType: r.quantity_type ?? undefined,
    quantity: r.quantity ?? undefined,
    participantCount: r.participant_count ?? undefined,
    deadline: r.deadline ?? undefined,
    description: r.description ?? undefined,
    estimatedMin: r.estimated_min_price != null ? Number(r.estimated_min_price) : undefined,
    estimatedMax: r.estimated_max_price != null ? Number(r.estimated_max_price) : undefined,
    finalPrice: r.final_price != null ? Number(r.final_price) : undefined,
    paidAmount: r.paid_amount != null ? Number(r.paid_amount) : undefined,
    helperPay: r.helper_pay != null ? Number(r.helper_pay) : undefined,
    createdAt: r.created_at ?? undefined,
  }));
}

export interface MyJobRecord {
  id: string;
  title: string;
  service?: string;
  academicLevel?: string;
  deadline?: string;
  status: string;
  claimedAt?: string;
  finalPrice?: number;
  estimatedMin?: number;
  estimatedMax?: number;
}

/** Jobs the given helper has claimed, newest claim first. RLS lets
 *  a helper read requests they claimed (migration 008). */
export async function listMyJobs(helperId: string): Promise<MyJobRecord[]> {
  if (!isSupabaseConfigured || !supabase || !helperId) return [];
  const { data, error } = await supabase
    .from("requests")
    .select("id, subject, academic_level, deadline, status, claimed_at, final_price, estimated_min_price, estimated_max_price, service_categories(name)")
    .eq("claimed_by", helperId)
    .order("claimed_at", { ascending: false });
  if (error || !data) return [];
  return data.map((r) => {
    const category = (r as { service_categories?: { name?: string } | null }).service_categories;
    return {
      id: r.id,
      title: r.subject || category?.name || "Request",
      service: category?.name ?? undefined,
      academicLevel: r.academic_level ?? undefined,
      deadline: r.deadline ?? undefined,
      status: r.status ?? "in_progress",
      claimedAt: r.claimed_at ?? undefined,
      finalPrice: r.final_price != null ? Number(r.final_price) : undefined,
      estimatedMin: r.estimated_min_price != null ? Number(r.estimated_min_price) : undefined,
      estimatedMax: r.estimated_max_price != null ? Number(r.estimated_max_price) : undefined,
    };
  });
}

/**
 * Claims a job for the helper. The update is filtered to rows that
 * are still unclaimed, so two writers racing get exactly one winner;
 * RLS (migration 008) additionally requires the job to be paid and
 * the claimer to be an approved helper claiming for themselves.
 * Claiming also assigns the request to the helper and moves it to
 * 'in_progress' — work starts once a job is paid AND claimed.
 */
export async function claimJob(
  requestId: string,
  helperId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "Jobs need the backend to be connected." };
  }
  if (!requestId || !helperId) return { ok: false, error: "Missing job or writer." };
  const { data, error } = await supabase
    .from("requests")
    .update({
      claimed_by: helperId,
      helper_id: helperId,
      claimed_at: new Date().toISOString(),
      status: "in_progress",
    })
    .eq("id", requestId)
    .is("claimed_by", null)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "That job has just been claimed by another writer." };
  }
  return { ok: true };
}
