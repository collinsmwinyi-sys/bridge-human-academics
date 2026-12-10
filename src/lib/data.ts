import { supabase, isSupabaseConfigured } from "./supabase";
import { redactContacts, containsContact } from "./redact";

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

/** File types whose text the browser can read (txt/md/csv and
 *  anything served as text/*). Only these get the pre-upload
 *  contact redaction — the stored copy is already clean. */
export function isReadableTextFile(file: { name: string; type?: string }): boolean {
  return /^text\//.test(file.type ?? "") || /\.(txt|md|csv)$/i.test(file.name);
}

export function isImageFile(file: { name: string; type?: string }): boolean {
  return /^image\//.test(file.type ?? "") || /\.(jpe?g|png|webp|gif)$/i.test(file.name);
}

/** OCR text detection where the browser offers it (Chrome's
 *  TextDetector). Resolves null when the capability is absent or
 *  fails — callers must treat null as "not checked", never as
 *  "checked and clean". */
async function detectImageText(file: File): Promise<string | null> {
  const w = window as unknown as {
    TextDetector?: new () => {
      detect: (src: ImageBitmap) => Promise<Array<{ rawValue?: string }>>;
    };
  };
  if (
    typeof window === "undefined" ||
    typeof w.TextDetector !== "function" ||
    typeof createImageBitmap !== "function"
  ) {
    return null;
  }
  try {
    const bmp = await createImageBitmap(file);
    const blocks = await new w.TextDetector().detect(bmp);
    return (blocks || []).map((b) => b.rawValue ?? "").join(" ");
  } catch {
    return null;
  }
}

/**
 * The picture checks, run before the warning gate and any upload:
 * the file name is scanned for contact details, and where text
 * detection exists the image itself is OCR-scanned. A hit in
 * either REJECTS the picture (redact-by-rejection — an image
 * cannot be span-redacted). Where no text detection exists the
 * picture may proceed, but `needsReview` is true so the stored
 * row is flagged for human review (migration 012) — the check
 * honestly reports that no OCR pass happened.
 */
export async function checkImageBeforeUpload(
  file: File,
): Promise<{ ok: boolean; reason?: string; needsReview: boolean }> {
  if (!isImageFile(file)) return { ok: true, needsReview: false };
  if (containsContact(file.name)) {
    return {
      ok: false,
      reason:
        "That picture's file name contains contact details — rename the file and try again. The picture was not uploaded.",
      needsReview: false,
    };
  }
  const text = await detectImageText(file);
  if (text != null) {
    if (containsContact(text)) {
      return {
        ok: false,
        reason:
          "That picture contains contact details, so it was not uploaded. Pictures must never contain phone numbers, email addresses, handles or QR codes.",
        needsReview: false,
      };
    }
    return { ok: true, needsReview: false };
  }
  return { ok: true, needsReview: true };
}

/**
 * Prepares an upload body: for readable text files, the text is
 * contact-redacted first (src/lib/redact.ts) and the REDACTED copy
 * is what gets stored; anything else uploads as-is. Returns the
 * body plus how many contact spans were removed, so the UI can
 * tell the uploader.
 */
export async function prepareUploadBody(
  file: File,
): Promise<{ body: Blob; redactions: number }> {
  if (!isReadableTextFile(file)) return { body: file, redactions: 0 };
  try {
    const { text, redactions } = redactContacts(await file.text());
    if (redactions === 0) return { body: file, redactions: 0 };
    return {
      body: new Blob([text], { type: file.type || "text/plain" }),
      redactions,
    };
  } catch {
    return { body: file, redactions: 0 };
  }
}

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
  opts?: { needsReview?: boolean },
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "File uploads need the backend to be connected." };
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || "file";
  const path = `${userId}/${requestId}/${Date.now()}-${safeName}`;
  const { body } = await prepareUploadBody(file);
  const { error: uploadError } = await supabase.storage
    .from(REQUEST_FILES_BUCKET)
    .upload(path, body, { contentType: file.type || undefined });
  if (uploadError) return { ok: false, error: uploadError.message };
  const { error: insertError } = await supabase.from("request_files").insert({
    request_id: requestId,
    user_id: userId,
    file_name: file.name,
    file_url: path,
    file_type: file.type || null,
    file_size: body.size,
    needs_review: opts?.needsReview ?? false,
  });
  if (insertError) {
    await supabase.storage.from(REQUEST_FILES_BUCKET).remove([path]).catch(() => undefined);
    return { ok: false, error: insertError.message };
  }
  return { ok: true };
}

/* ------------------------- order file exchange ------------------------ */

export interface OrderFileRecord {
  id: string;
  requestId: string;
  /** Auth user id of whoever uploaded the file — the labelling
   *  source ("From you" / "From your writer" / "From the client")
   *  is this id compared with the order owner's id. Never a name
   *  or an email. */
  uploaderId: string;
  fileName: string;
  /** Storage path inside the private bucket (not a URL). */
  path: string;
  fileType?: string;
  fileSize?: number;
  uploadedAt?: string;
  /** Image uploaded without an OCR pass — flagged for human
   *  review (migration 012). */
  needsReview?: boolean;
  /** Set when the file belongs to a change request; writers see
   *  such files only once that change is delivered (013). */
  changeRequestId?: string;
  /** Set when the file belongs to a revision request; the
   *  claiming writer sees such files immediately (014). */
  revisionRequestId?: string;
}

/**
 * The files on one order, oldest first. RLS (migrations 002/005)
 * returns rows only to the order's client, the writer who claimed
 * it, and admins — anyone else gets an empty list.
 */
export async function listOrderFiles(requestId: string): Promise<OrderFileRecord[]> {
  if (!isSupabaseConfigured || !supabase || !requestId) return [];
  const { data, error } = await supabase
    .from("request_files")
    .select("id, request_id, user_id, file_name, file_url, file_type, file_size, uploaded_at, needs_review, change_request_id, revision_request_id")
    .eq("request_id", requestId)
    .order("uploaded_at", { ascending: true });
  if (error || !data) return [];
  return data.map((r) => ({
    id: r.id,
    requestId: r.request_id,
    uploaderId: r.user_id,
    fileName: r.file_name,
    path: r.file_url,
    fileType: r.file_type ?? undefined,
    fileSize: r.file_size != null ? Number(r.file_size) : undefined,
    uploadedAt: r.uploaded_at ?? undefined,
    needsReview: r.needs_review ?? undefined,
    changeRequestId: r.change_request_id ?? undefined,
    revisionRequestId: r.revision_request_id ?? undefined,
  }));
}

/**
 * Uploads a file to an EXISTING order — the file exchange used by
 * the client on their order and by the claiming writer on their
 * job. The storage path keeps the migration-005 convention
 * ({owner id}/{request id}/{file name}): `ownerUserId` is the
 * ORDER OWNER's id, whoever is uploading; the request_files row
 * carries the actual uploader's id. Readable text is redacted
 * before upload (see prepareUploadBody).
 */
export async function uploadOrderFile(
  requestId: string,
  file: File,
  ownerUserId: string,
  opts?: { needsReview?: boolean; changeRequestId?: string; revisionRequestId?: string },
): Promise<{ ok: boolean; error?: string; redactions?: number; path?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "File uploads need the backend to be connected." };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const uploaderId = sessionData.session?.user?.id;
  if (!uploaderId) return { ok: false, error: "Please sign in to upload files." };
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || "file";
  const path = `${ownerUserId}/${requestId}/${Date.now()}-${safeName}`;
  const { body, redactions } = await prepareUploadBody(file);
  const { error: uploadError } = await supabase.storage
    .from(REQUEST_FILES_BUCKET)
    .upload(path, body, { contentType: file.type || undefined });
  if (uploadError) return { ok: false, error: uploadError.message };
  const { error: insertError } = await supabase.from("request_files").insert({
    request_id: requestId,
    user_id: uploaderId,
    file_name: file.name,
    file_url: path,
    file_type: file.type || null,
    file_size: body.size,
    needs_review: opts?.needsReview ?? false,
    change_request_id: opts?.changeRequestId ?? null,
    revision_request_id: opts?.revisionRequestId ?? null,
  });
  if (insertError) {
    await supabase.storage.from(REQUEST_FILES_BUCKET).remove([path]).catch(() => undefined);
    return { ok: false, error: insertError.message };
  }
  return { ok: true, redactions, path };
}

/** A short-lived signed URL for one stored file (the bucket is
 *  private — downloads and image previews go through these). */
export async function getOrderFileUrl(path: string): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase || !path) return null;
  const { data, error } = await supabase.storage
    .from(REQUEST_FILES_BUCKET)
    .createSignedUrl(path, 3600);
  if (error || !data) return null;
  return data.signedUrl;
}

/* ------------------------- change requests -------------------------
   Priced scope changes on locked orders (migration 013). An
   order locks when it is PAID and work has STARTED; from then on
   the client's instructions are read-only and the only way to
   change anything is this flow: client submits -> claiming
   writer quotes or declines -> admin may reduce the writer's pay
   and adds the platform fee -> final price -> client pays it as
   a normal verified payment on the same request -> delivered to
   the writer as a dated entry under the original instructions.
   Visibility: the writer reads ONLY change_requests_writer
   (no final_price column exists there); the client sees only
   final_price; the admin sees all three figures. Change payments
   are later than the order payment, so the earliest-verified
   "order" amount — and helper pay — never move. */

export type ChangeStatus =
  | "pending_quote"
  | "quoted"
  | "approved"
  | "paid_delivered"
  | "declined_by_writer"
  | "rejected_by_admin"
  | "cancelled";

/** An order's scope is frozen once it is paid AND work started. */
export function orderLocked(r: {
  status: string;
  claimed?: boolean;
  paidAmount?: number;
}): boolean {
  return (
    r.paidAmount != null &&
    (r.status === "in_progress" || r.status === "completed" || !!r.claimed)
  );
}

export interface ClientChangeRecord {
  id: string;
  requestId: string;
  note: string;
  status: ChangeStatus;
  /** The only figure the client ever sees. */
  finalPrice?: number;
  paymentId?: string;
  createdAt?: string;
  decidedAt?: string;
  deliveredAt?: string;
}

export interface WriterChangeRecord {
  id: string;
  requestId: string;
  note: string;
  status: ChangeStatus;
  writerQuote?: number;
  /** What the writer earns — the quote, unless the admin reduced
   *  it. final_price is deliberately absent: it is not a column
   *  of the writer view at all. */
  writerPay?: number;
  createdAt?: string;
  deliveredAt?: string;
}

export interface AdminChangeRecord {
  id: string;
  requestId: string;
  subject?: string;
  note: string;
  status: ChangeStatus;
  writerQuote?: number;
  writerPay?: number;
  finalPrice?: number;
  createdAt?: string;
}

export async function listMyChanges(requestId: string): Promise<ClientChangeRecord[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("change_requests")
    .select("id, request_id, note, status, final_price, payment_id, created_at, decided_at, delivered_at")
    .eq("request_id", requestId)
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return data.map((c) => ({
    id: c.id,
    requestId: c.request_id,
    note: c.note,
    status: c.status as ChangeStatus,
    finalPrice: c.final_price != null ? Number(c.final_price) : undefined,
    paymentId: c.payment_id ?? undefined,
    createdAt: c.created_at ?? undefined,
    decidedAt: c.decided_at ?? undefined,
    deliveredAt: c.delivered_at ?? undefined,
  }));
}

/** The note crosses to the writer, so it is contact-redacted
 *  before it is stored — same rule as chat. */
export async function createChangeRequest(
  requestId: string,
  note: string,
): Promise<{ ok: boolean; id?: string; redactions?: number; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "Change requests need the backend to be connected." };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { ok: false, error: "Please sign in first." };
  const red = redactContacts(note);
  const { data, error } = await supabase
    .from("change_requests")
    .insert({ request_id: requestId, user_id: user.id, note: red.text })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "That change request couldn't be sent." };
  notifyExpertEvent({ kind: "change_quote_needed", change_request_id: data.id });
  return { ok: true, id: data.id, redactions: red.redactions };
}

export async function listWriterChanges(requestId: string): Promise<WriterChangeRecord[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("change_requests_writer")
    .select("id, request_id, note, status, writer_quote, writer_pay, created_at, delivered_at")
    .eq("request_id", requestId)
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return data.map((c) => ({
    id: c.id,
    requestId: c.request_id,
    note: c.note,
    status: c.status as ChangeStatus,
    writerQuote: c.writer_quote != null ? Number(c.writer_quote) : undefined,
    writerPay: c.writer_pay != null ? Number(c.writer_pay) : undefined,
    createdAt: c.created_at ?? undefined,
    deliveredAt: c.delivered_at ?? undefined,
  }));
}

export async function quoteChange(
  changeId: string,
  amount: number,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  const { error } = await supabase
    .from("change_requests")
    .update({ status: "quoted", writer_quote: amount })
    .eq("id", changeId)
    .eq("status", "pending_quote");
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function declineChange(changeId: string): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  const { error } = await supabase
    .from("change_requests")
    .update({ status: "declined_by_writer" })
    .eq("id", changeId)
    .in("status", ["pending_quote", "quoted"]);
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function listAllChanges(): Promise<AdminChangeRecord[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("change_requests")
    .select("id, request_id, note, status, writer_quote, writer_pay, final_price, created_at, requests(subject)")
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return data.map((c) => {
    const req = (c as { requests?: { subject?: string } | null }).requests;
    return {
      id: c.id,
      requestId: c.request_id,
      subject: req?.subject ?? undefined,
      note: c.note,
      status: c.status as ChangeStatus,
      writerQuote: c.writer_quote != null ? Number(c.writer_quote) : undefined,
      writerPay: c.writer_pay != null ? Number(c.writer_pay) : undefined,
      finalPrice: c.final_price != null ? Number(c.final_price) : undefined,
      createdAt: c.created_at ?? undefined,
    };
  });
}

/** Admin decision: approve with an explicit writer pay (prefilled
 *  with the quote; may be reduced, never above it — the trigger
 *  clamps) and the final client price, or reject outright. */
export async function adminDecideChange(
  changeId: string,
  decision:
    | { approve: true; writerPay: number; finalPrice: number }
    | { approve: false },
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  const body = decision.approve
    ? { status: "approved", writer_pay: decision.writerPay, final_price: decision.finalPrice }
    : { status: "rejected_by_admin" };
  const { error } = await supabase
    .from("change_requests")
    .update(body)
    .eq("id", changeId)
    .eq("status", "quoted");
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Marks an approved change delivered once its payment is
 *  verified. The guard trigger re-checks the payment server-side:
 *  it must be a VERIFIED payment for the same request. */
export async function deliverChange(
  changeId: string,
  paymentId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  const { error } = await supabase
    .from("change_requests")
    .update({ status: "paid_delivered", payment_id: paymentId })
    .eq("id", changeId)
    .eq("status", "approved");
  if (error) return { ok: false, error: error.message };
  notifyExpertEvent({ kind: "change_ready", change_request_id: changeId });
  return { ok: true };
}

/** Reconciliation for an approved change whose payment verified
 *  after the fact: strictly the client's OWN verified payment on
 *  this request, for exactly the final price, created after the
 *  approval, not already used by another change. Returns the
 *  refreshed change list. */
export async function deliverChangeIfPaid(requestId: string): Promise<ClientChangeRecord[]> {
  const changes = await listMyChanges(requestId);
  if (!isSupabaseConfigured || !supabase) return changes;
  const approved = changes.filter((c) => c.status === "approved");
  if (!approved.length) return changes;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return changes;
  const { data: payRows } = await supabase
    .from("payments")
    .select("id, amount, status, created_at")
    .eq("user_id", user.id)
    .eq("request_id", requestId)
    .eq("status", "verified");
  const used = new Set(changes.map((c) => c.paymentId).filter(Boolean));
  for (const c of approved) {
    const pay = (payRows ?? []).find(
      (p) =>
        !used.has(p.id) &&
        Number(p.amount) === Number(c.finalPrice) &&
        (!c.decidedAt || !p.created_at || p.created_at >= c.decidedAt),
    );
    if (pay) {
      used.add(pay.id);
      await deliverChange(c.id, pay.id);
    }
  }
  return listMyChanges(requestId);
}

/* ------------------------- revision requests -------------------------
   Free revisions of delivered work (migration 014). A revision
   is NOT a change: it fixes the delivered work so it meets the
   client's ORIGINAL instructions, so revisions are free and
   uncapped. Changing the instructions themselves stays on the
   priced change-request path above. The client asks while the
   order sits DELIVERED awaiting their review (migration 018 —
   or on a legacy completed order); inserting the row reopens
   the order (delivered -> in_progress, done by the database
   trigger), the claiming expert uploads revised files through
   the job's normal file area and delivers the revision, and
   the job is delivered again for the client to review.
   Revision attachments ride the revision form (the exception
   to a delivered order's closed uploads) and the expert sees
   them immediately — they are the work. There are no figures
   to hide here, so both parties read the same rows (RLS: the
   order's client, its claiming expert, admins). */

/** The owner's free-vs-paid line, shown wherever a client
 *  chooses between a revision and a change request. */
export const REVISION_LINE =
  "Revisions fix work against your original instructions — free. Changing the instructions themselves is a change request.";

export type RevisionStatus = "open" | "delivered";

export interface RevisionRecord {
  id: string;
  requestId: string;
  note: string;
  status: RevisionStatus;
  createdAt?: string;
  deliveredAt?: string;
}

export async function listRevisions(requestId: string): Promise<RevisionRecord[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("revision_requests")
    .select("id, request_id, note, status, created_at, delivered_at")
    .eq("request_id", requestId)
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return data.map((r) => ({
    id: r.id,
    requestId: r.request_id,
    note: r.note,
    status: r.status as RevisionStatus,
    createdAt: r.created_at ?? undefined,
    deliveredAt: r.delivered_at ?? undefined,
  }));
}

/** The note crosses to the expert, so it is contact-redacted
 *  before it is stored — same rule as chat and change notes.
 *  The insert alone is the request: the database reopens the
 *  order (migration 014), and its insert policy refuses anyone
 *  but the order's owner, and any order that is not delivered
 *  (or a legacy completed one — migration 018). */
export async function createRevisionRequest(
  requestId: string,
  note: string,
): Promise<{ ok: boolean; id?: string; redactions?: number; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "Revision requests need the backend to be connected." };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { ok: false, error: "Please sign in first." };
  const red = redactContacts(note);
  const { data, error } = await supabase
    .from("revision_requests")
    .insert({ request_id: requestId, user_id: user.id, note: red.text })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "That revision couldn't be requested." };
  notifyExpertEvent({ kind: "revision_requested", revision_id: data.id });
  return { ok: true, id: data.id, redactions: red.redactions };
}

/** The claiming expert delivers a revision: the revision row
 *  moves open -> delivered (the guard trigger stamps
 *  delivered_at and freezes everything else), then the job is
 *  delivered again through deliverJob — migration 018's
 *  delivery path. The client reviews the revised work exactly
 *  like the first delivery. */
export async function deliverRevision(
  revisionId: string,
  requestId: string,
  helperId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  const { data, error } = await supabase
    .from("revision_requests")
    .update({ status: "delivered" })
    .eq("id", revisionId)
    .eq("status", "open")
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "That revision has already been delivered." };
  }
  return deliverJob(requestId, helperId);
}

/* ------------------------- cancellations -------------------------
   Order cancellation (migration 015), the owner's rule: a
   client cancels FREELY until work starts — work starts when a
   writer claims the order. After that, cancellation is a
   REQUEST the admin decides: the client files a
   cancellation_requests row, an admin approves (the database
   cancels the order) or rejects (the order continues). Paid
   cancellations are refunded MANUALLY by the owner from
   PayPal — there are no automated refunds, and nothing here
   or in the UI promises a refund amount or timing. */

export type CancellationStatus = "pending" | "approved" | "rejected";

export interface CancellationRecord {
  id: string;
  requestId: string;
  note?: string;
  status: CancellationStatus;
  createdAt?: string;
  decidedAt?: string;
}

function mapCancellation(c: {
  id: string;
  request_id: string;
  note?: string | null;
  status: string;
  created_at?: string | null;
  decided_at?: string | null;
}): CancellationRecord {
  return {
    id: c.id,
    requestId: c.request_id,
    note: c.note ?? undefined,
    status: c.status as CancellationStatus,
    createdAt: c.created_at ?? undefined,
    decidedAt: c.decided_at ?? undefined,
  };
}

/** Cancellation requests on one order. RLS returns the client's
 *  own rows, the claiming writer's rows on their jobs, and all
 *  rows to admins — one read serves every side. */
export async function listCancellations(requestId: string): Promise<CancellationRecord[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("cancellation_requests")
    .select("id, request_id, note, status, created_at, decided_at")
    .eq("request_id", requestId)
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return data.map(mapCancellation);
}

/** The free, pre-claim cancel: one filtered update — the order's
 *  own row, still unclaimed, not completed or already cancelled.
 *  The database guard (migration 015) permits exactly this
 *  transition and freezes every other field; if a writer claims
 *  the order in the same moment, the update matches nothing. */
export async function cancelOrder(
  requestId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "Cancellation needs the backend to be connected." };
  }
  const { data, error } = await supabase
    .from("requests")
    .update({ status: "cancelled" })
    .eq("id", requestId)
    .is("claimed_by", null)
    .neq("status", "completed")
    .neq("status", "cancelled")
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return {
      ok: false,
      error: "That order couldn't be cancelled — an expert may have just started on it. Use “Request cancellation” instead.",
    };
  }
  return { ok: true };
}

/** The post-claim path: the client asks, the team decides. The
 *  note is optional; it crosses to the team, so it is
 *  contact-redacted before it is stored. The insert policy is
 *  the gate: own order, work started (in progress, or
 *  delivered awaiting review — migration 018), a fresh pending
 *  row. */
export async function createCancellationRequest(
  requestId: string,
  note: string,
): Promise<{ ok: boolean; id?: string; redactions?: number; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "Cancellation requests need the backend to be connected." };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { ok: false, error: "Please sign in first." };
  const red = redactContacts(note);
  const { data, error } = await supabase
    .from("cancellation_requests")
    .insert({ request_id: requestId, user_id: user.id, note: red.text || null })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "That cancellation couldn't be requested." };
  notifyExpertEvent({ kind: "cancellation_requested", cancellation_id: data.id });
  return { ok: true, id: data.id, redactions: red.redactions };
}

export interface AdminCancellationRecord extends CancellationRecord {
  subject?: string;
}

/** Admin: the pending cancellation requests, oldest first, with
 *  the order's subject. RLS restricts this to admins; anyone
 *  else simply gets an empty list. */
export async function listPendingCancellations(): Promise<AdminCancellationRecord[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("cancellation_requests")
    .select("id, request_id, note, status, created_at, decided_at, requests(subject)")
    .eq("status", "pending")
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return data.map((c) => {
    const req = (c as { requests?: { subject?: string } | null }).requests;
    return { ...mapCancellation(c), subject: req?.subject ?? undefined };
  });
}

/** Admin decision on a cancellation request. Approving is this
 *  one update only — the database cancels the order itself
 *  (migration 015's AFTER UPDATE trigger). The guard trigger
 *  stamps decided_at and refuses everyone but admins. */
export async function adminDecideCancellation(
  cancellationId: string,
  approve: boolean,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  const { error } = await supabase
    .from("cancellation_requests")
    .update({ status: approve ? "approved" : "rejected" })
    .eq("id", cancellationId)
    .eq("status", "pending");
  if (error) return { ok: false, error: error.message };
  notifyExpertEvent({ kind: "cancellation_decided", cancellation_id: cancellationId });
  return { ok: true };
}

export interface CancelledPaidOrder {
  id: string;
  subject?: string;
  service?: string;
  clientName?: string;
  /** The order's earliest verified payment — "the order" amount. */
  paidAmount: number;
  currency?: string;
  paidAt?: string;
  verifiedAt?: string;
}

/** Team refund checklist (read-only): orders that were cancelled
 *  after a verified payment, with the amount and date paid — for
 *  the team to check against PayPal and refund manually where
 *  due. Nothing here moves money. Reads the cancelled_paid_orders
 *  view (migration 017): the payments table stays owner-only, and
 *  the view — gated by is_staff() inside it — is the team's one
 *  window onto exactly this list, for owner and staff alike. */
export async function listCancelledPaidOrders(): Promise<CancelledPaidOrder[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("cancelled_paid_orders")
    .select("request_id, subject, service, client_name, amount, currency, payment_created_at, payment_verified_at")
    .order("payment_created_at", { ascending: false });
  if (error || !data) return [];
  return data.map((r) => ({
    id: r.request_id,
    subject: r.subject ?? undefined,
    service: r.service ?? undefined,
    clientName: r.client_name ?? undefined,
    paidAmount: Number(r.amount),
    currency: r.currency ?? undefined,
    paidAt: r.payment_created_at ?? undefined,
    verifiedAt: r.payment_verified_at ?? undefined,
  }));
}

/* ------------------------------ team roles ------------------------------ */

/** Profile roles (migration 017). 'admin' is the owner; 'staff'
 *  is a team member the owner added. Operations access in the
 *  database keys on is_staff() (admin or staff); team
 *  management, site prices and payment settings stay admin-only. */
export type ProfileRole = "admin" | "staff" | "student" | "helper";

/** The signed-in user's own profile role, or null when signed
 *  out / not connected. The admin page gates on this. */
export async function getMyProfileRole(): Promise<ProfileRole | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  const role = (profile as { role?: string } | null)?.role;
  return role === "admin" || role === "staff" || role === "student" || role === "helper"
    ? role
    : null;
}

export interface TeamMember {
  id: string;
  email?: string;
  fullName?: string;
  role: "admin" | "staff";
}

/** Owner-only (the Team section): current admins + staff. RLS
 *  lets any team member READ profiles, but only the admin page
 *  for the owner calls this; role WRITES are what the database
 *  restricts to admins. */
export async function listTeamMembers(): Promise<TeamMember[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, full_name, role")
    .in("role", ["admin", "staff"])
    .order("role", { ascending: true });
  if (error || !data) return [];
  return data.map((p) => ({
    id: p.id,
    email: p.email ?? undefined,
    fullName: p.full_name ?? undefined,
    role: p.role as "admin" | "staff",
  }));
}

/** Owner-only: promote an existing account to staff by email.
 *  The person must already have a StudyHuman account (profiles
 *  are created at sign-up) — a miss is reported, never created. */
export async function addStaffByEmail(
  email: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  const clean = email.trim().toLowerCase();
  if (!clean) return { ok: false, error: "Enter the person's email address." };
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, email, role")
    .eq("email", clean)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!profile) {
    return {
      ok: false,
      error: "No account with that email — ask them to sign up first on the StudyHuman website, then add them here.",
    };
  }
  if (profile.role === "admin" || profile.role === "staff") {
    return { ok: false, error: `${profile.email ?? clean} is already on the team (${profile.role}).` };
  }
  const { error: upd } = await supabase
    .from("profiles")
    .update({ role: "staff" })
    .eq("id", profile.id);
  return upd ? { ok: false, error: upd.message } : { ok: true };
}

/** Owner-only: remove a staff member (their role returns to
 *  'student'). Admins are never demoted through here, and the
 *  caller cannot remove themselves — the admin page enforces
 *  the same guardrails before calling. */
export async function removeStaffMember(
  member: TeamMember,
  callerId: string | null,
  adminCount: number,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  if (callerId && member.id === callerId) {
    return { ok: false, error: "You can't remove yourself." };
  }
  if (member.role === "admin") {
    return adminCount <= 1
      ? { ok: false, error: "That's the last admin — the last admin can't be removed." }
      : { ok: false, error: "Admins aren't removed from this list — only staff are." };
  }
  const { error } = await supabase
    .from("profiles")
    .update({ role: "student" })
    .eq("id", member.id);
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** The signed-in user's auth id (for the Team guardrails). */
export async function getMyUserId(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id ?? null;
}

/** One writer application for the admin panel's Writers card: a
 *  helpers row joined with its account profile. */
export interface WriterApplication {
  helperId: string;
  profileId?: string;
  displayName?: string;
  title?: string;
  bio?: string;
  specialties: string[];
  expertiseTags: string[];
  hourlyRate?: number;
  responseTime?: string;
  createdAt?: string;
  /** The applicant's account (profiles row), when it exists. */
  profileName?: string;
  profileEmail?: string;
  profileRole?: string;
  /** True when the helpers row has no profile behind it
   *  (profile_id null, or the account is gone) — such an
   *  application can't be approved from the panel. */
  profileMissing: boolean;
}

/** Writer applications for the Writers card: pending (helpers
 *  rows with is_verified = false) and approved, oldest first,
 *  each joined with its profile. A writer only counts as
 *  approved when BOTH halves are set — the helpers row verified
 *  AND the profile role 'helper' — exactly what is_helper() /
 *  current_helper_id() require (migration 008). Reads are
 *  team-only in the database (helpers reads widened to
 *  is_staff() in migration 017). */
export async function listWriterApplications(): Promise<{
  pending: WriterApplication[];
  approved: WriterApplication[];
}> {
  if (!isSupabaseConfigured || !supabase) return { pending: [], approved: [] };
  const { data: helpers, error } = await supabase
    .from("helpers")
    .select(
      "id, profile_id, display_name, title, bio, specialties, expertise_tags, hourly_rate, response_time, is_verified, created_at",
    )
    .order("created_at", { ascending: true });
  if (error || !helpers) return { pending: [], approved: [] };
  const ids = [
    ...new Set(
      helpers
        .map((h) => h.profile_id)
        .filter((x): x is string => !!x),
    ),
  ];
  const byId = new Map<
    string,
    { full_name?: string | null; email?: string | null; role?: string | null }
  >();
  if (ids.length) {
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, full_name, email, role")
      .in("id", ids);
    for (const p of profs ?? []) byId.set(p.id, p);
  }
  const mapRow = (h: (typeof helpers)[number]): WriterApplication => {
    const p = h.profile_id ? byId.get(h.profile_id) : undefined;
    return {
      helperId: h.id,
      profileId: h.profile_id ?? undefined,
      displayName: h.display_name ?? undefined,
      title: h.title ?? undefined,
      bio: h.bio ?? undefined,
      specialties: h.specialties ?? [],
      expertiseTags: h.expertise_tags ?? [],
      hourlyRate: h.hourly_rate != null ? Number(h.hourly_rate) : undefined,
      responseTime: h.response_time ?? undefined,
      createdAt: h.created_at ?? undefined,
      profileName: p?.full_name ?? undefined,
      profileEmail: p?.email ?? undefined,
      profileRole: p?.role ?? undefined,
      profileMissing: !p,
    };
  };
  return {
    pending: helpers.filter((h) => !h.is_verified).map(mapRow),
    approved: helpers.filter((h) => h.is_verified).map(mapRow),
  };
}

/** Approve a writer — a team job (admin or staff, migration
 *  017). Performs BOTH writes approval consists of: verify the
 *  helpers row, then set the profile role to 'helper' (skipped
 *  when it already is — only the verification was outstanding).
 *  The profile write rides the "Staff can approve writers"
 *  policy and the profile guard's writer-approval exception. */
export async function approveWriter(
  app: WriterApplication,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  if (app.profileMissing || !app.profileId) {
    return {
      ok: false,
      error: "This application has no StudyHuman account attached, so it can't be approved here.",
    };
  }
  const { error: hErr } = await supabase
    .from("helpers")
    .update({ is_verified: true })
    .eq("id", app.helperId);
  if (hErr) return { ok: false, error: hErr.message };
  if (app.profileRole !== "helper") {
    const { error: pErr } = await supabase
      .from("profiles")
      .update({ role: "helper" })
      .eq("id", app.profileId);
    if (pErr) return { ok: false, error: pErr.message };
  }
  return { ok: true };
}

/* ------------------------- team ↔ writer chat ------------------------- */

/** One team ↔ writer thread: a conversations row with
 *  helper_id = the writer's helpers id and request_id NULL.
 *  student_id holds the writer's own profile id (the column is
 *  NOT NULL and the writer is the participant on their side);
 *  support_admin_id records the team member who first opened
 *  the thread — the whole team shares the one thread. No
 *  migration was needed: migration 017's "Admins can manage
 *  conversations" (FOR ALL, is_staff) is the team's create/read
 *  path, the participant SELECT policy (016, widened in 017)
 *  is the writer's read path, and the 017 messages policies
 *  carry both sides' sends. The client support find requires
 *  helper_id IS NULL, so these rows can never be picked up as
 *  a client's support chat. Messages reuse listSupportMessages
 *  / sendSupportChatMessage (sender ids + redacted sends). */
export interface WriterThread {
  conversationId: string;
  helperId: string;
  writerProfileId: string;
  writerLabel: string;
  status: string;
  updatedAt?: string;
  lastMessage?: string;
}

/** Team side: find the writer's team thread, creating it if
 *  none exists yet. One thread per writer — reopening resumes
 *  it. Only callable for an approved writer with an account. */
export async function findOrCreateWriterThread(
  app: WriterApplication,
): Promise<{ ok: boolean; conversationId?: string; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  if (app.profileMissing || !app.profileId) {
    return {
      ok: false,
      error: "This expert has no StudyHuman account attached, so they can't be messaged here.",
    };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { ok: false, error: "Sign-in required." };
  const { data: existing, error: findErr } = await supabase
    .from("conversations")
    .select("id")
    .eq("helper_id", app.helperId)
    .is("request_id", null)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (findErr) return { ok: false, error: findErr.message };
  if (existing) return { ok: true, conversationId: existing.id };
  const { data: created, error } = await supabase
    .from("conversations")
    .insert({
      student_id: app.profileId,
      helper_id: app.helperId,
      request_id: null,
      support_admin_id: user.id,
      status: "open",
    })
    .select("id")
    .single();
  if (error || !created) {
    return { ok: false, error: error?.message ?? "That chat couldn't be opened." };
  }
  return { ok: true, conversationId: created.id };
}

/** Shared thread-list loader: conversations matching the given
 *  helper filter, labelled with the writer's name and carrying
 *  the latest message (redacted at read) as a preview. */
async function loadWriterThreads(
  helperIds: string[] | null,
): Promise<WriterThread[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  let query = supabase
    .from("conversations")
    .select("id, student_id, helper_id, status, updated_at")
    .is("request_id", null)
    .not("helper_id", "is", null)
    .order("updated_at", { ascending: false });
  if (helperIds) {
    if (!helperIds.length) return [];
    query = query.in("helper_id", helperIds);
  }
  const { data, error } = await query;
  if (error || !data) return [];
  const hIds = [...new Set(data.map((c) => c.helper_id).filter((x): x is string => !!x))];
  const labels = new Map<string, string>();
  if (hIds.length) {
    const { data: helpers } = await supabase
      .from("helpers")
      .select("id, profile_id, display_name")
      .in("id", hIds);
    const pIds = [
      ...new Set((helpers ?? []).map((h) => h.profile_id).filter((x): x is string => !!x)),
    ];
    const names = new Map<string, string>();
    if (pIds.length) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id, full_name, email")
        .in("id", pIds);
      for (const p of profs ?? []) names.set(p.id, p.full_name || p.email || "Expert");
    }
    for (const h of helpers ?? []) {
      labels.set(
        h.id,
        (h.profile_id ? names.get(h.profile_id) : undefined) || h.display_name || "Expert",
      );
    }
  }
  const out: WriterThread[] = [];
  for (const c of data) {
    const { data: last } = await supabase
      .from("messages")
      .select("message_body")
      .eq("conversation_id", c.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    out.push({
      conversationId: c.id,
      helperId: c.helper_id ?? "",
      writerProfileId: c.student_id,
      writerLabel: (c.helper_id ? labels.get(c.helper_id) : undefined) ?? "Expert",
      status: c.status ?? "open",
      updatedAt: c.updated_at ?? undefined,
      lastMessage: last?.message_body
        ? redactContacts(String(last.message_body)).text
        : undefined,
    });
  }
  return out;
}

/** Team side: every existing team ↔ writer thread (RLS lets
 *  the team read them all; clients and other writers see none
 *  of anyone else's). */
export async function listWriterThreads(): Promise<WriterThread[]> {
  return loadWriterThreads(null);
}

/** Writer side: the signed-in writer's own team threads —
 *  empty until the team starts one (writers don't initiate).
 *  Keyed on the caller's verified helpers row, the same
 *  identity current_helper_id() uses in the database. */
export async function listMyTeamThreads(): Promise<WriterThread[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const helper = await getApprovedHelper();
  if (!helper) return [];
  return loadWriterThreads([helper.helperId]);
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

/**
 * Asks notify-client to email the StudyHuman team ONE alert that
 * a homepage support chat has started (sent from
 * hello@getstudyhuman.com to support@getstudyhuman.com), so a new
 * chat doesn't sit unseen until someone opens the admin panel.
 * Fire-and-forget, exactly like notifyRequestReceived: callers
 * invoke it only for the first message of a support conversation,
 * and the function de-duplicates server-side regardless — it
 * sends only when the conversation holds exactly one message and
 * the caller is that conversation's client. Never called for
 * per-order chats or for team replies.
 */
export function notifySupportChatStarted(conversationId: string): void {
  if (!isSupabaseConfigured || !supabase || !conversationId) return;
  try {
    void supabase.functions
      .invoke("notify-client", {
        body: { type: "support_first_message", conversation_id: conversationId },
      })
      .catch(() => undefined);
  } catch {
    // Fire-and-forget: even a synchronous failure is swallowed.
  }
}

/**
 * Asks notify-client to email the EXPERT on a job about an event
 * the caller just caused (a revision or change request, a change
 * payment, a cancellation request or decision, a payout release,
 * a team thread's first message). Fire-and-forget, exactly like
 * the other notify helpers: only a reference crosses the wire,
 * the function validates the caller and the record's state
 * server-side and loads the expert's address itself. The in-app
 * copy of the same event is written by the database itself
 * (migration 019's triggers; release_payout for payouts), so
 * the expert's Updates feed is complete even when email is off.
 */
export function notifyExpertEvent(payload: Record<string, string>): void {
  if (!isSupabaseConfigured || !supabase || !payload?.kind) return;
  try {
    void supabase.functions
      .invoke("notify-client", { body: payload })
      .catch(() => undefined);
  } catch {
    // Fire-and-forget: even a synchronous failure is swallowed.
  }
}

/* --------------------- acceptance (migration 018) ---------------------
   Delivery and acceptance are different moments: the expert
   delivers (status 'delivered'), the client reviews and either
   accepts (status 'completed' — final, and the work becomes
   payable) or asks for a free revision (the order reopens).
   Silence for 7 days after delivery counts as acceptance:
   AUTO_ACCEPT_DAYS mirrors the database's is_request_accepted,
   and effectiveRequestStatus is the one place the app computes
   it — every label and gate follows the effective status. */

export const AUTO_ACCEPT_DAYS = 7;

/** When a delivered order auto-accepts, or null when it isn't
 *  sitting delivered with a known delivery time. */
export function autoAcceptAt(deliveredAt?: string): Date | null {
  if (!deliveredAt) return null;
  const d = new Date(deliveredAt);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + AUTO_ACCEPT_DAYS * 86400000);
}

/** The status every reader should act on: a delivered order
 *  past its auto-accept deadline reads 'completed'. */
export function effectiveRequestStatus(r: {
  status: string;
  deliveredAt?: string;
}): string {
  if (r.status === "delivered") {
    const at = autoAcceptAt(r.deliveredAt);
    if (at && at <= new Date()) return "completed";
  }
  return r.status;
}

/** True when the order may still be given a free revision:
 *  delivered and awaiting review, or a legacy completed order
 *  (finished under the pre-018 flow — no delivery/acceptance
 *  stamps). Accepted orders are final. */
export function canRequestRevision(r: {
  status: string;
  deliveredAt?: string;
  acceptedAt?: string;
}): boolean {
  if (effectiveRequestStatus(r) === "delivered") return true;
  return r.status === "completed" && !r.deliveredAt && !r.acceptedAt;
}

/**
 * The client accepts delivered work: one filtered update — the
 * owner's own row, only from 'delivered'. The database's accept
 * policy + guard branch enforce the same transition and the
 * stamp trigger records accepted_at/accepted_by. Accepting
 * makes the order final and the job payable (migration 020).
 */
export async function acceptWork(
  requestId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "Accepting work needs the backend to be connected." };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { ok: false, error: "Please sign in first." };
  const { data, error } = await supabase
    .from("requests")
    .update({ status: "completed" })
    .eq("id", requestId)
    .eq("user_id", user.id)
    .eq("status", "delivered")
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "That order couldn't be accepted — it may have just moved on." };
  }
  return { ok: true };
}

/* ----------------- expert notifications (migration 019) -----------------
   The Updates feed: rows the database writes when things
   happen on the expert's jobs (revisions, changes,
   cancellations, team messages, payout releases). Experts
   read and mark-read only their own (RLS); there is no client
   insert path at all — the triggers are the only writers. */

export interface ExpertNotification {
  id: string;
  kind: string;
  requestId?: string;
  body: string;
  createdAt?: string;
  readAt?: string;
}

export async function listMyNotifications(): Promise<ExpertNotification[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return [];
  const { data, error } = await supabase
    .from("expert_notifications")
    .select("id, kind, request_id, body, created_at, read_at")
    .eq("recipient_id", user.id)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error || !data) return [];
  return data.map((n) => ({
    id: n.id,
    kind: n.kind,
    requestId: n.request_id ?? undefined,
    body: n.body,
    createdAt: n.created_at ?? undefined,
    readAt: n.read_at ?? undefined,
  }));
}

/** Marks everything currently unread as read (the feed marks
 *  read on open). Only read_at may move — the database guard
 *  freezes every other field for the recipient. */
export async function markMyNotificationsRead(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return;
  await supabase
    .from("expert_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", user.id)
    .is("read_at", null);
}

/* ---------------------- payouts (migration 020) ----------------------
   Experts are paid every two weeks, for accepted work only.
   The cycle is anchored at 18 Dec 2026 and runs every 14 days;
   the release itself is manual — the owner releases from the
   admin panel (release_payout refuses everyone else) — so the
   anchor here only drives the DISPLAYED next payout date. It
   is the single place the cadence lives in this edition
   (mirrored as PAYOUT_ANCHOR_ISO in docs/index.html). */

export const PAYOUT_ANCHOR_ISO = "2026-12-18";
export const PAYOUT_CYCLE_DAYS = 14;

export function nextPayoutDate(): Date {
  const anchor = new Date(`${PAYOUT_ANCHOR_ISO}T00:00:00`);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (today <= anchor) return anchor;
  const days = Math.floor((today.getTime() - anchor.getTime()) / 86400000);
  const cycles = Math.ceil(days / PAYOUT_CYCLE_DAYS);
  return new Date(anchor.getTime() + cycles * PAYOUT_CYCLE_DAYS * 86400000);
}

export interface PayableJob {
  helperId: string;
  requestId: string;
  changeRequestId?: string;
  kind: "job" | "change";
  subject?: string;
  service?: string;
  amount: number;
}

function mapPayable(r: {
  helper_id: string;
  request_id: string;
  change_request_id?: string | null;
  kind: string;
  subject?: string | null;
  service?: string | null;
  amount: unknown;
}): PayableJob {
  return {
    helperId: r.helper_id,
    requestId: r.request_id,
    changeRequestId: r.change_request_id ?? undefined,
    kind: r.kind === "change" ? "change" : "job",
    subject: r.subject ?? undefined,
    service: r.service ?? undefined,
    amount: Number(r.amount) || 0,
  };
}

/** The signed-in expert's own accepted, unpaid work (the view
 *  gates itself to their rows). */
export async function listMyPayableJobs(): Promise<PayableJob[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const helper = await getApprovedHelper();
  if (!helper) return [];
  const { data, error } = await supabase
    .from("expert_payable_jobs")
    .select("helper_id, request_id, change_request_id, kind, subject, service, amount")
    .eq("helper_id", helper.helperId);
  if (error || !data) return [];
  return data.map(mapPayable);
}

/** Team view of the run sheet: every expert's payable rows
 *  (the view returns all rows to staff/admins, nothing to
 *  anyone else). */
export async function listAllPayableJobs(): Promise<PayableJob[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("expert_payable_jobs")
    .select("helper_id, request_id, change_request_id, kind, subject, service, amount")
    .order("amount", { ascending: false });
  if (error || !data) return [];
  return data.map(mapPayable);
}

export interface PayoutRecord {
  id: string;
  helperId: string;
  totalAmount: number;
  currency: string;
  releasedAt?: string;
}

function mapPayout(p: {
  id: string;
  helper_id: string;
  total_amount: unknown;
  currency?: string | null;
  released_at?: string | null;
}): PayoutRecord {
  return {
    id: p.id,
    helperId: p.helper_id,
    totalAmount: Number(p.total_amount) || 0,
    currency: p.currency ?? "USD",
    releasedAt: p.released_at ?? undefined,
  };
}

/** The signed-in expert's own payout history. */
export async function listMyPayouts(): Promise<PayoutRecord[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const helper = await getApprovedHelper();
  if (!helper) return [];
  const { data, error } = await supabase
    .from("payouts")
    .select("id, helper_id, total_amount, currency, released_at")
    .eq("helper_id", helper.helperId)
    .order("released_at", { ascending: false });
  if (error || !data) return [];
  return data.map(mapPayout);
}

/** Team view: every payout ever released, newest first. */
export async function listAllPayouts(): Promise<PayoutRecord[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("payouts")
    .select("id, helper_id, total_amount, currency, released_at")
    .order("released_at", { ascending: false });
  if (error || !data) return [];
  return data.map(mapPayout);
}

/**
 * Releases everything currently payable for one expert, via
 * the database's release_payout (migration 020): owner-only,
 * atomic, exactly-once. On success the expert is emailed
 * (their Updates-feed row is written inside release_payout
 * itself).
 */
export async function releasePayout(
  helperId: string,
): Promise<{ ok: boolean; payoutId?: string; totalAmount?: number; itemsCount?: number; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, error: "Not connected." };
  const { data, error } = await supabase.rpc("release_payout", { p_helper_id: helperId });
  if (error) return { ok: false, error: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.payout_id) return { ok: false, error: "Nothing payable for this expert right now." };
  notifyExpertEvent({ kind: "payout_released", payout_id: String(row.payout_id) });
  return {
    ok: true,
    payoutId: String(row.payout_id),
    totalAmount: Number(row.total_amount) || 0,
    itemsCount: Number(row.items_count) || 0,
  };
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
  /** The request this payment belongs to, when it was recorded
   *  against one — the link the order progress tracker uses. */
  requestId?: string | null;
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
            requestId: (r.request_id as string | null) ?? null,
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
    .select("id, amount, currency, status, created_at, provider_order_id, provider_capture_id, request_id")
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
      requestId: r.request_id ?? null,
      createdAt: r.created_at ?? undefined,
      providerOrderId: r.provider_order_id,
      providerCaptureId: r.provider_capture_id,
    })),
  };
}

/* ---------------------------- my requests ---------------------------- */

export interface MyRequestRecord {
  id?: string;
  /** The human order number (migration 021) — SH-1001, ... */
  orderNo?: number;
  title: string;
  /** Service category name (also the fallback title). */
  service?: string;
  academicLevel?: string;
  status: string;
  deadline?: string;
  createdAt?: string;
  /** The signed-in client's own user id (Supabase mode) — the
   *  storage path prefix for this order's files. */
  userId?: string;
  /** A writer has claimed this order (claimed_by is set). The
   *  writer is never identified to the client. */
  claimed?: boolean;
  /** The claiming writer's helpers-row id (claimed_by) — used to
   *  address the order conversation, never displayed. */
  claimedBy?: string;
  finalPrice?: number;
  estimatedMin?: number;
  /** Amount of the client's earliest VERIFIED payment for this
   *  request — "the order" — when one exists. */
  paidAmount?: number;
  /** The client's instructions of record (the request brief). */
  description?: string;
  /** When the claiming expert most recently delivered the work
   *  (migration 018); the order then awaits the client's review. */
  deliveredAt?: string;
  /** When the client accepted the delivered work (migration
   *  018). Absent on auto-accepted orders until the stored row
   *  converges — effectiveRequestStatus is the source of truth. */
  acceptedAt?: string;
}

/**
 * Where an order stands, derived ONLY from real data:
 *   stage 1 "Request received" — the request exists;
 *   stage 2 "Payment confirmed" — a verified payment exists for it
 *     (until then the stage reads "Awaiting payment");
 *   stage 3 "In progress" — an expert claimed it / status is
 *     'in_progress';
 *   stage 4 "Completed" — the client has ACCEPTED the delivered
 *     work (effective status 'completed', migration 018).
 *   While the order sits delivered awaiting review, the tracker
 *   reports stage 3 with `delivered` set, so stage 4's pill can
 *   read "Delivered — waiting for your review" — delivery and
 *   acceptance are different moments.
 */
export function orderProgress(r: {
  status: string;
  claimed?: boolean;
  paidAmount?: number;
  deliveredAt?: string;
}): { stage: 1 | 2 | 3 | 4; paid: boolean; delivered: boolean } {
  const paid = r.paidAmount != null;
  const eff = effectiveRequestStatus(r);
  if (eff === "completed") return { stage: 4, paid, delivered: false };
  if (eff === "delivered") return { stage: 3, paid, delivered: true };
  if (r.status === "in_progress" || r.claimed) return { stage: 3, paid, delivered: false };
  if (paid) return { stage: 2, paid, delivered: false };
  return { stage: 1, paid, delivered: false };
}

/** The four tracker labels; stage 2's label depends on payment,
 *  stage 4's on whether the order is merely delivered. */
export function orderStageLabels(paid: boolean, delivered = false): string[] {
  return [
    "Request received",
    paid ? "Payment confirmed" : "Awaiting payment",
    "In progress",
    delivered ? "Delivered — waiting for your review" : "Completed",
  ];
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
    .select("id, order_no, subject, academic_level, deadline, status, created_at, claimed_by, final_price, estimated_min_price, description, delivered_at, accepted_at, service_categories(name)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });
  if (error || !data) return { mode: "supabase", requests: [] };
  /* The client's own payments, oldest first, so the earliest
     VERIFIED payment per request is the amount that order stands
     at (the same "earliest verified is the order" rule as the
     job_board view, migration 009). RLS restricts this read to
     the client's own rows, exactly like the requests read. */
  const paidByRequest = new Map<string, number>();
  const { data: payRows } = await supabase
    .from("payments")
    .select("amount, status, request_id, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true });
  for (const p of payRows ?? []) {
    if (p.request_id && p.status === "verified" && !paidByRequest.has(p.request_id)) {
      paidByRequest.set(p.request_id, Number(p.amount) || 0);
    }
  }
  const requests: MyRequestRecord[] = data.map((r) => {
    const category = (r as { service_categories?: { name?: string } | null }).service_categories;
    return {
      id: r.id,
      orderNo: r.order_no != null ? Number(r.order_no) : undefined,
      title: r.subject || category?.name || "Request",
      service: category?.name ?? undefined,
      academicLevel: r.academic_level ?? undefined,
      status: r.status ?? "submitted",
      deadline: r.deadline ?? undefined,
      createdAt: r.created_at ?? undefined,
      userId: user.id,
      claimed: r.claimed_by != null,
      claimedBy: r.claimed_by ?? undefined,
      finalPrice: r.final_price != null ? Number(r.final_price) : undefined,
      estimatedMin: r.estimated_min_price != null ? Number(r.estimated_min_price) : undefined,
      paidAmount: r.id ? paidByRequest.get(r.id) : undefined,
      description: r.description ?? undefined,
      deliveredAt: r.delivered_at ?? undefined,
      acceptedAt: r.accepted_at ?? undefined,
    };
  });
  /* Lazy auto-accept flip (migration 018): a delivered order
     past its 7-day deadline already COUNTS as accepted
     everywhere it is shown (effectiveRequestStatus); when its
     owner loads their orders, store that fact too — the same
     accept transition acceptWork performs, fired best-effort
     in the background. */
  for (const r of requests) {
    if (
      r.id &&
      r.status === "delivered" &&
      effectiveRequestStatus(r) === "completed"
    ) {
      void supabase
        .from("requests")
        .update({ status: "completed" })
        .eq("id", r.id)
        .eq("user_id", user.id)
        .eq("status", "delivered")
        .then(() => undefined, () => undefined);
    }
  }
  return { mode: "supabase", requests };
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
    .select("id, status, updated_at, request_id, helper_id, helpers(display_name, title)")
    .order("updated_at", { ascending: false });
  if (error || !data) return { mode: "supabase", threads: [] };
  return {
    mode: "supabase",
    threads: data.map((c) => {
      const helper = (c as { helpers?: { display_name?: string; title?: string } | null }).helpers;
      const isSupport = !c.helper_id && !c.request_id;
      return {
        id: c.id,
        title: helper?.display_name || "StudyHuman Support",
        subtitle: helper?.title || (isSupport ? "Homepage support chat" : "Support conversation"),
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

/** Sends a message into an existing conversation (configured mode).
 *  The body passes through the contact redactor first — the rule
 *  applies to every message this layer sends. */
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
    message_body: redactContacts(body).text,
  });
  return !error;
}

/* --------------------------- per-order chat --------------------------- */

export interface OrderMessage {
  id?: string;
  fromMe: boolean;
  text: string;
  /** Storage path of an attached picture (request-files bucket). */
  attachmentPath?: string;
  createdAt?: string;
}

/**
 * The one conversation for an order, if it exists and the caller
 * participates in it. RLS (migration 002) restricts conversation
 * reads to participants — the order's client, the helper named on
 * the conversation (the writer who claimed the order), and
 * support admins — so a non-participant simply finds nothing.
 */
export async function findOrderConversation(requestId: string): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase || !requestId) return null;
  const { data, error } = await supabase
    .from("conversations")
    .select("id")
    .eq("request_id", requestId)
    .order("created_at", { ascending: true })
    .limit(1);
  if (error || !data || data.length === 0) return null;
  return data[0].id;
}

/**
 * Creates the order's conversation. Only the client can (the
 * insert policy requires student_id = the caller and ownership of
 * the request); the writer joins the conversation the client
 * started, as its helper participant.
 */
export async function createOrderConversation(
  requestId: string,
  helperId: string,
): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase || !requestId || !helperId) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return null;
  const { data, error } = await supabase
    .from("conversations")
    .insert({ request_id: requestId, student_id: user.id, helper_id: helperId })
    .select("id")
    .single();
  if (error || !data) return null;
  return data.id;
}

/** Messages of an order conversation, oldest first. Bodies are
 *  redacted again at read time (they are stored redacted too —
 *  belt and braces for rows written before the filter existed). */
export async function listOrderMessages(conversationId: string): Promise<OrderMessage[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return [];
  const { data, error } = await supabase
    .from("messages")
    .select("id, sender_id, message_body, attachment_url, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return data.map((m) => ({
    id: m.id,
    fromMe: m.sender_id === user.id,
    text: redactContacts(m.message_body ?? "").text,
    attachmentPath: m.attachment_url ?? undefined,
    createdAt: m.created_at ?? undefined,
  }));
}

/**
 * Sends a message into an order conversation. The body is
 * contact-redacted BEFORE it is stored (never blocked): the
 * message is delivered with "[contact removed]" in place of any
 * contact details, and the caller learns how many spans were
 * removed so it can tell the sender. `attachmentPath` optionally
 * attaches a picture already uploaded to the order's files.
 */
export async function sendOrderMessage(
  conversationId: string,
  body: string,
  attachmentPath?: string,
): Promise<{ ok: boolean; redactions: number }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, redactions: 0 };
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { ok: false, redactions: 0 };
  const { text, redactions } = redactContacts(body);
  const { error } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    sender_id: user.id,
    message_body: text,
    attachment_url: attachmentPath ?? null,
  });
  return { ok: !error, redactions };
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
    .is("request_id", null)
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
    message_body: redactContacts(body).text,
  });
  return !error;
}

/* ------------------------- homepage support chat -------------------------
 * A SUPPORT conversation is a conversations row with request_id NULL
 * and helper_id NULL (migrations 001/002): no order, no writer — the
 * client on one side, the StudyHuman team (any admin, via the
 * is_admin() policies) on the other. There is no kind column and
 * none is needed: the two NULLs are the marker, and migration 002's
 * insert policy explicitly permits request_id IS NULL. One open
 * support conversation per user — reopening resumes it. */

export interface SupportMessage {
  id?: string;
  fromMe: boolean;
  senderId?: string;
  text: string;
  createdAt?: string;
}

/** Finds the signed-in user's open support conversation, creating
 *  it if they don't have one yet. Null when signed out (anonymous
 *  sessions have no account — support chat requires an account so
 *  the team can reply) or when no backend is configured. */
export async function getOrCreateSupportConversation(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user || !user.email) return null;
  const { data: existing } = await supabase
    .from("conversations")
    .select("id")
    .eq("student_id", user.id)
    .is("request_id", null)
    .is("helper_id", null)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing) return existing.id;
  const { data: created, error } = await supabase
    .from("conversations")
    .insert({ student_id: user.id, status: "open" })
    .select("id")
    .single();
  if (error || !created) return null;
  return created.id;
}

/** Messages of a support conversation, oldest first. Bodies are
 *  redacted again at read time (they are stored redacted too).
 *  The other side is always the StudyHuman team — staff personal
 *  names and emails are never surfaced here. */
export async function listSupportMessages(
  conversationId: string,
): Promise<SupportMessage[]> {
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
    senderId: m.sender_id,
    text: redactContacts(m.message_body ?? "").text,
    createdAt: m.created_at ?? undefined,
  }));
}

/** Sends a message into a support conversation. The body is
 *  contact-redacted BEFORE it is stored (never blocked), exactly
 *  as in order chats; the caller learns how many spans were
 *  removed so it can tell the sender. */
export async function sendSupportChatMessage(
  conversationId: string,
  body: string,
): Promise<{ ok: boolean; redactions: number }> {
  if (!isSupabaseConfigured || !supabase) return { ok: false, redactions: 0 };
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { ok: false, redactions: 0 };
  const { text, redactions } = redactContacts(body);
  const { error } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    sender_id: user.id,
    message_body: text,
  });
  return { ok: !error, redactions };
}

export interface SupportConversationAdmin {
  id: string;
  studentId: string;
  studentLabel: string;
  status: string;
  updatedAt?: string;
  lastMessage?: string;
}

/** Admin view of homepage support chats: every conversation with
 *  request_id NULL and helper_id NULL (RLS lets admins read all
 *  conversations), labelled as homepage/support chats and kept
 *  distinct from order chats. The student's name/email are shown
 *  to staff only — visitors never see staff identities back. */
export async function listSupportConversationsAdmin(): Promise<SupportConversationAdmin[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data, error } = await supabase
    .from("conversations")
    .select("id, student_id, status, updated_at")
    .is("request_id", null)
    .is("helper_id", null)
    .order("updated_at", { ascending: false });
  if (error || !data) return [];
  const studentIds = [...new Set(data.map((c) => c.student_id))];
  const labels = new Map<string, string>();
  if (studentIds.length) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, email, full_name")
      .in("id", studentIds);
    for (const p of profiles ?? []) {
      labels.set(p.id, p.full_name || p.email || "Student");
    }
  }
  const out: SupportConversationAdmin[] = [];
  for (const c of data) {
    const { data: last } = await supabase
      .from("messages")
      .select("message_body")
      .eq("conversation_id", c.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    out.push({
      id: c.id,
      studentId: c.student_id,
      studentLabel: labels.get(c.student_id) ?? "Student",
      status: c.status ?? "open",
      updatedAt: c.updated_at ?? undefined,
      lastMessage: last?.message_body
        ? redactContacts(String(last.message_body)).text
        : undefined,
    });
  }
  return out;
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
  /** The order OWNER's user id — the storage path prefix for this
   *  job's files (migration 005 convention). An opaque id only; it
   *  is never displayed. */
  userId?: string;
  finalPrice?: number;
  estimatedMin?: number;
  estimatedMax?: number;
  /** The client's instructions for the job (shown contact-redacted
   *  in the UI; delivered changes appear under it, never in it). */
  description?: string;
  /** When the expert most recently delivered this job
   *  (migration 018); it then awaits the client's review. */
  deliveredAt?: string;
  /** When the client accepted the work (migration 018). */
  acceptedAt?: string;
}

/** Jobs the given helper has claimed, newest claim first. RLS lets
 *  a helper read requests they claimed (migration 008). */
export async function listMyJobs(helperId: string): Promise<MyJobRecord[]> {
  if (!isSupabaseConfigured || !supabase || !helperId) return [];
  const { data, error } = await supabase
    .from("requests")
    .select("id, user_id, subject, academic_level, deadline, status, claimed_at, final_price, estimated_min_price, estimated_max_price, description, delivered_at, accepted_at, service_categories(name)")
    .eq("claimed_by", helperId)
    .order("claimed_at", { ascending: false });
  if (error || !data) return [];
  return data.map((r) => {
    const category = (r as { service_categories?: { name?: string } | null }).service_categories;
    return {
      id: r.id,
      title: r.subject || category?.name || "Request",
      userId: r.user_id ?? undefined,
      service: category?.name ?? undefined,
      academicLevel: r.academic_level ?? undefined,
      deadline: r.deadline ?? undefined,
      status: r.status ?? "in_progress",
      claimedAt: r.claimed_at ?? undefined,
      finalPrice: r.final_price != null ? Number(r.final_price) : undefined,
      estimatedMin: r.estimated_min_price != null ? Number(r.estimated_min_price) : undefined,
      estimatedMax: r.estimated_max_price != null ? Number(r.estimated_max_price) : undefined,
      description: r.description ?? undefined,
      deliveredAt: r.delivered_at ?? undefined,
      acceptedAt: r.accepted_at ?? undefined,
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
  if (!requestId || !helperId) return { ok: false, error: "Missing job or expert." };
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
    return { ok: false, error: "That job has just been claimed by another expert." };
  }
  return { ok: true };
}

/**
 * Marks a claimed job DELIVERED (migration 010's path, retargeted
 * by migration 018). The update is filtered to the claimer's own
 * rows still 'in_progress' — the same narrow shape as claiming —
 * and RLS plus the guard trigger enforce exactly that transition
 * server-side: ownership, price and assignment cannot move with
 * it. Delivery is not the end: the client then reviews the work
 * and accepts it (or asks for a revision); only accepted work is
 * paid (migration 020).
 */
export async function deliverJob(
  requestId: string,
  helperId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "Jobs need the backend to be connected." };
  }
  if (!requestId || !helperId) return { ok: false, error: "Missing job or expert." };
  const { data, error } = await supabase
    .from("requests")
    .update({ status: "delivered" })
    .eq("id", requestId)
    .eq("claimed_by", helperId)
    .eq("status", "in_progress")
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "That job couldn't be marked as delivered — it may already be delivered." };
  }
  return { ok: true };
}
