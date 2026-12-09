import { createFileRoute } from "@tanstack/react-router";
import { PageShell } from "@/components/PageShell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Send } from "lucide-react";
import { useEffect, useState } from "react";
import {
  sendSupportMessage,
  listMyConversations,
  listConversationMessages,
  sendConversationMessage,
  type ConversationMessage,
  type ConversationThread,
} from "@/lib/data";
import { isSupabaseConfigured } from "@/lib/supabase";

export const Route = createFileRoute("/messages")({
  head: () => ({ meta: [{ title: "Messages — StudyHuman" }]}),
  component: Page,
});

/* Two modes, like the rest of the app: with the backend configured
   the page shows the signed-in user's real conversations; without
   it, the original demo threads below, unchanged. */
function Page() {
  return isSupabaseConfigured ? <RealMessages /> : <DemoMessages />;
}

/* ------------------------- real conversations ------------------------ */

function RealMessages() {
  const [threads, setThreads] = useState<ConversationThread[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<ConversationMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [text, setText] = useState("");
  const [sendError, setSendError] = useState("");

  useEffect(() => {
    let cancelled = false;
    listMyConversations()
      .then((result) => {
        if (cancelled) return;
        setThreads(result.threads);
        if (result.threads.length > 0) setActiveId(result.threads[0].id);
      })
      .catch(() => {
        if (!cancelled) setThreads([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    setLoadingMsgs(true);
    listConversationMessages(activeId)
      .then((rows) => {
        if (!cancelled) setMsgs(rows);
      })
      .catch(() => {
        if (!cancelled) setMsgs([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingMsgs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const active = threads?.find((t) => t.id === activeId) ?? null;

  const onSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || !activeId) return;
    setSendError("");
    const sent = await sendConversationMessage(activeId, body);
    if (!sent) {
      setSendError("That message could not be sent — please check your connection and try again.");
      return;
    }
    setMsgs((prev) => [...prev, { fromMe: true, text: body, createdAt: new Date().toISOString() }]);
    setText("");
  };

  return (
    <PageShell>
      <section className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
        <h1 className="text-3xl">Messages</h1>
        <div className="mt-6 grid h-[640px] grid-cols-1 gap-4 rounded-3xl border border-border bg-card p-2 shadow-card md:grid-cols-[300px_1fr]">
          <aside className="overflow-y-auto rounded-2xl bg-surface p-2">
            {threads === null ? (
              <p className="p-3 text-sm text-muted-foreground">Loading…</p>
            ) : threads.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                No conversations yet. When you send us a message or an expert replies to
                one of your requests, the conversation will appear here.
              </p>
            ) : (
              threads.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setActiveId(t.id)}
                  className={`flex w-full items-center justify-between rounded-xl p-3 text-left transition-colors ${activeId === t.id ? "bg-card shadow-soft" : "hover:bg-card/60"}`}
                >
                  <div>
                    <p className="font-medium">{t.title}</p>
                    <p className="text-xs text-muted-foreground">{t.subtitle}</p>
                  </div>
                </button>
              ))
            )}
          </aside>
          <div className="flex flex-col rounded-2xl border border-border bg-background">
            <div className="border-b border-border p-4">
              <p className="font-medium">{active ? active.title : "Messages"}</p>
              <p className="text-xs text-muted-foreground">
                {active ? active.subtitle : "Your conversations with experts and the StudyHuman team"}
              </p>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {!active ? (
                <p className="text-sm text-muted-foreground">
                  Log in and send a request or a support message to start a conversation.
                </p>
              ) : loadingMsgs ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : msgs.length === 0 ? (
                <p className="text-sm text-muted-foreground">No messages in this conversation yet.</p>
              ) : (
                msgs.map((m, i) => (
                  <div key={m.id ?? i} className={`flex ${m.fromMe ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-md rounded-2xl px-4 py-2 text-sm shadow-soft ${m.fromMe ? "gradient-hero text-primary-foreground" : "bg-muted text-foreground"}`}>
                      {m.text}
                    </div>
                  </div>
                ))
              )}
            </div>
            {active && (
              <form onSubmit={onSend} className="border-t border-border p-3">
                <div className="flex gap-2">
                  <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message..." spellCheck />
                  <Button type="submit" className="gradient-hero text-primary-foreground"><Send className="h-4 w-4" /></Button>
                </div>
                {sendError && <p className="mt-2 text-xs text-destructive">{sendError}</p>}
              </form>
            )}
          </div>
        </div>
      </section>
    </PageShell>
  );
}

/* ----------------------------- demo mode ----------------------------- */

const threads = [
  { id: 1, name: "Dr. Amara Okafor", role: "Essay & Paper Writing", unread: 2 },
  { id: 2, name: "Liu (Editor)", role: "Proofreading", unread: 0 },
  { id: 3, name: "Marco S.", role: "Data Analysis & Maths", unread: 1 },
];

const initial = [
  { from: "Dr. Amara", text: "I reviewed your chapter 2 — strong framing. A few notes on transitions." },
  { from: "you", text: "Thanks! Can we set a 30-min call tomorrow?" },
  { from: "Dr. Amara", text: "Of course. 10am your time works." },
];

function DemoMessages() {
  const [active, setActive] = useState(threads[0].id);
  const [msgs, setMsgs] = useState(initial);
  const [text, setText] = useState("");
  return (
    <PageShell>
      <section className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
        <h1 className="text-3xl">Messages</h1>
        <div className="mt-6 grid h-[640px] grid-cols-1 gap-4 rounded-3xl border border-border bg-card p-2 shadow-card md:grid-cols-[300px_1fr]">
          <aside className="overflow-y-auto rounded-2xl bg-surface p-2">
            {threads.map((t) => (
              <button
                key={t.id}
                onClick={() => setActive(t.id)}
                className={`flex w-full items-center justify-between rounded-xl p-3 text-left transition-colors ${active === t.id ? "bg-card shadow-soft" : "hover:bg-card/60"}`}
              >
                <div>
                  <p className="font-medium">{t.name}</p>
                  <p className="text-xs text-muted-foreground">{t.role}</p>
                </div>
                {t.unread > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground">{t.unread}</span>}
              </button>
            ))}
          </aside>
          <div className="flex flex-col rounded-2xl border border-border bg-background">
            <div className="border-b border-border p-4">
              <p className="font-medium">{threads.find(t => t.id === active)?.name}</p>
              <p className="text-xs text-muted-foreground">Conversation linked to REQ-1042</p>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {msgs.map((m, i) => (
                <div key={i} className={`flex ${m.from === "you" ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-md rounded-2xl px-4 py-2 text-sm shadow-soft ${m.from === "you" ? "gradient-hero text-primary-foreground" : "bg-muted text-foreground"}`}>
                    {m.text}
                  </div>
                </div>
              ))}
            </div>
            <form
              onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; setMsgs([...msgs, { from: "you", text }]); void sendSupportMessage(text); setText(""); }}
              className="flex gap-2 border-t border-border p-3"
            >
              <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message..." spellCheck />
              <Button type="submit" className="gradient-hero text-primary-foreground"><Send className="h-4 w-4" /></Button>
            </form>
          </div>
        </div>
      </section>
    </PageShell>
  );
}
