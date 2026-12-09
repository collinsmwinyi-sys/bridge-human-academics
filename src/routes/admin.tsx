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
        Priced scope changes on orders where work has started. You may reduce the writer's pay,
        then add the platform fee on top — the client pays the final price; the writer only ever
        sees their own pay. The change reaches the writer when the client's payment verifies.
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
                Writer quoted: {money(c.writerQuote)} · Writer pay: {money(c.writerPay)} · Client price: {money(c.finalPrice)}
              </p>
              {c.status === "quoted" ? (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="text-sm text-muted-foreground">
                    Writer pay ($)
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

/* Cancellations (migration 015) — the admin side of the
   owner's rule: clients cancel unclaimed orders themselves;
   once work has started they can only ask, and the pending
   requests land here. Approving performs the one update on the
   request row — the database cancels the order. Below, the
   read-only cancelled-paid list is the refund checklist:
   refunds are manual (PayPal), never automatic, and no refund
   amount or timing is promised to clients. RLS restricts all
   of this to admins. */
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
                    <Input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply as the StudyHuman team..." />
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

function Admin() {
  const stats = [
    { icon: Users, k: "Total users", v: "12,480" },
    { icon: ClipboardList, k: "Student requests", v: "1,236" },
    { icon: FileText, k: "Helper applications", v: "84" },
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
        <SupportChatsAdmin />

        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
            <div className="flex items-center justify-between">
              <h2 className="text-2xl">Helper applications</h2>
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
                "Helper Dr. Amara onboarded",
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
                    <Input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply as human agent..." />
                    <Button type="submit" className="gradient-hero text-primary-foreground"><Send className="h-4 w-4" /></Button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    </PageShell>
  );
}