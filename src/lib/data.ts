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
  return error ? { ok: false, error: error.message } : { ok: true };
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
   priced change-request path above. The client asks on a
   COMPLETED order; inserting the row reopens the order
   (completed -> in_progress, done by the database trigger), the
   claiming writer uploads revised files through the job's
   normal file area and delivers the revision, and the job
   completes again. Revision attachments ride the revision form
   (the exception to a completed order's closed uploads) and the
   writer sees them immediately — they are the work. There are
   no figures to hide here, so both parties read the same rows
   (RLS: the order's client, its claiming writer, admins). */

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

/** The note crosses to the writer, so it is contact-redacted
 *  before it is stored — same rule as chat and change notes.
 *  The insert alone is the request: the database reopens the
 *  order (migration 014), and its insert policy refuses anyone
 *  but the order's owner, and any order that is not completed. */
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
  return { ok: true, id: data.id, redactions: red.redactions };
}

/** The claiming writer delivers a revision: the revision row
 *  moves open -> delivered (the guard trigger stamps
 *  delivered_at and freezes everything else), then the job
 *  completes again through completeJob — migration 010's
 *  existing completion path, unchanged. */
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
  return completeJob(requestId, helperId);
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
      error: "That order couldn't be cancelled — a writer may have just started on it. Use “Request cancellation” instead.",
    };
  }
  return { ok: true };
}

/** The post-claim path: the client asks, the team decides. The
 *  note is optional; it crosses to the team, so it is
 *  contact-redacted before it is stored. The insert policy is
 *  the gate: own order, in progress only, a fresh pending row. */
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
  return error ? { ok: false, error: error.message } : { ok: true };
}

export interface CancelledPaidOrder {
  id: string;
  subject?: string;
  /** The order's earliest verified payment — "the order" amount. */
  paidAmount: number;
  paidAt?: string;
}

/** Admin refund checklist (read-only): orders that were
 *  cancelled after a verified payment, with the amount and date
 *  paid — for the owner to check against PayPal and refund
 *  manually where due. Nothing here moves money. */
export async function listCancelledPaidOrders(): Promise<CancelledPaidOrder[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  const { data: reqs, error } = await supabase
    .from("requests")
    .select("id, subject")
    .eq("status", "cancelled")
    .order("created_at", { ascending: false });
  if (error || !reqs) return [];
  const { data: pays } = await supabase
    .from("payments")
    .select("request_id, amount, created_at")
    .eq("status", "verified")
    .order("created_at", { ascending: true });
  const firstPay = new Map<string, { amount: number; created_at?: string | null }>();
  for (const p of pays ?? []) {
    if (p.request_id && !firstPay.has(p.request_id)) {
      firstPay.set(p.request_id, { amount: Number(p.amount), created_at: p.created_at });
    }
  }
  return reqs
    .filter((r) => firstPay.has(r.id))
    .map((r) => ({
      id: r.id,
      subject: r.subject ?? undefined,
      paidAmount: firstPay.get(r.id)!.amount,
      paidAt: firstPay.get(r.id)!.created_at ?? undefined,
    }));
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
}

/**
 * Where an order stands, derived ONLY from real data:
 *   stage 1 "Request received" — the request exists;
 *   stage 2 "Payment confirmed" — a verified payment exists for it
 *     (until then the stage reads "Awaiting payment");
 *   stage 3 "In progress" — a writer claimed it / status is
 *     'in_progress';
 *   stage 4 "Completed" — status is 'completed'.
 */
export function orderProgress(r: {
  status: string;
  claimed?: boolean;
  paidAmount?: number;
}): { stage: 1 | 2 | 3 | 4; paid: boolean } {
  const paid = r.paidAmount != null;
  if (r.status === "completed") return { stage: 4, paid };
  if (r.status === "in_progress" || r.claimed) return { stage: 3, paid };
  if (paid) return { stage: 2, paid };
  return { stage: 1, paid };
}

/** The four tracker labels; stage 2's label depends on payment. */
export function orderStageLabels(paid: boolean): string[] {
  return [
    "Request received",
    paid ? "Payment confirmed" : "Awaiting payment",
    "In progress",
    "Completed",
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
    .select("id, subject, academic_level, deadline, status, created_at, claimed_by, final_price, estimated_min_price, description, service_categories(name)")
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
  return {
    mode: "supabase",
    requests: data.map((r) => {
      const category = (r as { service_categories?: { name?: string } | null }).service_categories;
      return {
        id: r.id,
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
}

/** Jobs the given helper has claimed, newest claim first. RLS lets
 *  a helper read requests they claimed (migration 008). */
export async function listMyJobs(helperId: string): Promise<MyJobRecord[]> {
  if (!isSupabaseConfigured || !supabase || !helperId) return [];
  const { data, error } = await supabase
    .from("requests")
    .select("id, user_id, subject, academic_level, deadline, status, claimed_at, final_price, estimated_min_price, estimated_max_price, description, service_categories(name)")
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

/**
 * Marks a claimed job completed (migration 010). The update is
 * filtered to the claimer's own rows still 'in_progress' — the
 * same narrow shape as claiming — and RLS plus the guard trigger
 * enforce exactly that transition server-side: ownership, price
 * and assignment cannot move with it.
 */
export async function completeJob(
  requestId: string,
  helperId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: "Jobs need the backend to be connected." };
  }
  if (!requestId || !helperId) return { ok: false, error: "Missing job or writer." };
  const { data, error } = await supabase
    .from("requests")
    .update({ status: "completed" })
    .eq("id", requestId)
    .eq("claimed_by", helperId)
    .eq("status", "in_progress")
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "That job couldn't be marked as completed — it may already be finished." };
  }
  return { ok: true };
}
