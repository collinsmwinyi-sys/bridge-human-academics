import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { MessageCircle, X, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getCurrentUser,
  onCurrentUserChange,
  getOrCreateSupportConversation,
  listSupportMessages,
  sendSupportChatMessage,
  notifySupportChatStarted,
  type SupportMessage,
} from "@/lib/data";
import { isSupabaseConfigured } from "@/lib/supabase";

/**
 * Support chat — "Chat with us".
 *
 * A floating entry point (mounted by PageShell, so it is on every
 * page) that opens in two layers:
 *
 *   1. An automated guide (entirely local — no backend writes)
 *      greets the visitor and answers common questions from topic
 *      chips or simple keyword routing. It is labelled
 *      "StudyHuman guide", never presented as a person.
 *   2. "Speak to support" is the handoff to the signed-in user's
 *      ONE support conversation with the StudyHuman team: a
 *      conversations row with request_id and helper_id both NULL
 *      (migrations 001/002), distinct from per-order writer chats.
 *      Reopening resumes the same conversation, and after a
 *      handoff the panel stays in human mode.
 *
 * The first message a client sends in their support conversation
 * also triggers ONE email alert to the team (notify-client's
 * "support_first_message" event, de-duplicated server-side), so a
 * new chat doesn't wait unseen for someone to open the admin
 * panel. Later messages never re-alert.
 *
 * Signed-out visitors (including anonymous sessions) can use the
 * guide freely; only the handoff asks them to log in or create a
 * free account first — so we can reply to you. There is no
 * anonymous chat and no name/email/phone form: the account is the
 * identity. Messages pass through the same contact redactor as
 * order chats, and staff replies are labelled "StudyHuman team" —
 * never a staff member's name or email. Text only: pictures live
 * in the order file exchange, which needs an order this
 * conversation doesn't have.
 */
type PanelState = "loading" | "signin" | "unavailable" | "ready";

const GUIDE_GREETING =
  "Hi, welcome to StudyHuman — I'm the automated guide. I can answer common questions instantly, and the team is one tap away.";
const GUIDE_FALLBACK =
  "I can help with prices & services, how it works, placing an order, survey participants, payments, and revisions & cancellations — or tap 'Speak to support' to reach the team.";

const GUIDE_TOPICS = [
  { key: "prices", label: "Prices & services" },
  { key: "how", label: "How it works" },
  { key: "order", label: "Place an order" },
  { key: "survey", label: "Survey participants" },
  { key: "payments", label: "Payments" },
  { key: "revisions", label: "Revisions & cancellations" },
  { key: "support", label: "Speak to support" },
] as const;
type GuideTopicKey = (typeof GUIDE_TOPICS)[number]["key"];

/* Prices follow the owner's rule: one bare figure per unit, no
   ranges, no "from". */
const GUIDE_ANSWERS: Record<Exclude<GuideTopicKey, "support">, string> = {
  prices:
    "Our services, at the figure the calculator uses per unit:\n• Essay & Paper Writing — $12 per page\n• Editing & Proofreading — $6 per page\n• PowerPoint Presentations — $8 per slide\n• Data Analysis & Maths — $15 per hour\n• AI Check & Humanizing — $6 per page\n• Survey Participants — priced by time (ask me about survey participants)\nThe price calculator and the Request Help form work out the one figure for your job.",
  how:
    "It works like this:\n1. You send a request telling us what you need.\n2. We review it and confirm the price with you.\n3. You pay by PayPal or card.\n4. Work begins once your payment is confirmed.\n5. You track everything in My orders, and chat with your expert there once work starts.",
  order:
    "You place an order on the Request Help form — it takes a few minutes, and you confirm the price before paying anything.",
  survey:
    "Survey participants are paid for their time ($8–$12 per hour), plus a 33.3% recruitment fee. The survey form has a participants calculator that works out your figure from the number of participants and how long the survey takes.",
  payments:
    "We take PayPal or card — you can pay by card as a guest through PayPal. Nothing is charged before the price is agreed with you, and work starts once your payment is confirmed.",
  revisions:
    "Revisions are free: your expert fixes the work against your original instructions — just ask from My orders. Changing the instructions themselves is a change request, which your expert prices and our team approves before you pay.\nCancellations: you can cancel free of charge any time until work starts. Once work has started, ask us and the team decides.",
};

function routeGuideQuestion(q: string): GuideTopicKey | null {
  const t = " " + q.toLowerCase().replace(/[^a-z0-9 ]+/g, " ") + " ";
  if (/\b(human|support|person|agent|someone|team)\b/.test(t)) return "support";
  if (/\b(price|prices|cost|costs|how much|charge|charges|fee|fees)\b/.test(t)) return "prices";
  if (/\b(pay|pays|paying|payment|payments|card|paypal|paid)\b/.test(t)) return "payments";
  if (/\b(cancel|cancelled|cancellation|refund)\b/.test(t)) return "revisions";
  if (/\b(revision|revisions|revise|fix|redo)\b/.test(t)) return "revisions";
  if (/\b(survey|surveys|participant|participants|respondent|respondents)\b/.test(t)) return "survey";
  if (/\b(track|status|progress)\b/.test(t)) return "how";
  if (/\b(place|placing|book|booking|get started)\b/.test(t)) return "order";
  if (/\b(order|orders|how|process|work|works)\b/.test(t)) return "how";
  return null;
}

interface GuideMessage {
  from: "guide" | "me";
  text: string;
  requestLink?: boolean;
}

export function LiveChatWidget() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"guide" | "human">("guide");
  const [state, setState] = useState<PanelState>("loading");
  const [convId, setConvId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<SupportMessage[]>([]);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [sendError, setSendError] = useState("");
  const [justHandedOff, setJustHandedOff] = useState(false);
  const [guideMsgs, setGuideMsgs] = useState<GuideMessage[]>([]);
  const [guideText, setGuideText] = useState("");
  const [chipsAgain, setChipsAgain] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const guideScrollRef = useRef<HTMLDivElement>(null);

  const loadMessages = useCallback(async (id: string) => {
    const rows = await listSupportMessages(id);
    setMsgs(rows);
  }, []);

  const resolve = useCallback(async () => {
    setState("loading");
    if (!isSupabaseConfigured) {
      setState("unavailable");
      return;
    }
    const user = await getCurrentUser();
    if (!user) {
      setState("signin");
      return;
    }
    const id = await getOrCreateSupportConversation();
    if (!id) {
      setState("unavailable");
      return;
    }
    setConvId(id);
    await loadMessages(id);
    setState("ready");
  }, [loadMessages]);

  /* The guide greeting appears the first time the panel opens. */
  useEffect(() => {
    if (open && mode === "guide") {
      setGuideMsgs((prev) => (prev.length ? prev : [{ from: "guide", text: GUIDE_GREETING }]));
    }
  }, [open, mode]);

  /* The real conversation engages only after the handoff. */
  useEffect(() => {
    if (open && mode === "human") void resolve();
  }, [open, mode, resolve]);

  // Follow sign-in/sign-out while the widget is in human mode.
  useEffect(() => onCurrentUserChange(() => {
    if (open && mode === "human") void resolve();
  }), [open, mode, resolve]);

  // Poll for team replies while the panel is open.
  useEffect(() => {
    if (!open || state !== "ready" || !convId) return;
    const t = setInterval(() => { void loadMessages(convId); }, 5000);
    return () => clearInterval(t);
  }, [open, state, convId, loadMessages]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [msgs.length, open, state]);

  useEffect(() => {
    guideScrollRef.current?.scrollTo({ top: guideScrollRef.current.scrollHeight, behavior: "smooth" });
  }, [guideMsgs.length, open, mode]);

  const handoff = useCallback(() => {
    setJustHandedOff(true);
    setMode("human");
  }, []);

  const guideTopic = (key: GuideTopicKey, label: string) => {
    if (key === "support") {
      handoff();
      return;
    }
    setGuideMsgs((prev) => [
      ...prev,
      { from: "me", text: label },
      { from: "guide", text: GUIDE_ANSWERS[key], requestLink: key === "order" },
    ]);
    setChipsAgain(true);
  };

  const guideAsk = (e: React.FormEvent) => {
    e.preventDefault();
    const q = guideText.trim();
    if (!q) return;
    setGuideText("");
    const key = routeGuideQuestion(q);
    setGuideMsgs((prev) => [...prev, { from: "me", text: q }]);
    if (key === "support") {
      handoff();
      return;
    }
    setGuideMsgs((prev) => [
      ...prev,
      { from: "guide", text: key ? GUIDE_ANSWERS[key] : GUIDE_FALLBACK, requestLink: key === "order" },
    ]);
    setChipsAgain(true);
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || !convId) return;
    setSendError("");
    /* The first message this conversation has ever held is the
       one that alerts the team by email — judged from the loaded
       message list; notify-client re-checks the count server-side,
       so this can never produce a duplicate alert. */
    const firstMessage = msgs.length === 0;
    const res = await sendSupportChatMessage(convId, body);
    if (!res.ok) {
      setSendError("That message could not be sent — please try again.");
      return;
    }
    if (firstMessage) notifySupportChatStarted(convId);
    setNote(res.redactions > 0
      ? "Contact details were removed from your message — please keep the conversation here."
      : "");
    setText("");
    await loadMessages(convId);
  };

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="fixed bottom-4 right-4 z-50 flex items-center gap-1.5 rounded-full gradient-hero px-3 py-2 text-xs font-semibold text-primary-foreground shadow-soft transition-transform hover:scale-105 sm:bottom-5 sm:right-5 sm:gap-2 sm:px-5 sm:py-3 sm:text-sm"
          aria-label="Chat with us"
        >
          <MessageCircle className="h-4 w-4 sm:h-5 sm:w-5" />
          <span className="hidden sm:inline">Chat with us</span>
          <span className="sm:hidden">Chat</span>
        </button>
      )}

      {open && (
        <div className="fixed bottom-5 right-5 z-50 flex h-[560px] w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card">
          <div className="flex items-center justify-between gap-2 border-b border-border gradient-hero p-4 text-primary-foreground">
            <div>
              <p className="text-sm font-semibold">Chat with us</p>
              <p className="mt-0.5 text-xs opacity-90">
                {mode === "guide" ? "Automated guide — the team is one tap away" : "StudyHuman team — we reply here"}
              </p>
            </div>
            <button onClick={() => setOpen(false)} aria-label="Close chat" className="rounded-md p-1 hover:bg-white/10">
              <X className="h-4 w-4" />
            </button>
          </div>

          {mode === "guide" && (
            <>
              <div ref={guideScrollRef} className="flex-1 space-y-3 overflow-y-auto bg-surface/40 p-4">
                {guideMsgs.map((m, i) => (
                  <div key={i} className={`flex ${m.from === "me" ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-soft ${m.from === "me" ? "gradient-hero text-primary-foreground" : "bg-card text-foreground border border-border"}`}>
                      {m.from === "guide" && (
                        <p className="mb-0.5 text-[10px] font-semibold text-muted-foreground">StudyHuman guide</p>
                      )}
                      <p className="whitespace-pre-wrap">{m.text}</p>
                      {m.requestLink && (
                        <Link
                          to="/request-help"
                          onClick={() => setOpen(false)}
                          className="mt-1 inline-block font-semibold underline"
                        >
                          Open the request form
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="border-t border-border p-3">
                <p className="text-xs font-semibold text-muted-foreground">
                  {chipsAgain ? "Anything else?" : "What would you like to know?"}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {GUIDE_TOPICS.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => guideTopic(t.key, t.label)}
                      className="rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium hover:bg-surface"
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <form onSubmit={guideAsk} className="mt-3 flex items-center gap-2">
                  <Input
                    value={guideText}
                    onChange={(e) => setGuideText(e.target.value)}
                    placeholder="Ask a question..."
                    aria-label="Ask the automated guide a question"
                    spellCheck
                  />
                  <Button type="submit" size="icon" className="gradient-hero text-primary-foreground" aria-label="Send question">
                    <Send className="h-4 w-4" />
                  </Button>
                </form>
              </div>
            </>
          )}

          {mode === "human" && state === "loading" && (
            <div className="flex flex-1 items-center justify-center p-4">
              <p className="text-sm text-muted-foreground">Opening your chat…</p>
            </div>
          )}

          {mode === "human" && state === "signin" && (
            <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
              <p className="text-sm text-muted-foreground">
                Chat with the StudyHuman team about anything — services, prices, an
                existing order. To chat, log in or create a free account first —
                so we can reply to you.
              </p>
              <Link to="/login" className="mt-2">
                <Button className="w-full gradient-hero text-primary-foreground">Log in</Button>
              </Link>
              <Link to="/register">
                <Button variant="outline" className="w-full">Create a free account</Button>
              </Link>
            </div>
          )}

          {mode === "human" && state === "unavailable" && (
            <div className="flex flex-1 items-center justify-center p-4">
              <p className="text-sm text-muted-foreground">
                Support chat opens on the live site once you're signed in. You can
                also reach us from the Messages page after logging in.
              </p>
            </div>
          )}

          {mode === "human" && state === "ready" && (
            <>
              <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto bg-surface/40 p-4">
                {justHandedOff && (
                  <p className="text-sm text-muted-foreground">
                    You're through to the StudyHuman team — type your message and we'll reply here.
                  </p>
                )}
                {msgs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Ask us anything — services, prices, or help with an order.
                  </p>
                ) : (
                  msgs.map((m, i) => (
                    <div key={m.id ?? i} className={`flex ${m.fromMe ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-soft ${m.fromMe ? "gradient-hero text-primary-foreground" : "bg-card text-foreground border border-border"}`}>
                        {!m.fromMe && (
                          <p className="mb-0.5 text-[10px] font-semibold text-muted-foreground">StudyHuman team</p>
                        )}
                        <p className="whitespace-pre-wrap">{m.text}</p>
                        {m.createdAt && (
                          <p className={`mt-1 text-[10px] ${m.fromMe ? "text-primary-foreground/70" : "text-muted-foreground"}`}>
                            {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </p>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={send} className="border-t border-border p-3">
                <div className="flex items-center gap-2">
                  <Input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Type your message..."
                    spellCheck
                  />
                  <Button type="submit" size="icon" className="gradient-hero text-primary-foreground" aria-label="Send message">
                    <Send className="h-4 w-4" />
                  </Button>
                </div>
                {note && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
                {sendError && <p className="mt-2 text-xs text-destructive">{sendError}</p>}
                <button
                  type="button"
                  onClick={() => setMode("guide")}
                  className="mt-2 text-xs text-primary underline"
                >
                  Back to automated help
                </button>
              </form>
            </>
          )}
        </div>
      )}
    </>
  );
}
