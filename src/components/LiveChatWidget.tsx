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
  type SupportMessage,
} from "@/lib/data";
import { isSupabaseConfigured } from "@/lib/supabase";

/**
 * Homepage support chat — "Chat with us".
 *
 * A floating entry point (mounted by PageShell, so it is on the
 * homepage and every other page) opening the signed-in user's ONE
 * support conversation with the StudyHuman team: a conversations
 * row with request_id and helper_id both NULL (migrations 001/002),
 * distinct from per-order writer chats. Reopening resumes the same
 * conversation.
 *
 * Signed-out visitors (including anonymous sessions) are asked to
 * log in or create a free account first — so we can reply to you.
 * There is no anonymous chat and no name/email/phone form: the
 * account is the identity. Messages pass through the same contact
 * redactor as order chats, and staff replies are labelled
 * "StudyHuman team" — never a staff member's name or email.
 * Text only: pictures live in the order file exchange, which needs
 * an order this conversation doesn't have.
 */
type PanelState = "loading" | "signin" | "unavailable" | "ready";

export function LiveChatWidget() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<PanelState>("loading");
  const [convId, setConvId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<SupportMessage[]>([]);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [sendError, setSendError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (open) void resolve();
  }, [open, resolve]);

  // Follow sign-in/sign-out while the widget is mounted.
  useEffect(() => onCurrentUserChange(() => {
    if (open) void resolve();
  }), [open, resolve]);

  // Poll for team replies while the panel is open.
  useEffect(() => {
    if (!open || state !== "ready" || !convId) return;
    const t = setInterval(() => { void loadMessages(convId); }, 5000);
    return () => clearInterval(t);
  }, [open, state, convId, loadMessages]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [msgs.length, open, state]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || !convId) return;
    setSendError("");
    const res = await sendSupportChatMessage(convId, body);
    if (!res.ok) {
      setSendError("That message could not be sent — please try again.");
      return;
    }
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
              <p className="mt-0.5 text-xs opacity-90">StudyHuman team — we reply here</p>
            </div>
            <button onClick={() => setOpen(false)} aria-label="Close chat" className="rounded-md p-1 hover:bg-white/10">
              <X className="h-4 w-4" />
            </button>
          </div>

          {state === "loading" && (
            <div className="flex flex-1 items-center justify-center p-4">
              <p className="text-sm text-muted-foreground">Opening your chat…</p>
            </div>
          )}

          {state === "signin" && (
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

          {state === "unavailable" && (
            <div className="flex flex-1 items-center justify-center p-4">
              <p className="text-sm text-muted-foreground">
                Support chat opens on the live site once you're signed in. You can
                also reach us from the Messages page after logging in.
              </p>
            </div>
          )}

          {state === "ready" && (
            <>
              <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto bg-surface/40 p-4">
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
                  />
                  <Button type="submit" size="icon" className="gradient-hero text-primary-foreground" aria-label="Send message">
                    <Send className="h-4 w-4" />
                  </Button>
                </div>
                {note && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
                {sendError && <p className="mt-2 text-xs text-destructive">{sendError}</p>}
              </form>
            </>
          )}
        </div>
      )}
    </>
  );
}
