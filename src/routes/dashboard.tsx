import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MessageSquare, Plus, Users, Settings, CreditCard, BookOpen, Gift } from "lucide-react";
import {
  listMyPayments, paymentStatusLabel, type PaymentRecord,
  listMyRequests, requestStatusLabel, type DataMode, type MyRequestRecord,
  orderProgress, orderStageLabels,
  getCurrentUser, type CurrentUser,
  getApprovedHelper, listAvailableJobs, listMyJobs, claimJob, deliverJob,
  acceptWork, autoAcceptAt, effectiveRequestStatus, canRequestRevision,
  listMyNotifications, markMyNotificationsRead,
  listMyPayableJobs, listMyPayouts, nextPayoutDate,
  type ExpertNotification, type PayableJob, type PayoutRecord,
  type ApprovedHelper, type JobRecord, type MyJobRecord,
  listOrderFiles, uploadOrderFile, getOrderFileUrl, type OrderFileRecord,
  isImageFile, checkImageBeforeUpload,
  findOrderConversation, createOrderConversation, listOrderMessages, sendOrderMessage,
  type OrderMessage,
  orderLocked, listMyChanges, createChangeRequest, deliverChangeIfPaid,
  listWriterChanges, quoteChange, declineChange,
  type ClientChangeRecord, type WriterChangeRecord,
  REVISION_LINE, listRevisions, createRevisionRequest, deliverRevision,
  type RevisionRecord,
  listCancellations, cancelOrder, createCancellationRequest,
  type CancellationRecord,
  listMyTeamThreads, listConversationMessages, sendConversationMessage,
  type WriterThread, type ConversationMessage,
} from "@/lib/data";
import { redactContacts } from "@/lib/redact";
import { renderPaypalButtons, isPaypalConfigured } from "@/lib/payments";

export const Route = createFileRoute("/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — StudyHuman" }]}),
  component: Dashboard,
});

const requests = [
  { id: "REQ-1042", subject: "Literature review feedback", level: "Master's", status: "In Progress", payment: "Held in escrow" },
  { id: "REQ-1037", subject: "SPSS interpretation walkthrough", level: "PhD", status: "Matched", payment: "Pending" },
  { id: "REQ-1031", subject: "Essay structure & citations", level: "Undergraduate", status: "Completed", payment: "Released" },
  { id: "REQ-1028", subject: "Survey recruitment — 100 participants", level: "Master's", status: "Pending", payment: "Awaiting quote" },
];
const messages = [
  { from: "Dr. Amara", text: "Sent feedback on chapter 2 — let's discuss tomorrow.", t: "2h ago" },
  { from: "Liu (Editor)", text: "Final proofread uploaded. Ready for your review.", t: "yesterday" },
];
const statusColor: Record<string, string> = {
  Pending: "bg-muted text-muted-foreground",
  Matched: "bg-primary/10 text-primary",
  "In Progress": "bg-accent/20 text-accent-foreground",
  Completed: "bg-success/15 text-success",
};

function Dashboard() {
  /* The greeting uses the signed-in client's own name (first
     name only); without one it is a plain "Welcome back". */
  const [user, setUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    let cancelled = false;
    getCurrentUser()
      .then((u) => {
        if (!cancelled) setUser(u);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const firstName = user?.name?.trim().split(/\s+/)[0] ?? "";
  return (
    <PageShell>
      <section className="mx-auto max-w-[1440px] px-4 py-10 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Student dashboard</p>
            <h1 className="mt-2 text-4xl">
              {firstName ? `Welcome back, ${firstName}` : "Welcome back"}
            </h1>
            <p className="mt-2 text-muted-foreground">Here's a quick view of your academic support journey.</p>
            <p className="mt-2 text-xs text-muted-foreground">(Demo view — the requests, messages, and balances shown are sample data until the backend is connected.)</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild className="gradient-hero text-primary-foreground"><Link to="/request-help"><Plus className="mr-1 h-4 w-4" />Request help</Link></Button>
            <Button asChild variant="outline"><Link to="/survey-recruitment"><Users className="mr-1 h-4 w-4" />Survey participants</Link></Button>
            <Button asChild variant="outline"><Link to="/referrals"><Gift className="mr-1 h-4 w-4" />Referrals</Link></Button>
          </div>
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: BookOpen, k: "Active requests", v: "2" },
            { icon: MessageSquare, k: "Unread messages", v: "3" },
            { icon: CreditCard, k: "In escrow", v: "$240" },
            { icon: Settings, k: "Experts worked with", v: "5" },
          ].map((s) => (
            <div key={s.k} className="rounded-2xl border border-border bg-card p-5 shadow-card">
              <div className="flex items-center justify-between">
                <p className="text-xs uppercase tracking-wider text-muted-foreground">{s.k}</p>
                <s.icon className="h-4 w-4 text-primary" />
              </div>
              <p className="mt-2 font-display text-3xl">{s.v}</p>
            </div>
          ))}
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
            <h2 className="text-2xl">Your requests</h2>
            <div className="mt-4 divide-y divide-border">
              {requests.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div>
                    <p className="font-medium">{r.subject}</p>
                    <p className="text-xs text-muted-foreground">{r.id} · {r.level}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className={statusColor[r.status]}>{r.status}</Badge>
                    <span className="text-xs text-muted-foreground">{r.payment}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-6">
            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <h2 className="text-2xl">Messages</h2>
              <div className="mt-4 space-y-4">
                {messages.map((m, i) => (
                  <Link to="/messages" key={i} className="block rounded-xl border border-border bg-background p-4 hover:border-primary/40">
                    <div className="flex items-center justify-between">
                      <p className="font-medium">{m.from}</p>
                      <span className="text-xs text-muted-foreground">{m.t}</span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{m.text}</p>
                  </Link>
                ))}
              </div>
            </div>
            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <h2 className="text-2xl">Profile</h2>
              <p className="mt-2 text-sm text-muted-foreground">Your account details live with your sign-in. Notification and payout settings are not available yet.</p>
            </div>
          </div>
        </div>

        <MyRequests />
        <MyPayments />
        <JobsPanel />
      </section>
    </PageShell>
  );
}

/* The file exchange on one order (client side) or one claimed
   job (writer side): both parties upload and download; the list
   labels who each file is from without ever naming anyone —
   "From you" / "From your writer" for the client, "From the
   client" / "From you" for the writer. Files live in the private
   request-files bucket; downloads and image previews go through
   short-lived signed URLs. Readable text files are contact-
   redacted before upload (data layer); file names are redacted
   at display. Access is the database's rule — the order's client,
   its claiming writer, admins — never anyone else. */
/* Pictures are checked, and the uploader is warned — sternly —
   before any picture moves: the data layer scans the file name
   and, where the browser offers text detection, the image itself
   (a contact hit rejects the picture outright). Every picture
   then shows this warning and the upload proceeds ONLY on an
   explicit "I understand" tick. Where no OCR exists, the stored
   row is flagged needs_review instead of pretending a check
   happened. */
const IMAGE_WARNING =
  "Warning: pictures are checked. Never put contact details in a picture — no phone numbers, email addresses, social media handles, or QR codes. A picture containing contact details will be removed, and repeat offences can get your account suspended and payments withheld.";

function useImageGate() {
  const [pending, setPending] = useState<{ resolve: (v: boolean) => void } | null>(null);
  const [ack, setAck] = useState(false);
  const gate = () =>
    new Promise<boolean>((resolve) => {
      setAck(false);
      setPending({ resolve });
    });
  const settle = (v: boolean) => {
    pending?.resolve(v);
    setPending(null);
  };
  const ui = pending ? (
    <div className="mt-2 rounded-xl border border-destructive/50 bg-destructive/10 p-3">
      <p className="text-sm font-semibold">Before you send this picture</p>
      <p className="mt-1 text-sm">{IMAGE_WARNING}</p>
      <label className="mt-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
        I understand — this picture contains no contact details.
      </label>
      <div className="mt-2 flex gap-2">
        <Button disabled={!ack} onClick={() => settle(true)}>
          Continue
        </Button>
        <Button onClick={() => settle(false)}>Cancel</Button>
      </div>
    </div>
  ) : null;
  return { gate, ui };
}

/** Runs the picture checks + warning gate for one chosen file.
 *  Returns the needsReview flag to store, or null when the upload
 *  must not proceed (rejected, or the warning was not accepted). */
async function gateImageUpload(
  file: File,
  gate: () => Promise<boolean>,
  setNote: (s: string) => void,
): Promise<{ needsReview: boolean } | null> {
  if (!isImageFile(file)) return { needsReview: false };
  const check = await checkImageBeforeUpload(file);
  if (!check.ok) {
    setNote(check.reason ?? "That picture was not uploaded.");
    return null;
  }
  if (!(await gate())) return null;
  return { needsReview: check.needsReview };
}

function OrderFileThumb({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getOrderFileUrl(path).then((u) => {
      if (!cancelled) setUrl(u);
    });
    return () => {
      cancelled = true;
    };
  }, [path]);
  if (!url) return null;
  return <img src={url} alt="" className="mt-1.5 max-h-[120px] max-w-[180px] rounded-lg" />;
}

function OrderFiles({
  requestId,
  ownerUserId,
  perspective,
  canUpload,
}: {
  requestId: string;
  ownerUserId?: string;
  perspective: "client" | "writer";
  canUpload: boolean;
}) {
  const [files, setFiles] = useState<OrderFileRecord[] | null>(null);
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const { gate, ui: gateUi } = useImageGate();

  const load = () => {
    if (perspective === "writer") {
      /* Change-request files stay hidden until that change is
         delivered (migration 013 gates this server-side too);
         the writer view says which changes are delivered. */
      Promise.all([listOrderFiles(requestId), listWriterChanges(requestId)])
        .then(([all, changes]) => {
          const delivered = new Set(
            changes.filter((c) => c.status === "paid_delivered").map((c) => c.id),
          );
          setFiles(all.filter((f) => !f.changeRequestId || delivered.has(f.changeRequestId)));
        })
        .catch(() => setFiles([]));
      return;
    }
    listOrderFiles(requestId)
      .then(setFiles)
      .catch(() => setFiles([]));
  };
  useEffect(load, [requestId]);

  const labelFor = (f: OrderFileRecord) =>
    perspective === "client"
      ? ownerUserId && f.uploaderId === ownerUserId
        ? "From you"
        : "From your expert"
      : ownerUserId && f.uploaderId === ownerUserId
        ? "From the client"
        : "From you";

  const onDownload = async (f: OrderFileRecord) => {
    const url = await getOrderFileUrl(f.path);
    if (url) window.open(url, "_blank");
  };

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !ownerUserId) return;
    setNote("");
    const gated = await gateImageUpload(file, gate, setNote);
    if (!gated) return;
    setUploading(true);
    const result = await uploadOrderFile(requestId, file, ownerUserId, {
      needsReview: gated.needsReview,
    });
    setUploading(false);
    if (!result.ok) {
      setNote(result.error ?? "That file couldn't be uploaded just now — please try again.");
      return;
    }
    if (result.redactions) {
      setNote("Contact details were removed from that file before it was saved.");
    }
    load();
  };

  return (
    <div className="mt-3">
      <p className="text-sm font-semibold">
        {perspective === "client" ? "Files for this order" : "Files for this job"}
      </p>
      {files === null ? (
        <p className="mt-1 text-sm text-muted-foreground">Loading…</p>
      ) : files.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">No files yet.</p>
      ) : (
        <div className="mt-1 divide-y divide-dashed divide-border">
          {files.map((f) => (
            <div key={f.id} className="flex items-start justify-between gap-3 py-1.5">
              <div>
                <p className="text-sm">{redactContacts(f.fileName).text}</p>
                <p className="text-xs text-muted-foreground">
                  {labelFor(f)}
                  {f.needsReview ? " · Under review" : ""}
                </p>
                {f.fileType?.startsWith("image/") ? <OrderFileThumb path={f.path} /> : null}
              </div>
              <Button onClick={() => onDownload(f)}>Download</Button>
            </div>
          ))}
        </div>
      )}
      {canUpload ? (
        <>
          <label className="mt-2 block text-sm text-muted-foreground">
            {perspective === "client"
              ? "Add a file — briefs, drafts, source material"
              : "Add a deliverable"}
            <input type="file" className="mt-1 block" onChange={onUpload} disabled={uploading} />
          </label>
          <p className="mt-1 text-xs text-muted-foreground">
            Files are checked where we can read them: please don't include contact details in files.
          </p>
        </>
      ) : null}
      {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
      {gateUi}
    </div>
  );
}

/* Per-order chat: one conversation per order between its client
   and the writer who claimed it (the conversations/messages
   tables; participants-only RLS). Neither side is ever named —
   "Your writer" / "The client". Messages are contact-redacted
   before they are sent (never blocked) and the sender is told
   when something was removed; pictures ride the order's file
   exchange (upload first, then a message pointing at the file). */
function OrderChat({
  requestId,
  ownerUserId,
  helperId,
  perspective,
  attachmentsLocked,
  cancelled,
}: {
  requestId: string;
  ownerUserId?: string;
  /** Client only: the claiming writer's helpers id, used to start
   *  the conversation. Never displayed. */
  helperId?: string;
  perspective: "client" | "writer";
  /** Locked orders (paid + work started): the client's chat
   *  attachments close — adding files happens only inside a
   *  change request. Chat text always stays open. */
  attachmentsLocked?: boolean;
  /** Cancelled orders (migration 015): the history stays
   *  readable, but the composer closes. */
  cancelled?: boolean;
}) {
  const [convId, setConvId] = useState<string | null | undefined>(undefined);
  const [messages, setMessages] = useState<OrderMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const { gate, ui: gateUi } = useImageGate();
  const otherLabel = perspective === "client" ? "Your expert" : "The client";

  const loadMessages = (id: string) => {
    listOrderMessages(id)
      .then(setMessages)
      .catch(() => setMessages([]));
  };

  const open = async () => {
    let id = await findOrderConversation(requestId);
    if (!id && perspective === "client" && helperId) {
      id = await createOrderConversation(requestId, helperId);
    }
    setConvId(id);
    if (id) loadMessages(id);
  };

  const send = async () => {
    if (!convId || sending) return;
    const body = draft;
    setDraft("");
    setSending(true);
    const res = await sendOrderMessage(convId, body);
    setSending(false);
    setNote(
      res.redactions > 0
        ? "Contact details were removed from your message — please keep the conversation here."
        : "",
    );
    if (res.ok) loadMessages(convId);
  };

  const sendImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !convId || !ownerUserId) return;
    const gated = await gateImageUpload(file, gate, setNote);
    if (!gated) return;
    const up = await uploadOrderFile(requestId, file, ownerUserId, {
      needsReview: gated.needsReview,
    });
    if (!up.ok || !up.path) {
      setNote(up.error ?? "That picture couldn't be sent just now — please try again.");
      return;
    }
    const res = await sendOrderMessage(convId, "", up.path);
    if (res.ok) loadMessages(convId);
  };

  return (
    <div className="mt-3">
      <p className="text-sm font-semibold">
        Chat with {perspective === "client" ? "your expert" : "the client"}
      </p>
      {perspective === "client" && !cancelled ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Chat is for discussion — messages here don't change your instructions. Only a paid
          change request does.
        </p>
      ) : null}
      {convId === undefined ? (
        <Button className="mt-2" onClick={open}>
          Open chat
        </Button>
      ) : convId === null ? (
        <p className="mt-1 text-sm text-muted-foreground">
          {perspective === "client"
            ? "We couldn't open the chat just now — please try again."
            : "The client hasn't started the conversation yet."}
        </p>
      ) : (
        <>
          <div className="mt-1 divide-y divide-dashed divide-border">
            {messages.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">No messages yet.</p>
            ) : (
              messages.map((m, i) => (
                <div key={m.id ?? i} className="py-1.5">
                  <p className="text-xs font-semibold text-muted-foreground">
                    {m.fromMe ? "You" : otherLabel}
                  </p>
                  {m.text ? <p className="whitespace-pre-line text-sm">{m.text}</p> : null}
                  {m.attachmentPath ? <OrderFileThumb path={m.attachmentPath} /> : null}
                </div>
              ))
            )}
          </div>
          {cancelled ? (
            <p className="mt-2 text-sm text-muted-foreground">This order is cancelled.</p>
          ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Write a message…"
              spellCheck
              className="min-w-[180px] flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm"
            />
            <Button onClick={send} disabled={sending}>
              Send
            </Button>
            {attachmentsLocked ? null : (
              <label className="inline-flex cursor-pointer items-center rounded-md border border-border px-3 py-2 text-sm">
                Photo
                <input type="file" accept="image/*" hidden onChange={sendImage} />
              </label>
            )}
          </div>
          )}
          {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
          {gateUi}
        </>
      )}
    </div>
  );
}

/* Client change requests on a locked order (migration 013): the
   client submits (paying nothing), the writer quotes, the admin
   sets the final price, the client pays it here via the existing
   PayPal path, and on verification the change is delivered. The
   client only ever sees final_price. */
const CLIENT_CHANGE_STATUS: Record<string, string> = {
  pending_quote: "Waiting for your expert's quote",
  quoted: "Being reviewed",
  approved: "Approved — ready to pay",
  paid_delivered: "Paid — change delivered to your expert",
  declined_by_writer: "Your expert declined this change",
  rejected_by_admin: "This change wasn't approved",
  cancelled: "Cancelled",
};

function ChangePayButton({
  change,
  requestId,
  onNote,
  onDelivered,
}: {
  change: ClientChangeRecord;
  requestId: string;
  onNote: (s: string) => void;
  onDelivered: () => void;
}) {
  const boxRef = useState<{ el: HTMLDivElement | null }>({ el: null })[0];
  const pay = () => {
    if (!boxRef.el || change.finalPrice == null) return;
    onNote("");
    renderPaypalButtons(boxRef.el, {
      amount: change.finalPrice,
      description: "StudyHuman — change request",
      requestId,
      onPaid: (info) => {
        if (info.verification === "verified") {
          onNote("Payment confirmed — your change has been delivered to your expert.");
          onDelivered();
        } else {
          onNote("Payment received — confirmation pending; your change will be delivered once it confirms.");
        }
      },
      onError: (m) => onNote(m),
    }).catch(() => onNote("PayPal couldn't load just now — please try again."));
  };
  return (
    <div className="mt-2">
      <span className="font-medium">
        Price: ${(change.finalPrice ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </span>{" "}
      <Button onClick={pay} disabled={!isPaypalConfigured}>
        Pay
      </Button>
      <div ref={(el) => { boxRef.el = el; }} className="mt-2" />
    </div>
  );
}

function OrderChanges({
  request,
  locked,
}: {
  request: MyRequestRecord;
  locked: boolean;
}) {
  const [changes, setChanges] = useState<ClientChangeRecord[] | null>(null);
  const [open, setOpen] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const { gate, ui: gateUi } = useImageGate();
  const requestId = request.id ?? "";

  const load = () => {
    if (!requestId) return;
    deliverChangeIfPaid(requestId)
      .then(setChanges)
      .catch(() => setChanges([]));
  };
  useEffect(load, [requestId]);

  if (!request.id) return null;

  const submit = async () => {
    const text = noteText.trim();
    if (!text) {
      setNote("Describe what you'd like changed first.");
      return;
    }
    setBusy(true);
    setNote("");
    const created = await createChangeRequest(requestId, text);
    if (!created.ok || !created.id) {
      setBusy(false);
      setNote(created.error ?? "That change request couldn't be sent just now — please try again.");
      return;
    }
    for (const f of files) {
      const gated = await gateImageUpload(f, gate, setNote);
      if (!gated) continue;
      await uploadOrderFile(requestId, f, request.userId ?? "", {
        needsReview: gated.needsReview,
        changeRequestId: created.id,
      });
    }
    setBusy(false);
    setNoteText("");
    setFiles([]);
    setOpen(false);
    setNote(
      "Change request sent — your expert will price it, and the final price will appear here once it's approved." +
        (created.redactions ? " (Contact details were removed from your note.)" : ""),
    );
    load();
  };

  return (
    <div className="mt-3">
      {changes && changes.length ? (
        <>
          <p className="text-sm font-semibold">Your change requests</p>
          <div className="mt-1 divide-y divide-dashed divide-border">
            {changes.map((c) => (
              <div key={c.id} className="py-2">
                <p className="text-xs text-muted-foreground">
                  {c.createdAt ? new Date(c.createdAt).toLocaleDateString() : ""} —{" "}
                  {CLIENT_CHANGE_STATUS[c.status] ?? c.status}
                  {c.status === "paid_delivered" && c.deliveredAt
                    ? ` · Delivered ${new Date(c.deliveredAt).toLocaleDateString()}`
                    : ""}
                </p>
                <p className="mt-0.5 whitespace-pre-line text-sm">{c.note}</p>
                {c.status === "approved" && c.finalPrice != null && request.id ? (
                  <ChangePayButton change={c} requestId={request.id} onNote={setNote} onDelivered={load} />
                ) : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
      {locked && (request.status === "in_progress" || effectiveRequestStatus(request) === "delivered") ? (
        open ? (
          <div className="mt-2">
            <label className="block text-sm text-muted-foreground">
              What should change?
              <textarea
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                rows={3}
                spellCheck
                className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
            <label className="mt-2 block text-sm text-muted-foreground">
              Attach files (optional)
              <input
                type="file"
                multiple
                className="mt-1 block"
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              />
            </label>
            <Button className="mt-2" onClick={submit} disabled={busy}>
              Send change request
            </Button>
          </div>
        ) : (
          <Button className="mt-2" onClick={() => setOpen(true)}>
            Request a change
          </Button>
        )
      ) : null}
      {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
      {gateUi}
    </div>
  );
}

/* Client revision requests (migration 014): FREE fixes of the
   delivered work against the ORIGINAL instructions — never a
   substitute for a change request, which is what changing the
   instructions themselves costs. Available while an order is
   delivered and awaiting review (and on legacy completed orders
   from before migration 018); submitting reopens the order (the
   database does it), so the tracker falls back to In progress
   until the expert re-delivers and the client decides again.
   Once the client accepts (or the 7 days run out), the order is
   final and no revision is possible. There is no cap on rounds:
   after a re-delivery the client may ask again. */
function OrderRevisions({
  request,
  onChanged,
}: {
  request: MyRequestRecord;
  /** Called after a revision is submitted, so the parent list
   *  can reload and show the order back In progress. */
  onChanged?: () => void;
}) {
  const [revisions, setRevisions] = useState<RevisionRecord[] | null>(null);
  const [open, setOpen] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const { gate, ui: gateUi } = useImageGate();
  const requestId = request.id ?? "";

  const load = () => {
    if (!requestId) return;
    listRevisions(requestId)
      .then(setRevisions)
      .catch(() => setRevisions([]));
  };
  useEffect(load, [requestId]);

  if (!request.id) return null;

  const submit = async () => {
    const text = noteText.trim();
    if (!text) {
      setNote("Tell your expert what needs revising first.");
      return;
    }
    setBusy(true);
    setNote("");
    const created = await createRevisionRequest(requestId, text);
    if (!created.ok || !created.id) {
      setBusy(false);
      setNote(created.error ?? "That revision couldn't be requested just now — please try again.");
      return;
    }
    /* Revision attachments are the exception to a delivered
       order's closed uploads: they ride the revision itself and
       the expert sees them immediately. */
    for (const f of files) {
      const gated = await gateImageUpload(f, gate, setNote);
      if (!gated) continue;
      await uploadOrderFile(requestId, f, request.userId ?? "", {
        needsReview: gated.needsReview,
        revisionRequestId: created.id,
      });
    }
    setBusy(false);
    setNoteText("");
    setFiles([]);
    setOpen(false);
    setNote(
      "Revision requested — your order is back with your expert." +
        (created.redactions ? " (Contact details were removed from your note.)" : ""),
    );
    load();
    onChanged?.();
  };

  return (
    <div className="mt-3">
      {revisions && revisions.length ? (
        <>
          <p className="text-sm font-semibold">Your revisions</p>
          <div className="mt-1 divide-y divide-dashed divide-border">
            {revisions.map((rv) => (
              <div key={rv.id} className="py-2">
                <p className="text-xs text-muted-foreground">
                  {rv.status === "open"
                    ? `Revision requested ${rv.createdAt ? new Date(rv.createdAt).toLocaleDateString() : ""} — your expert is working on it`
                    : `Revision delivered ${rv.deliveredAt ? new Date(rv.deliveredAt).toLocaleDateString() : ""} (requested ${rv.createdAt ? new Date(rv.createdAt).toLocaleDateString() : ""})`}
                </p>
                <p className="mt-0.5 whitespace-pre-line text-sm">{rv.note}</p>
              </div>
            ))}
          </div>
        </>
      ) : null}
      {canRequestRevision(request) ? (
        open ? (
          <div className="mt-2">
            <p className="text-sm text-muted-foreground">{REVISION_LINE}</p>
            <label className="mt-2 block text-sm text-muted-foreground">
              What needs revising?
              <textarea
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                rows={3}
                spellCheck
                className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              />
            </label>
            <label className="mt-2 block text-sm text-muted-foreground">
              Attach files (optional)
              <input
                type="file"
                multiple
                className="mt-1 block"
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              />
            </label>
            <Button className="mt-2" onClick={submit} disabled={busy}>
              Send revision request
            </Button>
          </div>
        ) : (
          <Button className="mt-2" onClick={() => setOpen(true)}>
            Request a revision
          </Button>
        )
      ) : null}
      {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
      {gateUi}
    </div>
  );
}

/* Client cancellations (migration 015). The owner's rule:
   free until work starts. While the order is unclaimed the
   client cancels it outright, behind an inline confirm (a paid
   order adds the plain word that the team will review the
   refund — refunds are manual, so no amount or timing is ever
   promised). Once a writer has claimed the order, the client
   can only ask: the request goes to the team, a pending request
   blocks asking again, and a rejection simply lets the order
   continue — the client may ask again later. */
function OrderCancellations({
  request,
  onChanged,
}: {
  request: MyRequestRecord;
  /** Called after a cancel or a submitted request, so the
   *  parent list reloads with the order's new state. */
  onChanged?: () => void;
}) {
  const [cancels, setCancels] = useState<CancellationRecord[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [asking, setAsking] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const requestId = request.id ?? "";

  const load = () => {
    if (!requestId) return;
    listCancellations(requestId)
      .then(setCancels)
      .catch(() => setCancels([]));
  };
  useEffect(load, [requestId]);

  if (!request.id || request.status === "cancelled" || effectiveRequestStatus(request) === "completed") return null;

  const pending = (cancels ?? []).some((c) => c.status === "pending");
  const cancellable = !request.claimed;

  const doCancel = async () => {
    setBusy(true);
    setNote("");
    const res = await cancelOrder(requestId);
    setBusy(false);
    if (!res.ok) {
      setNote(res.error ?? "That order couldn't be cancelled just now — please try again.");
      onChanged?.();
      return;
    }
    setConfirming(false);
    onChanged?.();
  };

  const submitRequest = async () => {
    setBusy(true);
    setNote("");
    const created = await createCancellationRequest(requestId, noteText.trim());
    setBusy(false);
    if (!created.ok) {
      setNote(created.error ?? "That cancellation couldn't be requested just now — please try again.");
      return;
    }
    setNoteText("");
    setAsking(false);
    setNote(
      "Cancellation requested — the StudyHuman team is deciding." +
        (created.redactions ? " (Contact details were removed from your note.)" : ""),
    );
    load();
  };

  const date = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : "");

  return (
    <div className="mt-3">
      {cancels && cancels.length ? (
        <>
          <p className="text-sm font-semibold">Cancellation</p>
          <div className="mt-1 divide-y divide-dashed divide-border">
            {cancels.map((c) => (
              <div key={c.id} className="py-2">
                <p className="text-xs text-muted-foreground">
                  {c.status === "pending"
                    ? `Cancellation requested ${date(c.createdAt)} — the StudyHuman team is deciding.`
                    : c.status === "approved"
                      ? `Cancellation approved ${date(c.decidedAt)} — this order is cancelled.`
                      : `Cancellation declined ${date(c.decidedAt)} — your order continues as normal.`}
                </p>
                {c.note ? (
                  <p className="mt-0.5 whitespace-pre-line text-sm">{redactContacts(c.note).text}</p>
                ) : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
      {cancellable ? (
        confirming ? (
          <div className="mt-2">
            <p className="text-sm text-muted-foreground">Cancel this order? This can't be undone.</p>
            {request.paidAmount != null ? (
              <p className="mt-1 text-sm text-muted-foreground">
                You've paid for this order — our team will review the refund.
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-2">
              <Button onClick={doCancel} disabled={busy}>
                Yes, cancel this order
              </Button>
              <Button variant="outline" onClick={() => setConfirming(false)} disabled={busy}>
                Keep my order
              </Button>
            </div>
          </div>
        ) : (
          <Button className="mt-2" variant="outline" onClick={() => setConfirming(true)}>
            Cancel order
          </Button>
        )
      ) : pending ? null : asking ? (
        <div className="mt-2">
          <p className="text-sm text-muted-foreground">
            Work has started on this order, so the StudyHuman team decides on cancellations.
          </p>
          <label className="mt-2 block text-sm text-muted-foreground">
            Why are you cancelling? (optional)
            <textarea
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              rows={3}
              spellCheck
              className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
            />
          </label>
          <Button className="mt-2" onClick={submitRequest} disabled={busy}>
            Send cancellation request
          </Button>
        </div>
      ) : (
        <Button className="mt-2" variant="outline" onClick={() => setAsking(true)}>
          Request cancellation
        </Button>
      )}
      {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/* Writer-side cancellation notice (migration 015): while a
   cancellation request on the job is pending, the writer sees
   one neutral line — the decision is the team's, so there is
   nothing to act on. A decided request needs no notice: an
   approval cancels the job itself, a rejection lets it run. */
function JobCancellationNotice({ job }: { job: MyJobRecord }) {
  const [cancels, setCancels] = useState<CancellationRecord[] | null>(null);
  useEffect(() => {
    let live = true;
    listCancellations(job.id)
      .then((rows) => { if (live) setCancels(rows); })
      .catch(() => { if (live) setCancels([]); });
    return () => { live = false; };
  }, [job.id]);
  if (!cancels || !cancels.some((c) => c.status === "pending")) return null;
  return (
    <p className="mt-3 text-sm font-semibold">
      The client has asked to cancel this order — the StudyHuman team is deciding.
    </p>
  );
}

/* Writer change requests (migration 013): rows come from the
   writer view — quote and pay only; final_price is not a column
   there, so the platform fee can never reach this UI. Delivered
   changes render as dated entries under the job's instructions. */
function JobChanges({ job }: { job: MyJobRecord }) {
  const [changes, setChanges] = useState<WriterChangeRecord[] | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");

  const load = () => {
    listWriterChanges(job.id)
      .then(setChanges)
      .catch(() => setChanges([]));
  };
  useEffect(load, [job.id]);

  if (!changes || changes.length === 0) return null;

  const quote = async (c: WriterChangeRecord) => {
    const amount = Number(amounts[c.id]);
    if (!(amount > 0)) {
      setNote("Enter your price for the change first.");
      return;
    }
    const res = await quoteChange(c.id, amount);
    setNote(res.ok ? "Quote sent — it goes to review next." : res.error ?? "That didn't go through — please try again.");
    if (res.ok) load();
  };
  const decline = async (c: WriterChangeRecord) => {
    const res = await declineChange(c.id);
    setNote(res.ok ? "Change declined." : res.error ?? "That didn't go through — please try again.");
    if (res.ok) load();
  };

  return (
    <div className="mt-3">
      <p className="text-sm font-semibold">Change requests</p>
      <div className="mt-1 divide-y divide-dashed divide-border">
        {changes.map((c) => (
          <div key={c.id} className="py-2">
            {c.status === "pending_quote" ? (
              <>
                <p className="text-xs font-semibold text-muted-foreground">
                  Change requested {c.createdAt ? new Date(c.createdAt).toLocaleDateString() : ""}{job.status === "cancelled" ? "" : " — quote your price for this extra work"}
                </p>
                <p className="mt-0.5 whitespace-pre-line text-sm">{redactContacts(c.note).text}</p>
                {job.status === "cancelled" ? null : (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    placeholder="Your price ($)"
                    value={amounts[c.id] ?? ""}
                    onChange={(e) => setAmounts((p) => ({ ...p, [c.id]: e.target.value }))}
                    className="w-[150px] rounded-md border border-border bg-background px-3 py-2 text-sm"
                  />
                  <Button onClick={() => quote(c)}>Send quote</Button>
                  <Button onClick={() => decline(c)}>Decline</Button>
                </div>
                )}
              </>
            ) : c.status === "quoted" ? (
              <>
                <p className="text-xs text-muted-foreground">
                  Change requested {c.createdAt ? new Date(c.createdAt).toLocaleDateString() : ""} — your quote:{" "}
                  <b>${(c.writerQuote ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b> · waiting for review
                </p>
                <p className="mt-0.5 whitespace-pre-line text-sm">{redactContacts(c.note).text}</p>
              </>
            ) : c.status === "approved" ? (
              <>
                <p className="text-xs text-muted-foreground">
                  Change approved — waiting for the client's payment. Your pay for this change:{" "}
                  <b>${(c.writerPay ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
                </p>
                <p className="mt-0.5 whitespace-pre-line text-sm">{redactContacts(c.note).text}</p>
              </>
            ) : c.status === "paid_delivered" ? (
              <>
                <p className="text-xs font-semibold text-muted-foreground">
                  Change delivered {c.deliveredAt ? new Date(c.deliveredAt).toLocaleDateString() : ""} — your pay for this change: $
                  {(c.writerPay ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <p className="mt-0.5 whitespace-pre-line text-sm">{redactContacts(c.note).text}</p>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  {c.status === "declined_by_writer"
                    ? "You declined this change"
                    : c.status === "rejected_by_admin"
                      ? "This change wasn't approved"
                      : "The client cancelled this change"}
                </p>
                <p className="mt-0.5 whitespace-pre-line text-sm">{redactContacts(c.note).text}</p>
              </>
            )}
          </div>
        ))}
      </div>
      {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/* Expert revisions (migration 014): an open revision on a
   claimed job is work — shown prominently with the client's
   note, its files (visible immediately: they are the work,
   unlike change files), and the Deliver action. Delivering
   moves the revision to delivered and puts the job back into
   'delivered' for the client's next decision (data layer,
   migration 018). Delivered revisions stay as dated entries. */
function JobRevisions({
  job,
  helperId,
  onDelivered,
}: {
  job: MyJobRecord;
  helperId: string;
  onDelivered?: () => void;
}) {
  const [revisions, setRevisions] = useState<RevisionRecord[] | null>(null);
  const [files, setFiles] = useState<OrderFileRecord[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => {
    listRevisions(job.id)
      .then(setRevisions)
      .catch(() => setRevisions([]));
    listOrderFiles(job.id)
      .then(setFiles)
      .catch(() => setFiles([]));
  };
  useEffect(load, [job.id]);

  if (!revisions || revisions.length === 0) return null;

  const deliver = async (rv: RevisionRecord) => {
    if (busy) return;
    setBusy(rv.id);
    setNote("");
    const res = await deliverRevision(rv.id, job.id, helperId);
    setBusy(null);
    setNote(
      res.ok
        ? "Revision delivered — the client can review it now."
        : res.error ?? "That revision couldn't be delivered just now — please try again.",
    );
    if (res.ok) {
      load();
      onDelivered?.();
    }
  };

  const onDownload = async (f: OrderFileRecord) => {
    const url = await getOrderFileUrl(f.path);
    if (url) window.open(url, "_blank");
  };

  return (
    <div className="mt-3">
      <p className="text-sm font-semibold">Revisions</p>
      <div className="mt-1 divide-y divide-dashed divide-border">
        {revisions.map((rv) => {
          const rvFiles = files.filter((f) => f.revisionRequestId === rv.id);
          return (
            <div key={rv.id} className="py-2">
              {rv.status === "open" ? (
                <>
                  <p className="text-xs font-semibold text-muted-foreground">
                    Revision requested {rv.createdAt ? new Date(rv.createdAt).toLocaleDateString() : ""}{job.status === "cancelled" ? "" : " — please revise this work against the original instructions"}
                  </p>
                  <p className="mt-0.5 whitespace-pre-line text-sm">{redactContacts(rv.note).text}</p>
                  {rvFiles.length ? (
                    <div className="mt-1 divide-y divide-dashed divide-border">
                      {rvFiles.map((f) => (
                        <div key={f.id} className="flex items-start justify-between gap-3 py-1.5">
                          <div>
                            <p className="text-sm">{redactContacts(f.fileName).text}</p>
                            <p className="text-xs text-muted-foreground">
                              {job.userId && f.uploaderId === job.userId ? "From the client" : "From you"}
                              {f.needsReview ? " · Under review" : ""}
                            </p>
                            {f.fileType?.startsWith("image/") ? <OrderFileThumb path={f.path} /> : null}
                          </div>
                          <Button onClick={() => onDownload(f)}>Download</Button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {job.status === "cancelled" ? null : (
                  <>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Upload the revised files under “Files for this job” above, then deliver the revision.
                  </p>
                  <Button className="mt-2" disabled={busy === rv.id} onClick={() => deliver(rv)}>
                    {busy === rv.id ? "Delivering…" : "Deliver revision"}
                  </Button>
                  </>
                  )}
                </>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">
                    Revision delivered {rv.deliveredAt ? new Date(rv.deliveredAt).toLocaleDateString() : ""} (requested {rv.createdAt ? new Date(rv.createdAt).toLocaleDateString() : ""})
                  </p>
                  <p className="mt-0.5 whitespace-pre-line text-sm">{redactContacts(rv.note).text}</p>
                </>
              )}
            </div>
          );
        })}
      </div>
      {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/* Client acceptance (migration 018): while an order is
   delivered and awaiting review, the client either accepts the
   work (the order becomes final and the job becomes payable)
   or asks for a free revision below. If they do nothing, the
   work counts as accepted 7 days after delivery — the date is
   shown up front so the deadline is never a surprise. */
function OrderAccept({
  request,
  onChanged,
}: {
  request: MyRequestRecord;
  onChanged?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  if (!request.id) return null;
  const autoAt = autoAcceptAt(request.deliveredAt);

  const accept = async () => {
    setBusy(true);
    setNote("");
    const res = await acceptWork(request.id!);
    setBusy(false);
    if (!res.ok) {
      setNote(res.error ?? "That couldn't be accepted just now — please try again.");
      return;
    }
    setNote("Thank you — work accepted. Your order is complete.");
    onChanged?.();
  };

  return (
    <div className="mt-3">
      <p className="text-sm font-semibold">Your expert has delivered this order</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Review the delivered files above. If you're happy with the work, accept it to complete
        your order — or ask for a free revision below if it needs fixing against your original
        instructions.
        {autoAt ? ` If you don't respond, the work counts as accepted on ${autoAt.toLocaleDateString()}.` : ""}
      </p>
      <Button className="mt-2" onClick={accept} disabled={busy}>
        {busy ? "Accepting…" : "Accept work"}
      </Button>
      {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/* The visitor's real orders — deliberately separate from the
   labelled sample data above. Reads the signed-in user's own rows
   through the data layer when Supabase is configured, and the
   submissions recorded in this browser when it is not. Each order
   carries a progress tracker derived only from real data (the
   request, its verified payment, the claim, the completed status)
   via orderProgress in the data layer. */
function MyRequests() {
  const [state, setState] = useState<{ mode: DataMode; requests: MyRequestRecord[] } | null>(null);
  /* Bumped when a child block changes an order server-side
     (a revision request reopens it) so the list reloads. */
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listMyRequests()
      .then((result) => {
        if (!cancelled) setState(result);
      })
      .catch(() => {
        if (!cancelled) setState({ mode: "local", requests: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const amount = (r: MyRequestRecord) => {
    if (r.paidAmount != null)
      return `Paid $${r.paidAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (r.finalPrice != null) return `$${r.finalPrice.toLocaleString("en-US")}`;
    if (r.estimatedMin != null) return `$${r.estimatedMin.toLocaleString("en-US")}`;
    return "Confirmed before work begins";
  };

  /* "Needs your action": orders awaiting the client — delivered
     work waiting for review (past the 7-day auto-accept it
     counts as completed and leaves the strip), and orders with
     no verified payment yet. Both come straight from the loaded
     orders; each item scrolls to its order card below, where the
     Accept work / Request a revision buttons live. */
  const actionItems = (state?.requests ?? []).filter((r) => {
    const eff = effectiveRequestStatus(r);
    if (eff === "delivered") return true;
    if (eff !== "cancelled" && orderProgress(r).stage === 1) return true;
    return false;
  });

  return (
    <div className="mt-6 rounded-2xl border border-border bg-card p-6 shadow-card">
      {actionItems.length > 0 ? (
        <div className="mb-6">
          <h2 className="text-2xl">Needs your action</h2>
          <div className="mt-2 divide-y divide-border">
            {actionItems.map((r) => {
              const eff = effectiveRequestStatus(r);
              return (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <p className="text-sm font-medium">
                    {eff === "delivered"
                      ? `Your expert has delivered “${r.title}” — review the work, then accept it or request a revision.`
                      : `“${r.title}” is awaiting payment — work begins once payment is confirmed.`}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const el = document.getElementById(`order-${r.id}`);
                      if (el instanceof HTMLDetailsElement) el.open = true;
                      el?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                  >
                    {eff === "delivered" ? "Review order" : "View order"}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      <h2 className="text-2xl">My orders</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {state?.mode === "supabase"
          ? "Your requests and how each one is progressing, newest first."
          : "Requests you have submitted from this browser. (Demo mode — once the backend is connected, this list shows the orders on your account.)"}
      </p>
      {state === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : state.requests.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No orders yet — when you submit a request for help, it will appear here.
        </p>
      ) : (
        <div className="mt-4 divide-y divide-border">
          {state.requests.map((r, i) => {
            const progress = orderProgress(r);
            const labels = orderStageLabels(progress.paid, progress.delivered);
            const cancelled = r.status === "cancelled";
            const effStatus = effectiveRequestStatus(r);
            return (
              <details key={r.id ?? i} id={r.id ? `order-${r.id}` : undefined} className="py-4">
                <summary className="flex cursor-pointer flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{r.orderNo ? `SH-${r.orderNo} — ` : ""}{r.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {[r.service, r.academicLevel,
                        r.createdAt ? `Placed ${new Date(r.createdAt).toLocaleDateString()}` : "",
                        r.deadline ? `Deadline: ${r.deadline}` : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <p className="font-medium">{amount(r)}</p>
                </summary>
                {cancelled ? (
                  <div className="mt-3">
                    <span className="rounded-full border border-border px-2.5 py-0.5 text-xs font-semibold">
                      Cancelled
                    </span>
                  </div>
                ) : (
                <div className="mt-3 flex flex-wrap gap-1.5" aria-label={`Progress: ${labels[progress.stage - 1]}`}>
                  {labels.map((label, li) => {
                    const n = li + 1;
                    const done = progress.delivered
                      ? n <= 3
                      : n < progress.stage || (progress.stage === 4 && n === 4);
                    const current = progress.delivered
                      ? n === 4
                      : n === progress.stage && progress.stage !== 4;
                    return (
                      <span
                        key={label}
                        className={
                          "rounded-full border px-2.5 py-0.5 text-xs font-semibold " +
                          (done
                            ? "border-primary/40 bg-primary/10 text-foreground"
                            : current
                              ? "border-primary text-foreground"
                              : "border-border text-muted-foreground")
                        }
                      >
                        {done ? "✓ " : ""}{label}
                      </span>
                    );
                  })}
                </div>
                )}
                {r.description ? (
                  <div className="mt-3">
                    <p className="text-sm font-semibold">
                      Your instructions
                      {orderLocked(r) && !cancelled ? (
                        <span className="font-normal text-muted-foreground"> (locked — work has started)</span>
                      ) : null}
                    </p>
                    <p className="mt-1 max-h-44 overflow-auto whitespace-pre-line text-sm text-muted-foreground">
                      {r.description}
                    </p>
                  </div>
                ) : null}
                {r.id && state.mode === "supabase" ? (
                  <>
                    <OrderFiles
                      requestId={r.id}
                      ownerUserId={r.userId}
                      perspective="client"
                      canUpload={!orderLocked(r) && !cancelled}
                    />
                    {cancelled ? (
                      <p className="mt-1 text-sm text-muted-foreground">This order is cancelled.</p>
                    ) : orderLocked(r) ? (
                      <p className="mt-1 text-sm text-muted-foreground">
                        {effStatus === "completed"
                          ? "Uploads are closed because this order is complete. If the work needs fixing against your original instructions, use “Request a revision” below — revision files attach there."
                          : effStatus === "delivered"
                            ? "Uploads are closed while your order is delivered. Accept the work or request a revision below — files for a revision attach to the revision."
                            : "Uploads are closed because work has started. To add files or change anything, use “Request a change” below — adding files happens only inside a change request."}
                      </p>
                    ) : null}
                  </>
                ) : null}
                {r.id && state.mode === "supabase" && !cancelled && effStatus === "delivered" ? (
                  <OrderAccept request={r} onChanged={() => setRefreshTick((t) => t + 1)} />
                ) : null}
                {r.id && state.mode === "supabase" && !cancelled && r.status === "delivered" && effStatus === "completed" ? (
                  <p className="mt-3 text-sm text-muted-foreground">
                    Accepted — you didn't respond within 7 days of delivery, so the work counted as accepted
                    {autoAcceptAt(r.deliveredAt) ? ` on ${autoAcceptAt(r.deliveredAt)!.toLocaleDateString()}` : ""}. This order is complete.
                  </p>
                ) : null}
                {r.id && state.mode === "supabase" && !cancelled ? (
                  <OrderChanges request={r} locked={orderLocked(r)} />
                ) : null}
                {r.id && state.mode === "supabase" && !cancelled ? (
                  <OrderRevisions request={r} onChanged={() => setRefreshTick((t) => t + 1)} />
                ) : null}
                {r.id && state.mode === "supabase" ? (
                  <OrderCancellations request={r} onChanged={() => setRefreshTick((t) => t + 1)} />
                ) : null}
                {r.id && state.mode === "supabase" && r.claimedBy ? (
                  <OrderChat
                    requestId={r.id}
                    ownerUserId={r.userId}
                    helperId={r.claimedBy}
                    perspective="client"
                    attachmentsLocked={orderLocked(r)}
                    cancelled={cancelled}
                  />
                ) : null}
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* The visitor's real payments — separate from the sample data above.
   Reads the user's own rows through the data layer when Supabase is
   configured, and the payments recorded in this browser when it is
   not. Captures start as "Pending verification" and only count as
   verified after a server-side check against PayPal. */
function MyPayments() {
  const [payments, setPayments] = useState<PaymentRecord[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listMyPayments()
      .then((result) => {
        if (!cancelled) setPayments(result.payments);
      })
      .catch(() => {
        if (!cancelled) setPayments([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mt-6 rounded-2xl border border-border bg-card p-6 shadow-card">
      <h2 className="text-2xl">My payments</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Payments you have made through StudyHuman. A payment shows as pending verification
        until our team confirms it with PayPal.
      </p>
      {payments === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : payments.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No payments yet</p>
      ) : (
        <div className="mt-4 divide-y divide-border">
          {payments.map((p, i) => (
            <div key={p.id ?? i} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">
                  {p.currency} {p.amount.toFixed(2)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : ""}
                  {p.providerCaptureId ? ` · PayPal capture ${p.providerCaptureId}` : " · PayPal"}
                </p>
              </div>
              <Badge className={p.status === "verified" ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}>
                {paymentStatusLabel(p.status)}
              </Badge>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* The writers' jobs board (migration 008). A request becomes a job
   only once its payment is verified; the board (the job_board view)
   shows work fields only — never the client's name or email — and
   only to approved writers (profile role 'helper' + a verified
   helpers row). Everyone else gets the plain writers-only notice.
   Claiming assigns the job to the writer and moves it to My jobs. */
/* Messages from the team — the writer side of the team ↔
   writer chat: private threads the StudyHuman team starts
   with this writer (conversations with helper_id = the
   writer's helpers id, request_id NULL). The panel renders
   NOTHING until at least one thread exists — writers can't
   start one. Team messages are labelled "StudyHuman team";
   replies ride sendConversationMessage, so they are
   contact-redacted before they are stored. Kept separate
   from the writer's own support chat (helper_id NULL) and
   from order chats (request_id set). */
function TeamThreadsPanel() {
  const [threads, setThreads] = useState<WriterThread[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<ConversationMessage[]>([]);
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    let cancelled = false;
    listMyTeamThreads()
      .then((rows) => { if (!cancelled) setThreads(rows); })
      .catch(() => { if (!cancelled) setThreads([]); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!activeId) { setMsgs([]); return; }
    let cancelled = false;
    listConversationMessages(activeId)
      .then((rows) => { if (!cancelled) setMsgs(rows); })
      .catch(() => { if (!cancelled) setMsgs([]); });
    return () => { cancelled = true; };
  }, [activeId]);

  if (!threads || threads.length === 0) return null;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !reply.trim()) return;
    const r = redactContacts(reply);
    const ok = await sendConversationMessage(activeId, reply.trim());
    if (!ok) {
      setNote("That message didn't send — please try again.");
      return;
    }
    setNote(r.redactions > 0
      ? "Contact details were removed from your message — please keep the conversation here."
      : "");
    setReply("");
    const rows = await listConversationMessages(activeId);
    setMsgs(rows);
  };

  return (
    <>
      <h3 className="mt-6 text-lg font-semibold">Messages from the team</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Private messages between you and the StudyHuman team — separate from your
        order chats with clients.
      </p>
      <div className="mt-2 divide-y divide-border">
        {threads.map((t) => (
          <div key={t.conversationId} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium">StudyHuman team <span className="text-muted-foreground">— {t.status}</span></p>
                {t.lastMessage && (
                  <p className="mt-0.5 max-w-xl truncate text-sm text-muted-foreground">{t.lastMessage}</p>
                )}
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setActiveId(activeId === t.conversationId ? null : t.conversationId)}
              >
                {activeId === t.conversationId ? "Close chat" : "Open chat"}
              </Button>
            </div>
            {activeId === t.conversationId && (
              <div className="mt-3 rounded-xl border border-border bg-background p-4">
                <div className="space-y-2">
                  {msgs.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No messages yet.</p>
                  ) : (
                    msgs.map((m, i) => (
                      <p key={m.id ?? i} className="whitespace-pre-line text-sm">
                        <span className="font-semibold">{m.fromMe ? "You" : "StudyHuman team"}:</span>{" "}
                        {redactContacts(m.text).text}
                      </p>
                    ))
                  )}
                </div>
                <form onSubmit={send} className="mt-3 flex gap-2">
                  <input
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder="Write a message…"
                    spellCheck
                  />
                  <Button type="submit">Send</Button>
                </form>
                {note && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function JobsPanel() {
  const [helper, setHelper] = useState<ApprovedHelper | null | undefined>(undefined);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [mine, setMine] = useState<MyJobRecord[]>([]);
  const [message, setMessage] = useState("");
  const [claiming, setClaiming] = useState<string | null>(null);
  const [completing, setCompleting] = useState<string | null>(null);

  const loadLists = (helperId: string) => {
    listAvailableJobs().then(setJobs).catch(() => setJobs([]));
    listMyJobs(helperId).then(setMine).catch(() => setMine([]));
  };

  useEffect(() => {
    let cancelled = false;
    getApprovedHelper()
      .then((h) => {
        if (cancelled) return;
        setHelper(h);
        if (h) loadLists(h.helperId);
      })
      .catch(() => {
        if (!cancelled) setHelper(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onClaim = async (job: JobRecord) => {
    if (!helper || claiming) return;
    setClaiming(job.requestId);
    setMessage("");
    const result = await claimJob(job.requestId, helper.helperId);
    setClaiming(null);
    setMessage(
      result.ok
        ? "Job claimed — it's now in your list below, and work can begin."
        : result.error ?? "We couldn't claim that job just now — please try again.",
    );
    loadLists(helper.helperId);
  };

  /* Marking a job delivered (migration 018, replacing the old
     "completed" mark): only the claiming expert, only from
     in_progress — the data layer's filtered update and the
     database both enforce exactly that. Delivery starts the
     client's review: accept, revise, or auto-accept in 7 days. */
  const onDeliver = async (job: MyJobRecord) => {
    if (!helper || completing) return;
    setCompleting(job.id);
    setMessage("");
    const result = await deliverJob(job.id, helper.helperId);
    setCompleting(null);
    setMessage(
      result.ok
        ? "Job delivered — the client can review it now. It counts as accepted if they don't respond within 7 days."
        : result.error ?? "We couldn't mark that job as delivered just now — please try again.",
    );
    loadLists(helper.helperId);
  };

  const estimate = (j: JobRecord) => {
    if (j.finalPrice != null) return `$${j.finalPrice.toLocaleString("en-US")}`;
    if (j.estimatedMin != null) return `$${j.estimatedMin.toLocaleString("en-US")}`;
    return "Confirmed before work begins";
  };
  /* The writer's pay: 30% of the order — the amount the client
     actually paid. The job_board view (migration 009) provides
     helperPay from the verified payment; without it (older view,
     or a claimed job read back from requests, which never exposes
     payments to writers) fall back to 30% of the final price, else
     30% of the minimum estimate — a single figure, never a range
     (the owner's display rule). Exact figures show cents. */
  const moneyExact = (n: number) =>
    `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const pay30 = (n: number) => Math.round(n * 0.3 * 100) / 100;
  const payLine = (j: {
    helperPay?: number;
    paidAmount?: number;
    finalPrice?: number;
    estimatedMin?: number;
    estimatedMax?: number;
  }) => {
    if (j.helperPay != null) return `Your pay: ${moneyExact(j.helperPay)} (30% of the order)`;
    if (j.paidAmount != null) return `Your pay: ${moneyExact(pay30(j.paidAmount))} (30% of the order)`;
    if (j.finalPrice != null) return `Your pay: ${moneyExact(pay30(j.finalPrice))} (30% of the order)`;
    if (j.estimatedMin != null) return `Your pay: ${moneyExact(pay30(j.estimatedMin))} (30% of the order)`;
    return "";
  };
  const qtyLine = (j: JobRecord) =>
    j.participantCount
      ? `${j.participantCount} participants`
      : `${j.quantity ?? 1} ${j.quantityType ?? "pages"}`;

  return (
    <div className="mt-6 rounded-2xl border border-border bg-card p-6 shadow-card">
      <h2 className="text-2xl">Jobs for experts</h2>
      {helper === undefined ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : helper === null ? (
        <>
          <p className="mt-2 text-sm font-medium">Experts only</p>
          <p className="mt-1 text-sm text-muted-foreground">
            This area is for StudyHuman experts. If you write with us, sign in with your
            expert account and your jobs will appear here. Not an expert yet? You can
            apply from the Experts page.
          </p>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            Paid client requests waiting for an expert. A job appears here only once the
            client's payment has been verified — claiming assigns it to you.
          </p>
          {message ? <p className="mt-3 text-sm text-muted-foreground">{message}</p> : null}
          <h3 className="mt-5 text-lg font-semibold">Available jobs</h3>
          {jobs.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              No paid jobs are waiting right now — check back soon.
            </p>
          ) : (
            <div className="mt-2 divide-y divide-border">
              {jobs.map((j) => (
                <div key={j.requestId} className="flex flex-wrap items-start justify-between gap-3 py-4">
                  <div className="min-w-[220px] flex-1">
                    <p className="font-medium">{j.subject || j.service || "Request"}</p>
                    <p className="text-xs text-muted-foreground">
                      {[j.service, j.academicLevel, qtyLine(j),
                        j.deadline ? `Deadline: ${j.deadline}` : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {j.description ? (
                      <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{redactContacts(j.description).text}</p>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <p className="font-medium">{estimate(j)}</p>
                    {payLine(j) ? (
                      <p className="mt-1 text-sm font-semibold">{payLine(j)}</p>
                    ) : null}
                    <Button
                      className="mt-2"
                      disabled={claiming === j.requestId}
                      onClick={() => onClaim(j)}
                    >
                      {claiming === j.requestId ? "Claiming…" : "Claim this job"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <h3 className="mt-6 text-lg font-semibold">My jobs</h3>
          {mine.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">Jobs you claim will appear here.</p>
          ) : (
            <div className="mt-2 divide-y divide-border">
              {mine.map((j) => (
                <div key={j.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-medium">{j.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {[j.service, j.academicLevel, j.deadline ? `Deadline: ${j.deadline}` : ""]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {payLine(j) ? (
                        <p className="text-sm font-semibold">{payLine(j)}</p>
                      ) : null}
                    </div>
                    {j.status === "cancelled" ? (
                      <Badge className="bg-accent/20 text-accent-foreground">Cancelled</Badge>
                    ) : effectiveRequestStatus(j) === "completed" ? (
                      <div className="text-right">
                        <Badge className="bg-accent/20 text-accent-foreground">Completed</Badge>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {j.acceptedAt
                            ? `Accepted by the client ${new Date(j.acceptedAt).toLocaleDateString()} — payable in the next payout run`
                            : j.status === "completed" && j.deliveredAt
                              ? `Auto-accepted ${autoAcceptAt(j.deliveredAt)?.toLocaleDateString() ?? ""} — payable in the next payout run`
                              : "Completed"}
                        </p>
                      </div>
                    ) : j.status === "delivered" ? (
                      <div className="text-right">
                        <Badge className="bg-accent/20 text-accent-foreground">Delivered — awaiting client review</Badge>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {autoAcceptAt(j.deliveredAt)
                            ? `Counts as accepted on ${autoAcceptAt(j.deliveredAt)!.toLocaleDateString()} if the client doesn't respond`
                            : "Delivered — the client is reviewing it"}
                        </p>
                      </div>
                    ) : (
                      <div className="text-right">
                        <Badge className="bg-accent/20 text-accent-foreground">
                          {requestStatusLabel(j.status)}
                        </Badge>
                        <div>
                          <Button
                            className="mt-2"
                            disabled={completing === j.id}
                            onClick={() => onDeliver(j)}
                          >
                            {completing === j.id ? "Delivering…" : "Mark as delivered"}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                  {j.description ? (
                    <div className="mt-2">
                      <p className="text-sm font-semibold">Instructions</p>
                      <p className="mt-1 max-h-44 overflow-auto whitespace-pre-line text-sm text-muted-foreground">
                        {redactContacts(j.description).text}
                      </p>
                    </div>
                  ) : null}
                  <OrderFiles
                    requestId={j.id}
                    ownerUserId={j.userId}
                    perspective="writer"
                    canUpload={j.status === "in_progress"}
                  />
                  <JobCancellationNotice job={j} />
                  <JobRevisions
                    job={j}
                    helperId={helper.helperId}
                    onDelivered={() => loadLists(helper.helperId)}
                  />
                  <JobChanges job={j} />
                  <OrderChat
                    requestId={j.id}
                    ownerUserId={j.userId}
                    perspective="writer"
                    cancelled={j.status === "cancelled"}
                  />
                </div>
              ))}
            </div>
          )}
          <TeamThreadsPanel />
          <ExpertUpdatesPanel />
          <ExpertPayPanel />
        </>
      )}
    </div>
  );
}

/* The expert's Updates feed (migration 019): everything that
   happened on their jobs — revision requests, change quotes and
   payments, cancellation requests and decisions, team messages,
   payout releases. Rows are written by the database; opening
   the feed marks them read. */
function ExpertUpdatesPanel() {
  const [items, setItems] = useState<ExpertNotification[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listMyNotifications()
      .then((rows) => {
        if (cancelled) return;
        setItems(rows);
        if (rows.some((n) => !n.readAt)) void markMyNotificationsRead();
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (items === null || items.length === 0) return null;
  return (
    <>
      <h3 className="mt-6 text-lg font-semibold">Updates</h3>
      <div className="mt-2 divide-y divide-border">
        {items.map((n) => (
          <div key={n.id} className="py-2">
            <p className={"text-sm " + (n.readAt ? "text-muted-foreground" : "font-medium")}>
              {n.body}
            </p>
            <p className="text-xs text-muted-foreground">
              {n.createdAt ? new Date(n.createdAt).toLocaleString() : ""}
            </p>
          </div>
        ))}
      </div>
    </>
  );
}

/* "Your pay" (migration 020): what is currently payable
   (accepted work the owner hasn't released yet), when the next
   payout run is scheduled, and what has already been paid out.
   Payouts run every two weeks from the 18 Dec 2026 anchor; the
   release itself is manual from the admin panel. */
function ExpertPayPanel() {
  const [payable, setPayable] = useState<PayableJob[] | null>(null);
  const [payouts, setPayouts] = useState<PayoutRecord[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listMyPayableJobs().then((rows) => { if (!cancelled) setPayable(rows); }).catch(() => { if (!cancelled) setPayable([]); });
    listMyPayouts().then((rows) => { if (!cancelled) setPayouts(rows); }).catch(() => { if (!cancelled) setPayouts([]); });
    return () => { cancelled = true; };
  }, []);

  if (payable === null || payouts === null) return null;
  const money = (n: number) =>
    `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const total = payable.reduce((s, p) => s + p.amount, 0);
  return (
    <>
      <h3 className="mt-6 text-lg font-semibold">Your pay</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Experts are paid every two weeks, for work the client has accepted.
        Next payout: {nextPayoutDate().toLocaleDateString()}.
      </p>
      <p className="mt-2 text-sm">
        {payable.length
          ? <>Currently payable: <strong>{money(total)}</strong> across {payable.length} item{payable.length === 1 ? "" : "s"}.</>
          : "Nothing payable right now — accepted work will show here until the next payout run."}
      </p>
      {payouts.length ? (
        <div className="mt-2 divide-y divide-border">
          {payouts.map((p) => (
            <p key={p.id} className="py-1.5 text-sm">
              {p.releasedAt ? new Date(p.releasedAt).toLocaleDateString() : ""} — {money(p.totalAmount)} paid out
            </p>
          ))}
        </div>
      ) : null}
    </>
  );
}
