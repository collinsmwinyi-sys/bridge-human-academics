import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PageShell } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Users, FileText, ClipboardList, CreditCard, AlertTriangle, CheckCircle2, Settings, TrendingUp, MessageCircle, Send, LogOut } from "lucide-react";
import { useCallback, useEffect, useState, type ComponentType } from "react";
import { getCurrentUser, onCurrentUserChange, signOutUser, type CurrentUser } from "@/lib/data";
import { listAllChanges, adminDecideChange, type AdminChangeRecord } from "@/lib/data";
import {
  listPendingCancellations, adminDecideCancellation, listCancelledPaidOrders,
  type AdminCancellationRecord, type CancelledPaidOrder,
} from "@/lib/data";
import {
  listSupportConversationsAdmin,
  listSupportMessages,
  sendSupportChatMessage,
  type SupportConversationAdmin,
  type SupportMessage,
} from "@/lib/data";
import {
  getMyProfileRole,
  getMyUserId,
  listTeamMembers,
  addStaffByEmail,
  removeStaffMember,
  listWriterApplications,
  approveWriter,
  findOrCreateWriterThread,
  listWriterThreads,
  notifyExpertEvent,
  listAllPayableJobs,
  listAllPayouts,
  releasePayout,
  type ProfileRole,
  type TeamMember,
  type WriterApplication,
  type WriterThread,
  type PayableJob,
  type PayoutRecord,
} from "@/lib/data";

export const Route = createFileRoute("/admin")({
  head: () => ({ meta: [{ title: "Admin dashboard — StudyHuman" }] }),
  component: Admin,
});

type Msg = { id: string; from: "user" | "agent" | "system"; text: string; at: number };
type ChatState = {
  name: string;
  email: string;
  phone: string;
  startedAt: number;
  status: "active" | "waiting" | "resolved" | "closed";
  messages: Msg[];
  agentTypingAt?: number;
};
const ADMIN_KEY = "studyhuman_live_chats_admin_v1";

/* Change requests (migration 013) — the real-data section of
   this page: the admin sees all three figures (writer quote,
   writer pay, final client price), may reduce the writer's pay,
   then sets the final price (writer pay + platform fee) and
   approves, or rejects. RLS restricts these reads/writes to
   admins; anyone else simply sees an empty list. */
function ChangeRequestsAdmin() {
  const [changes, setChanges] = useState<AdminChangeRecord[] | null>(null);
  const [pay, setPay] = useState<Record<string, string>>({});
  const [fin, setFin] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");

  const load = () => {
    listAllChanges()
      .then((rows) => {
        setChanges(rows);
        setPay((p) => {
          const next = { ...p };
          rows.forEach((c) => {
            if (next[c.id] == null && c.writerQuote != null) next[c.id] = String(c.writerQuote);
          });
          return next;
        });
        setFin((p) => {
          const next = { ...p };
          rows.forEach((c) => {
            if (next[c.id] == null && c.writerQuote != null) next[c.id] = String(c.writerQuote);
          });
          return next;
        });
      })
      .catch(() => setChanges([]));
  };
  useEffect(load, []);

  const money = (n?: number) => (n == null ? "—" : `$${n.toFixed(2)}`);

  const decide = async (c: AdminChangeRecord, approve: boolean) => {
    const res = await adminDecideChange(
      c.id,
      approve
        ? { approve: true, writerPay: Number(pay[c.id]), finalPrice: Number(fin[c.id]) }
        : { approve: false },
    );
    setNote(
      res.ok
        ? approve
          ? "Approved — the client now sees the final price."
          : "Change request rejected."
        : res.error ?? "That didn't save — please try again.",
    );
    if (res.ok) load();
  };

  return (
    <div className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-card">
      <h2 className="text-2xl">Change requests</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Priced scope changes on orders where work has started. You may reduce the expert's pay,
        then add the platform fee on top — the client pays the final price; the expert only ever
        sees their own pay. The change reaches the expert when the client's payment verifies.
      </p>
      {changes === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : changes.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No change requests yet.</p>
      ) : (
        <div className="mt-4 divide-y divide-border">
          {changes.map((c) => (
            <div key={c.id} className="py-4">
              <p className="font-medium">
                {c.subject ?? "Order"} <span className="text-muted-foreground">— {c.status.replace(/_/g, " ")}</span>
              </p>
              <p className="mt-1 whitespace-pre-line text-sm">{c.note}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Expert quoted: {money(c.writerQuote)} · Expert pay: {money(c.writerPay)} · Client price: {money(c.finalPrice)}
              </p>
              {c.status === "quoted" ? (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="text-sm text-muted-foreground">
                    Expert pay ($)
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      className="mt-1 w-[140px]"
                      value={pay[c.id] ?? ""}
                      onChange={(e) => setPay((p) => ({ ...p, [c.id]: e.target.value }))}
                    />
                  </label>
                  <label className="text-sm text-muted-foreground">
                    Final client price ($)
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      className="mt-1 w-[160px]"
                      value={fin[c.id] ?? ""}
                      onChange={(e) => setFin((p) => ({ ...p, [c.id]: e.target.value }))}
                    />
                  </label>
                  <Button onClick={() => decide(c, true)}>Approve</Button>
                  <Button variant="outline" onClick={() => decide(c, false)}>
                    Reject
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {note ? <p className="mt-2 text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/* Cancellations (migration 015) — the team side of the
   owner's rule: clients cancel unclaimed orders themselves;
   once work has started they can only ask, and the pending
   requests land here. Approving performs the one update on the
   request row — the database cancels the order. Below, the
   read-only cancelled-paid list is the refund checklist:
   refunds are manual (PayPal), never automatic, and no refund
   amount or timing is promised to clients. The list reads the
   cancelled_paid_orders view (migration 017) — the payments
   table stays owner-only; the view is the team's one window
   onto it, for owner and staff alike. */
function CancellationsAdmin() {
  const [pending, setPending] = useState<AdminCancellationRecord[] | null>(null);
  const [paidCancelled, setPaidCancelled] = useState<CancelledPaidOrder[] | null>(null);
  const [note, setNote] = useState("");

  const load = () => {
    listPendingCancellations()
      .then(setPending)
      .catch(() => setPending([]));
    listCancelledPaidOrders()
      .then(setPaidCancelled)
      .catch(() => setPaidCancelled([]));
  };
  useEffect(load, []);

  const decide = async (c: AdminCancellationRecord, approve: boolean) => {
    const res = await adminDecideCancellation(c.id, approve);
    setNote(
      res.ok
        ? approve
          ? "Cancellation approved — the order is cancelled."
          : "Cancellation rejected — the order continues."
        : res.error ?? "That didn't save — please try again.",
    );
    if (res.ok) load();
  };

  const money = (n: number) =>
    `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-card">
      <h2 className="text-2xl">Cancellations</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Cancellation requests on orders where work has started — the client asked, and the
        decision is yours. Approving cancels the order. Paid cancellations are refunded
        manually from PayPal; nothing here refunds automatically.
      </p>
      {pending === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : pending.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No cancellation requests waiting.</p>
      ) : (
        <div className="mt-4 divide-y divide-border">
          {pending.map((c) => (
            <div key={c.id} className="py-4">
              <p className="font-medium">
                {c.subject ?? "Order"} <span className="text-muted-foreground">— cancellation requested</span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Order reference: {c.requestId}
                {c.createdAt ? ` · Requested ${new Date(c.createdAt).toLocaleDateString()}` : ""}
              </p>
              {c.note ? <p className="mt-1 whitespace-pre-line text-sm">{c.note}</p> : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <Button onClick={() => decide(c, true)}>Approve cancellation</Button>
                <Button variant="outline" onClick={() => decide(c, false)}>
                  Reject
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      <h3 className="mt-6 text-lg font-semibold">Cancelled paid orders — check refunds</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Orders cancelled after a verified payment. Check each against PayPal and refund
        manually where it's due.
      </p>
      {paidCancelled === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : paidCancelled.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No cancelled orders with a verified payment.</p>
      ) : (
        <div className="mt-4 divide-y divide-border">
          {paidCancelled.map((r) => (
            <div key={r.id} className="py-3">
              <p className="font-medium">
                {r.subject ?? "Order"} <span className="text-muted-foreground">— cancelled</span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Order reference: {r.id} · Paid {money(r.paidAmount)}
                {r.paidAt ? ` on ${new Date(r.paidAt).toLocaleDateString()}` : ""}
              </p>
            </div>
          ))}
        </div>
      )}
      {note ? <p className="mt-2 text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/* Expert payouts (migration 020) — money OUT, so the release is
   the owner's alone (release_payout itself refuses everyone
   else; staff see the run sheet and the history but no Release
   button, exactly like refunds). The payable rows come from the
   database's expert_payable_jobs view: accepted work only
   (explicitly or by the 7-day auto-accept), nothing cancelled,
   nothing with an open revision, nothing already paid — and
   delivered change work rides along as its own rows. Releasing
   is atomic and exactly-once: a second release finds nothing
   payable. */
function PayoutsAdmin({ role }: { role: ProfileRole | null }) {
  const [payable, setPayable] = useState<PayableJob[] | null>(null);
  const [history, setHistory] = useState<PayoutRecord[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    listAllPayableJobs().then(setPayable).catch(() => setPayable([]));
    listAllPayouts().then(setHistory).catch(() => setHistory([]));
    listWriterApplications()
      .then(({ approved }) => {
        const m = new Map<string, string>();
        for (const a of approved) m.set(a.helperId, a.profileName || a.displayName || a.profileEmail || a.helperId);
        setNames(m);
      })
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  const money = (n: number) =>
    `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const groups = new Map<string, { total: number; count: number }>();
  for (const p of payable ?? []) {
    const g = groups.get(p.helperId) ?? { total: 0, count: 0 };
    g.total += p.amount;
    g.count += 1;
    groups.set(p.helperId, g);
  }

  const release = async (helperId: string) => {
    if (busy) return;
    setBusy(helperId);
    setNote("");
    const res = await releasePayout(helperId);
    setBusy(null);
    setNote(
      res.ok
        ? `Released ${money(res.totalAmount ?? 0)} to ${names.get(helperId) ?? "the expert"} (${res.itemsCount ?? 0} item${res.itemsCount === 1 ? "" : "s"}).`
        : res.error ?? "That release didn't go through — please try again.",
    );
    load();
  };

  return (
    <div className="mt-6 rounded-2xl border border-border bg-card p-6 shadow-card">
      <h2 className="text-2xl">Payouts</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Experts are paid every two weeks, for work the client has accepted. Releasing pays out
        everything currently payable for that expert — each job and delivered change is paid
        exactly once.
      </p>
      {payable === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : groups.size === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">Nothing is payable right now.</p>
      ) : (
        <div className="mt-4 divide-y divide-border">
          {[...groups.entries()].map(([helperId, g]) => (
            <div key={helperId} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">{names.get(helperId) ?? helperId}</p>
                <p className="text-xs text-muted-foreground">
                  {g.count} payable item{g.count === 1 ? "" : "s"} — {money(g.total)}
                </p>
              </div>
              {role === "admin" ? (
                <Button disabled={busy === helperId} onClick={() => release(helperId)}>
                  {busy === helperId ? "Releasing…" : `Release ${money(g.total)}`}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {role !== "admin" ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Only the owner can release payouts.
        </p>
      ) : null}
      {history && history.length ? (
        <>
          <h3 className="mt-5 text-lg font-semibold">Payout history</h3>
          <div className="mt-2 divide-y divide-border">
            {history.map((p) => (
              <p key={p.id} className="py-2 text-sm">
                {names.get(p.helperId) ?? p.helperId} — {money(p.totalAmount)}
                {p.releasedAt ? ` · ${new Date(p.releasedAt).toLocaleDateString()}` : ""}
              </p>
            ))}
          </div>
        </>
      ) : null}
      {note ? <p className="mt-2 text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/* Homepage support chats — the real backend conversations from
   the "Chat with us" widget: conversations with request_id and
   helper_id both NULL, labelled as homepage/support chats and kept
   distinct from order chats (which live on the orders themselves).
   Replies are sent as the StudyHuman team; the visitor never sees
   a staff member's name or email. RLS restricts these reads and
   writes to admins; anyone else sees an empty list. */
function SupportChatsAdmin() {
  const [convs, setConvs] = useState<SupportConversationAdmin[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<SupportMessage[]>([]);
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(() => {
    listSupportConversationsAdmin()
      .then(setConvs)
      .catch(() => setConvs([]));
  }, []);
  useEffect(load, [load]);

  const active = convs?.find((c) => c.id === activeId) ?? null;

  useEffect(() => {
    if (!activeId) { setMsgs([]); return; }
    let cancelled = false;
    listSupportMessages(activeId)
      .then((rows) => { if (!cancelled) setMsgs(rows); })
      .catch(() => { if (!cancelled) setMsgs([]); });
    return () => { cancelled = true; };
  }, [activeId]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !reply.trim()) return;
    const res = await sendSupportChatMessage(activeId, reply.trim());
    if (!res.ok) {
      setNote("That reply didn't send — please try again.");
      return;
    }
    setNote(res.redactions > 0
      ? "Sent — contact details were removed from your reply."
      : "");
    setReply("");
    const rows = await listSupportMessages(activeId);
    setMsgs(rows);
    load();
  };

  return (
    <div className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-center gap-2">
        <MessageCircle className="h-5 w-5 text-primary" />
        <h2 className="text-2xl">Homepage support chats</h2>
        {convs && (
          <Badge className="bg-primary/10 text-primary">{convs.length} conversation{convs.length === 1 ? "" : "s"}</Badge>
        )}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Chats started from the homepage “Chat with us” button — separate from order chats.
        You reply as the StudyHuman team; your name and email are never shown to the visitor.
      </p>
      {convs === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : convs.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No support chats yet. When a signed-in visitor chats with us from the homepage, it will appear here.</p>
      ) : (
        <div className="mt-5 grid gap-4 lg:grid-cols-[320px_1fr]">
          <div className="max-h-[480px] overflow-y-auto rounded-xl border border-border bg-surface/40 p-2">
            {convs.map((c) => (
              <button
                key={c.id}
                onClick={() => setActiveId(c.id)}
                className={`mb-1 block w-full rounded-lg p-3 text-left transition-colors ${activeId === c.id ? "bg-card shadow-soft" : "hover:bg-card/60"}`}
              >
                <div className="flex items-center justify-between">
                  <p className="font-medium">{c.studentLabel}</p>
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">Homepage support chat</span>
                </div>
                {c.lastMessage && <p className="mt-1 truncate text-xs text-muted-foreground">{c.lastMessage}</p>}
                {c.updatedAt && (
                  <p className="mt-1 text-[11px] text-muted-foreground">{new Date(c.updatedAt).toLocaleString()}</p>
                )}
              </button>
            ))}
          </div>
          <div className="flex h-[480px] flex-col rounded-xl border border-border bg-background">
            {!active ? (
              <div className="grid flex-1 place-items-center text-sm text-muted-foreground">Select a chat to view the conversation.</div>
            ) : (
              <>
                <div className="flex-1 space-y-3 overflow-y-auto p-4">
                  {msgs.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No messages in this conversation yet.</p>
                  ) : (
                    msgs.map((m, i) => {
                      const fromStudent = m.senderId === active.studentId;
                      return (
                        <div key={m.id ?? i} className={`flex ${fromStudent ? "justify-start" : "justify-end"}`}>
                          <div className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm shadow-soft ${fromStudent ? "border border-border bg-card" : "gradient-hero text-primary-foreground"}`}>
                            <p className={`mb-0.5 text-[10px] font-semibold ${fromStudent ? "text-muted-foreground" : "text-primary-foreground/70"}`}>
                              {fromStudent ? active.studentLabel : "StudyHuman team"}
                            </p>
                            <p className="whitespace-pre-wrap">{m.text}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
                <form onSubmit={send} className="border-t border-border p-3">
                  <div className="flex gap-2">
                    <Input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply as the StudyHuman team..." spellCheck />
                    <Button type="submit" className="gradient-hero text-primary-foreground"><Send className="h-4 w-4" /></Button>
                  </div>
                  {note && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* One team ↔ writer thread, opened from the Writers card or
   the Writer chats group: full history (the writer's messages
   under their name, everything else as "StudyHuman team") and
   a reply box. Sends ride sendSupportChatMessage, so they are
   contact-redacted before they are stored, exactly like
   support-chat replies. */
function WriterThreadView({ thread }: { thread: WriterThread }) {
  const [msgs, setMsgs] = useState<SupportMessage[]>([]);
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");

  const loadMsgs = useCallback(() => {
    listSupportMessages(thread.conversationId)
      .then(setMsgs)
      .catch(() => setMsgs([]));
  }, [thread.conversationId]);
  useEffect(loadMsgs, [loadMsgs]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) return;
    const res = await sendSupportChatMessage(thread.conversationId, reply.trim());
    if (!res.ok) {
      setNote("That message didn't send — please try again.");
      return;
    }
    /* The expert's Updates feed gets a row from the database
       trigger; the email fires only for a thread's FIRST team
       message (the function counts server-side) — fired here on
       every send, de-duped there. */
    notifyExpertEvent({ kind: "team_message", conversation_id: thread.conversationId });
    setNote(res.redactions > 0
      ? "Sent — contact details were removed from your message."
      : `Message sent to ${thread.writerLabel}.`);
    setReply("");
    loadMsgs();
  };

  return (
    <div className="mt-4 rounded-xl border border-border bg-background p-4">
      <p className="text-sm text-muted-foreground">
        Team chat with {thread.writerLabel} — the writer sees your messages as from
        the StudyHuman team.
      </p>
      <div className="mt-3 space-y-2">
        {msgs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No messages yet — say hello.</p>
        ) : (
          msgs.map((m, i) => {
            const fromWriter = m.senderId === thread.writerProfileId;
            return (
              <p key={m.id ?? i} className="whitespace-pre-line text-sm">
                <span className="font-semibold">
                  {fromWriter ? thread.writerLabel : "StudyHuman team"}:
                </span>{" "}
                {m.text}
              </p>
            );
          })
        )}
      </div>
      <form onSubmit={send} className="mt-3 flex gap-2">
        <Input
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          placeholder={`Message ${thread.writerLabel} as the StudyHuman team…`}
          spellCheck
        />
        <Button type="submit" className="gradient-hero text-primary-foreground">
          <Send className="h-4 w-4" />
        </Button>
      </form>
      {note && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/* Writer chats — existing team ↔ writer threads, grouped with
   the support chats so a writer's reply is findable without
   going through the Writers card. Threads are started from the
   Writers card (Message button); this group only lists ones
   that already exist. Kept distinct from homepage support
   chats above: these rows have helper_id set and request_id
   NULL, and clients never see them. */
function WriterChatsAdmin() {
  const [threads, setThreads] = useState<WriterThread[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const load = useCallback(() => {
    listWriterThreads()
      .then(setThreads)
      .catch(() => setThreads([]));
  }, []);
  useEffect(load, [load]);

  const active = threads?.find((t) => t.conversationId === activeId) ?? null;

  return (
    <div className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-center gap-2">
        <MessageCircle className="h-5 w-5 text-primary" />
        <h2 className="text-2xl">Expert chats</h2>
        {threads && (
          <Badge className="bg-primary/10 text-primary">{threads.length} thread{threads.length === 1 ? "" : "s"}</Badge>
        )}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Private threads between the team and individual experts — started with the
        Message button in the Experts card. The expert sees your messages as from
        the StudyHuman team; clients never see these threads.
      </p>
      {threads === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : threads.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No expert chats yet — start one from the Experts card.</p>
      ) : (
        <>
          <div className="mt-4 divide-y divide-border">
            {threads.map((t) => (
              <div key={t.conversationId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">{t.writerLabel} <span className="text-muted-foreground">— {t.status}</span></p>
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
            ))}
          </div>
          {active ? <WriterThreadView key={active.conversationId} thread={active} /> : null}
        </>
      )}
    </div>
  );
}

/* Team management (migration 017) — OWNER ONLY. The owner adds
   staff by email (the person must already have a StudyHuman
   account); staff can run everything else in this panel but
   never see this section, and the database refuses staff role
   changes regardless of what any UI shows. Guardrails: you
   can't remove yourself, admins aren't removed here, and the
   last admin can't be removed. */
function TeamAdmin() {
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [myId, setMyId] = useState<string | null>(null);

  const load = useCallback(() => {
    listTeamMembers().then(setMembers).catch(() => setMembers([]));
    getMyUserId().then(setMyId).catch(() => setMyId(null));
  }, []);
  useEffect(load, [load]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await addStaffByEmail(email);
    setNote(res.ok ? `${email.trim().toLowerCase()} is now staff.` : res.error ?? "That didn't save — please try again.");
    if (res.ok) { setEmail(""); load(); }
  };

  const remove = async (m: TeamMember) => {
    const admins = (members ?? []).filter((x) => x.role === "admin").length;
    const res = await removeStaffMember(m, myId, admins);
    setNote(res.ok ? `${m.email ?? "That person"} is no longer staff.` : res.error ?? "That didn't save — please try again.");
    if (res.ok) load();
  };

  return (
    <div className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-card">
      <h2 className="text-2xl">Team</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Owner only. Staff can do everything in this panel except team management, site
        prices and payment settings. A staff member must already have a StudyHuman
        account — ask them to sign up on the website first, then add them by email.
      </p>
      {members === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : members.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No team members yet.</p>
      ) : (
        <div className="mt-4 divide-y divide-border">
          {members.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <p className="font-medium">
                {m.fullName || m.email || "Team member"}
                <span className="text-muted-foreground"> — {m.email} · {m.role}</span>
              </p>
              {m.role === "staff" ? (
                <Button size="sm" variant="outline" onClick={() => remove(m)}>
                  Remove staff
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}
      <form onSubmit={add} className="mt-4 flex flex-wrap items-end gap-2">
        <label className="text-sm text-muted-foreground">
          Add staff by email
          <Input
            type="email"
            className="mt-1 w-[260px]"
            placeholder="teammate@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <Button type="submit">Add staff</Button>
        <Button type="button" variant="outline" onClick={load}>
          Refresh
        </Button>
      </form>
      {note ? <p className="mt-2 text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/* Writer approval (migration 017) — OPERATIONS, so the whole
   team (owner + staff) sees this card, unlike Team above.
   Approving does both halves of approval: the helpers row is
   verified AND the profile role becomes 'helper' (only the
   first half runs when the role is already 'helper'). Approval
   is one-way here — no un-approve in this build. */
function WritersAdmin() {
  const [pending, setPending] = useState<WriterApplication[] | null>(null);
  const [approved, setApproved] = useState<WriterApplication[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [thread, setThread] = useState<WriterThread | null>(null);

  const openChat = async (app: WriterApplication) => {
    setBusy(app.helperId);
    const res = await findOrCreateWriterThread(app);
    setBusy(null);
    if (!res.ok || !res.conversationId) {
      setMsg(res.error ?? "That chat couldn't be opened — please try again.");
      return;
    }
    setMsg("");
    setThread({
      conversationId: res.conversationId,
      helperId: app.helperId,
      writerProfileId: app.profileId ?? "",
      writerLabel: nameOf(app),
      status: "open",
    });
  };

  const load = useCallback(() => {
    listWriterApplications()
      .then(({ pending, approved }) => { setPending(pending); setApproved(approved); })
      .catch(() => setPending([]));
  }, []);
  useEffect(load, [load]);

  const approve = async (app: WriterApplication) => {
    setBusy(app.helperId);
    setNotes((n) => ({ ...n, [app.helperId]: "Approving…" }));
    const res = await approveWriter(app);
    setBusy(null);
    if (res.ok) {
      setMsg(`${app.profileName || app.displayName || "Expert"} is now an approved expert — they can see and claim paid jobs.`);
      load();
    } else {
      setNotes((n) => ({
        ...n,
        [app.helperId]: res.error ?? "That approval didn't save — please try again.",
      }));
    }
  };

  const nameOf = (a: WriterApplication) => a.profileName || a.displayName || a.profileEmail || "Expert";
  const detailBits = (a: WriterApplication) =>
    [
      a.title,
      a.specialties.length ? `Specialties: ${a.specialties.join(", ")}` : null,
      a.expertiseTags.length ? `Tags: ${a.expertiseTags.join(", ")}` : null,
      a.hourlyRate != null ? `Rate: $${a.hourlyRate.toFixed(2)}/hr` : null,
      a.responseTime ? `Responds: ${a.responseTime}` : null,
      a.createdAt ? `Applied: ${a.createdAt.slice(0, 10)}` : null,
    ].filter(Boolean) as string[];

  return (
    <div className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-card">
      <h2 className="text-2xl">Experts</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Expert applications and approvals — an operations job for the whole team, not
        owner-only. Approving an expert does both halves of approval: their expert profile
        is marked verified <b>and</b> their account is given the expert role, so they can see
        and claim paid jobs. If they already have the expert role, only the verification
        half runs.
      </p>
      <h3 className="mt-5 font-semibold">Waiting for approval</h3>
      {pending === null ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
      ) : pending.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No expert applications waiting.</p>
      ) : (
        <div className="mt-2 divide-y divide-border">
          {pending.map((a) => (
            <div key={a.helperId} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-medium">
                  {nameOf(a)}
                  {a.profileEmail ? (
                    <span className="text-muted-foreground"> — {a.profileEmail}</span>
                  ) : null}
                </p>
                {a.profileMissing ? null : (
                  <Button
                    size="sm"
                    disabled={busy === a.helperId}
                    onClick={() => approve(a)}
                  >
                    Approve expert
                  </Button>
                )}
              </div>
              {detailBits(a).length ? (
                <p className="mt-1 text-sm text-muted-foreground">{detailBits(a).join(" · ")}</p>
              ) : null}
              {a.bio ? <p className="mt-1 whitespace-pre-line text-sm">{a.bio}</p> : null}
              {a.profileMissing ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  Account missing — this application has no StudyHuman account attached, so
                  it can't be approved here.
                </p>
              ) : null}
              {notes[a.helperId] ? (
                <p className="mt-1 text-sm text-muted-foreground">{notes[a.helperId]}</p>
              ) : null}
            </div>
          ))}
        </div>
      )}
      <h3 className="mt-6 font-semibold">Approved experts</h3>
      {approved.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No approved experts yet.</p>
      ) : (
        <div className="mt-2 divide-y divide-border">
          {approved.map((a) => (
            <div key={a.helperId} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-medium">
                  {nameOf(a)}
                  {a.profileEmail ? (
                    <span className="text-muted-foreground"> — {a.profileEmail}</span>
                  ) : a.profileMissing ? (
                    <span className="text-muted-foreground"> — account missing</span>
                  ) : null}
                </p>
                {a.profileMissing ? null : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy === a.helperId}
                    onClick={() => openChat(a)}
                  >
                    Message
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {thread ? (
        <WriterThreadView
          key={thread.conversationId}
          thread={thread}
        />
      ) : null}
      <div className="mt-4">
        <Button type="button" variant="outline" onClick={load}>
          Refresh
        </Button>
      </div>
      {msg ? <p className="mt-2 text-sm text-muted-foreground">{msg}</p> : null}
    </div>
  );
}

function Admin() {
  const stats = [
    { icon: Users, k: "Total users", v: "12,480" },
    { icon: ClipboardList, k: "Student requests", v: "1,236" },
    { icon: FileText, k: "Expert applications", v: "84" },
    { icon: TrendingUp, k: "Survey requests", v: "172" },
    { icon: CreditCard, k: "Payments processed", v: "$48,300" },
    { icon: AlertTriangle, k: "Open disputes", v: "3" },
    { icon: CheckCircle2, k: "Completed projects", v: "4,902" },
    { icon: Settings, k: "Categories", v: "32" },
  ];
  const [applicants, setApplicants] = useState<{ name: string; area: string; country: string; status?: string }[]>([
    { name: "Dr. Mei Tan", area: "Statistics · PhD", country: "Singapore" },
    { name: "Carlos Rivera", area: "Sociology · MA", country: "Mexico" },
    { name: "Aisha Bello", area: "English Editing · MSc", country: "Nigeria" },
  ]);

  const [chats, setChats] = useState<ChatState[]>([]);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [reply, setReply] = useState("");
  const [search, setSearch] = useState("");
  const [user, setUser] = useState<CurrentUser | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    let alive = true;
    getCurrentUser().then((u) => {
      if (alive) setUser(u);
    });
    const unsubscribe = onCurrentUserChange(setUser);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  const onSignOut = async () => {
    await signOutUser();
    setUser(null);
    navigate({ to: "/" });
  };

  /* Team-role gate (migration 017): the panel opens only for
     profile role 'admin' (owner) or 'staff'. The owner alone
     sees the Team section; anything else gets the team-only
     blocked state with no data. RLS enforces the same line in
     the database — this gating is the panel keeping up. */
  const [role, setRole] = useState<ProfileRole | null>(null);
  const [roleLoaded, setRoleLoaded] = useState(false);
  useEffect(() => {
    if (!user) { setRole(null); setRoleLoaded(false); return; }
    let alive = true;
    getMyProfileRole()
      .then((r) => { if (alive) { setRole(r); setRoleLoaded(true); } })
      .catch(() => { if (alive) { setRole(null); setRoleLoaded(true); } });
    return () => { alive = false; };
  }, [user]);
  const isTeam = role === "admin" || role === "staff";

  useEffect(() => {
    const load = () => {
      try {
        const raw = localStorage.getItem(ADMIN_KEY);
        setChats(raw ? JSON.parse(raw) : []);
      } catch {}
    };
    load();
    const i = setInterval(load, 2000);
    return () => clearInterval(i);
  }, []);

  const filtered = chats.filter((c) => {
    const q = search.toLowerCase();
    return !q || c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q) || c.messages.some((m) => m.text.toLowerCase().includes(q));
  });
  const active = activeIdx !== null ? filtered[activeIdx] : null;

  const update = (next: ChatState) => {
    const all = [...chats];
    const idx = all.findIndex((c) => c.email === next.email && c.startedAt === next.startedAt);
    if (idx >= 0) all[idx] = next;
    setChats(all);
    localStorage.setItem(ADMIN_KEY, JSON.stringify(all));
  };

  const sendReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || !reply.trim()) return;
    const m: Msg = { id: crypto.randomUUID(), from: "agent", at: Date.now(), text: reply.trim() };
    update({ ...active, messages: [...active.messages, m], status: "active", agentTypingAt: undefined });
    setReply("");
  };

  // Broadcast "agent is typing" while the human is composing.
  useEffect(() => {
    if (!active) return;
    if (!reply) {
      if (active.agentTypingAt) update({ ...active, agentTypingAt: undefined });
      return;
    }
    update({ ...active, agentTypingAt: Date.now() });
    const t = setInterval(() => {
      // Heartbeat so the user widget keeps the indicator visible while typing.
      setChats((curr) => {
        const all = [...curr];
        const idx = all.findIndex((c) => c.email === active.email && c.startedAt === active.startedAt);
        if (idx >= 0) {
          all[idx] = { ...all[idx], agentTypingAt: Date.now() };
          localStorage.setItem(ADMIN_KEY, JSON.stringify(all));
        }
        return all;
      });
    }, 1200);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply, active?.email, active?.startedAt]);

  const statusVariant = (s: ChatState["status"]) =>
    s === "active" ? "bg-success/10 text-success" : s === "waiting" ? "bg-warning/10 text-warning" : s === "resolved" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground";

  return (
    <PageShell>
      <section className="mx-auto max-w-[1440px] px-4 py-10 sm:px-6 lg:px-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Admin dashboard</p>
          <h1 className="mt-2 text-4xl">Operations overview</h1>
          <p className="mt-3 max-w-2xl rounded-xl border border-border bg-muted/50 p-3 text-sm text-muted-foreground">
            Demo view: the figures, applications, and activity below are sample data shown for
            layout purposes until the Supabase backend is connected. The Change requests and
            Homepage support chats panels are the real backend sections; the Live Chats panel
            below is a legacy device-local demo.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {user ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Signed in as <span className="font-medium text-foreground">{user.name || user.email}</span>
                  {user.name && <span> · {user.email}</span>}
                </p>
                <Button size="sm" variant="outline" onClick={onSignOut}>
                  <LogOut className="mr-1.5 h-4 w-4" /> Sign out
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">You are not signed in.</p>
                <Button asChild size="sm" variant="outline">
                  <Link to="/login">Log in</Link>
                </Button>
              </>
            )}
          </div>
        </div>
        {user && !roleLoaded ? (
          <p className="mt-8 text-sm text-muted-foreground">Checking your team role…</p>
        ) : user && !isTeam ? (
          <div className="mt-8 rounded-2xl border border-border bg-card p-6 shadow-card">
            <h2 className="text-2xl">This panel is for the StudyHuman team</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              You're signed in, but this account isn't the owner or a staff member, so
              the panel stays closed and no data is shown. If you help run StudyHuman,
              ask the owner to add you as staff (Team section of this panel).
            </p>
          </div>
        ) : null}
        {isTeam ? (
        <>
        {role === "admin" ? <TeamAdmin /> : null}
        <WritersAdmin />
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {stats.map((s) => {
            const Icon = s.icon as ComponentType<{ className?: string }>;
            return (
              <div key={s.k} className="rounded-2xl border border-border bg-card p-5 shadow-card">
                <div className="flex items-center justify-between">
                  <p className="text-xs uppercase tracking-wider text-muted-foreground">{s.k}</p>
                  <Icon className="h-4 w-4 text-primary" />
                </div>
                <p className="mt-2 font-display text-3xl">{s.v}</p>
              </div>
            );
          })}
        </div>

        <ChangeRequestsAdmin />
        <CancellationsAdmin />
        <PayoutsAdmin role={role} />
        <SupportChatsAdmin />
        <WriterChatsAdmin />

        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
            <div className="flex items-center justify-between">
              <h2 className="text-2xl">Expert applications</h2>
              <Badge className="bg-primary/10 text-primary">{applicants.filter((a) => !a.status).length} pending</Badge>
            </div>
            <div className="mt-4 divide-y divide-border">
              {applicants.map((a) => (
                <div key={a.name} className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div>
                    <p className="font-medium">{a.name}</p>
                    <p className="text-xs text-muted-foreground">{a.area} · {a.country}</p>
                  </div>
                  <div className="flex gap-2">
                    {a.status ? (
                      <Badge variant="outline">{a.status}</Badge>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setApplicants((prev) => prev.map((x) => x.name === a.name ? { ...x, status: "Rejected" } : x))}>Reject</Button>
                        <Button size="sm" className="gradient-hero text-primary-foreground" onClick={() => setApplicants((prev) => prev.map((x) => x.name === a.name ? { ...x, status: "Approved" } : x))}>Approve</Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
            <h2 className="text-2xl">Recent activity</h2>
            <ul className="mt-4 space-y-3 text-sm">
              {[
                "Payment released for REQ-1029 ($85)",
                "Survey campaign launched — 200 participants",
                "Dispute opened on REQ-0982",
                "New category added: Engineering Lab Reports",
                "Expert Dr. Amara onboarded",
              ].map((x) => (
                <li key={x} className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 text-success" />{x}</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-10 rounded-2xl border border-border bg-card p-6 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <MessageCircle className="h-5 w-5 text-primary" />
              <h2 className="text-2xl">Live Chats</h2>
              <Badge className="bg-primary/10 text-primary">
                {chats.filter((c) => c.status === "active" || c.status === "waiting").length} open
              </Badge>
            </div>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, or message history..."
              className="max-w-xs"
            />
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-[320px_1fr]">
            <div className="max-h-[480px] overflow-y-auto rounded-xl border border-border bg-surface/40 p-2">
              {filtered.length === 0 && (
                <p className="p-4 text-sm text-muted-foreground">No live chats yet. When a visitor starts a chat, it will appear here.</p>
              )}
              {filtered.map((c, i) => (
                <button
                  key={c.email + c.startedAt}
                  onClick={() => setActiveIdx(i)}
                  className={`mb-1 block w-full rounded-lg p-3 text-left transition-colors ${activeIdx === i ? "bg-card shadow-soft" : "hover:bg-card/60"}`}
                >
                  <div className="flex items-center justify-between">
                    <p className="font-medium">{c.name}</p>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusVariant(c.status)}`}>{c.status}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{c.email}</p>
                  <p className="text-xs text-muted-foreground">{c.phone}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{new Date(c.startedAt).toLocaleString()}</p>
                </button>
              ))}
            </div>

            <div className="flex h-[480px] flex-col rounded-xl border border-border bg-background">
              {!active ? (
                <div className="grid flex-1 place-items-center text-sm text-muted-foreground">Select a chat to view the conversation.</div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
                    <div>
                      <p className="font-medium">{active.name} <span className="text-xs text-muted-foreground">· {active.email} · {active.phone}</span></p>
                      <p className="text-xs text-muted-foreground">Status: {active.status}</p>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => update({ ...active, status: "resolved" })}>Mark resolved</Button>
                      <Button size="sm" variant="outline" onClick={() => update({ ...active, status: "closed" })}>Close chat</Button>
                    </div>
                  </div>
                  <div className="flex-1 space-y-3 overflow-y-auto p-4">
                    {active.messages.map((m) => (
                      <div key={m.id} className={`flex ${m.from === "agent" ? "justify-end" : "justify-start"}`}>
                        <div className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm shadow-soft ${m.from === "agent" ? "gradient-hero text-primary-foreground" : "border border-border bg-card"}`}>
                          <p className="whitespace-pre-wrap">{m.text}</p>
                          <p className={`mt-1 text-[10px] ${m.from === "agent" ? "text-primary-foreground/70" : "text-muted-foreground"}`}>
                            {new Date(m.at).toLocaleString([], { hour: "2-digit", minute: "2-digit" })}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={sendReply} className="flex gap-2 border-t border-border p-3">
                    <Input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply as human agent..." spellCheck />
                    <Button type="submit" className="gradient-hero text-primary-foreground"><Send className="h-4 w-4" /></Button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
        </>
        ) : null}
      </section>
    </PageShell>
  );
}