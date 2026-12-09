import { createFileRoute } from "@tanstack/react-router";
import { PageShell, PageHeader } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Upload } from "lucide-react";
import { toast } from "sonner";
import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from "react";
import { PriceCalculator } from "@/components/PriceCalculator";
import { submitHelpRequest } from "@/lib/data";
import { isPastDate, todayISO } from "@/lib/dates";
import { isPaypalConfigured, renderPaypalButtons } from "@/lib/payments";

export const Route = createFileRoute("/request-help")({
  head: () => ({ meta: [{ title: "Request academic help — StudyHuman" }]}),
  component: Page,
});

function Page() {
  const [ok, setOk] = useState(false);
  const [level, setLevel] = useState("");
  const [subject, setSubject] = useState("");
  const [service, setService] = useState("");
  const [deadline, setDeadline] = useState("");
  const [budget, setBudget] = useState("");
  const [instructions, setInstructions] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | undefined>(undefined);
  const [paid, setPaid] = useState(false);
  const paypalRef = useRef<HTMLDivElement>(null);
  const paypalRendered = useRef(false);

  const amount = Number.parseFloat(budget) || 0;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ok) return toast.error("Please confirm the integrity statement.");
    if (isPastDate(deadline)) return toast.error("Please pick a deadline that is a real date, today or later.");
    setSubmitting(true);
    const result = await submitHelpRequest({
      academicLevel: level,
      subject,
      service,
      deadline,
      description: instructions,
      budget,
      file: file ?? undefined,
    });
    setSubmitting(false);
    if (!result.ok) return toast.error(result.error ?? "Something went wrong — please try again.");
    if (result.warning) toast.warning(result.warning);
    setSubmittedId(result.id ?? "");
    toast.success("Request submitted! We'll match you shortly.");
  };

  /* Payment step: PayPal Smart Buttons (PayPal account or guest card)
     for the submitted request. Only exists when VITE_PAYPAL_CLIENT_ID
     is configured — without it this page behaves exactly as before.
     Captures are recorded as pending verification, never as final
     payment (see src/lib/payments.ts). */
  useEffect(() => {
    if (!isPaypalConfigured || submittedId === undefined || paid) return;
    if (!(amount > 0) || !paypalRef.current || paypalRendered.current) return;
    paypalRendered.current = true;
    renderPaypalButtons(paypalRef.current, {
      amount,
      description: `StudyHuman request — ${service || "academic help"}`,
      requestId: submittedId || undefined,
      onPaid: (info) => {
        setPaid(true);
        if (!info.recorded) {
          toast.warning("Payment completed with PayPal, but we could not record it automatically — please keep your PayPal confirmation and email it to us so we can match it to your request.");
        } else if (info.verification === "verified") {
          toast.success("Payment confirmed — thank you. PayPal has verified your payment.");
        } else {
          toast.success("Payment received — confirmation pending; we'll email you once it's confirmed.");
        }
      },
      onError: (message) => toast.error(message),
    }).catch(() => {
      paypalRendered.current = false;
      toast.error("The PayPal buttons could not load — you can pay later; we will arrange payment with you by email.");
    });
  }, [submittedId, paid, amount, service]);

  return (
    <PageShell>
      <PageHeader eyebrow="Request academic help" title="Tell us what you need — we'll match you with a real expert" description="Writing from scratch, editing, survey participants, presentations, data analysis and maths, and more." />
      <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <form onSubmit={onSubmit} className="space-y-6 rounded-3xl border border-border bg-card p-8 shadow-card">
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <Wrap label="Academic level">
              <Select value={level} onValueChange={setLevel}><SelectTrigger><SelectValue placeholder="Select level" /></SelectTrigger>
                <SelectContent>{["High School","Diploma","Undergraduate","Master's","PhD"].map(l => <SelectItem key={l} value={l}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </Wrap>
            <Wrap label="Subject"><Input spellCheck placeholder="e.g. Sociology" value={subject} onChange={(e) => setSubject(e.target.value)} /></Wrap>
            <Wrap label="Type of help">
              <Select value={service} onValueChange={setService}><SelectTrigger><SelectValue placeholder="Select service" /></SelectTrigger>
                <SelectContent>{["Essay & Paper Writing","Survey Participants","Editing & Proofreading","PowerPoint Presentations","Data Analysis & Maths","AI Check & Humanizing"].map(l => <SelectItem key={l} value={l}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </Wrap>
            <Wrap label="Deadline"><Input type="date" min={todayISO()} value={deadline} onChange={(e) => setDeadline(e.target.value)} /></Wrap>
            <Wrap label="Budget (USD)"><Input type="number" placeholder="e.g. 50" value={budget} onChange={(e) => setBudget(e.target.value)} /></Wrap>
          </div>
          <Wrap label="Instructions"><Textarea rows={5} spellCheck placeholder="Describe what you need help with. Share context, requirements, and goals." value={instructions} onChange={(e) => setInstructions(e.target.value)} /></Wrap>
          <div>
            <Label className="text-sm font-medium">Upload file (optional)</Label>
            <label className="mt-2 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/40 px-6 py-10 text-center text-sm text-muted-foreground hover:border-primary/40">
              <Upload className="h-5 w-5 text-primary" />
              <span>{file ? file.name : "Drag & drop a file, or click to browse"}</span>
              <input type="file" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </div>
          <label className="flex items-start gap-3 rounded-xl bg-primary/5 p-4 text-sm">
            <Checkbox checked={ok} onCheckedChange={(v) => setOk(Boolean(v))} className="mt-0.5" />
            <span>I understand that StudyHuman's experts produce original, human-written work, and that I am responsible for how I use the work I receive.</span>
          </label>
          <Button type="submit" size="lg" disabled={submitting} className="w-full gradient-hero text-primary-foreground shadow-elegant">{submitting ? "Submitting…" : "Submit request"}</Button>
        </form>
        {isPaypalConfigured && submittedId !== undefined && (
          <div className="mt-6 space-y-4 rounded-3xl border border-border bg-card p-8 shadow-card">
            <h2 className="font-display text-2xl">Pay for your request</h2>
            {amount > 0 ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Pay ${amount.toFixed(2)} USD now with a PayPal account or by card as a guest.
                  Your final price is confirmed before work begins and any difference is settled
                  then. Payments are recorded as <strong>pending verification</strong> until our
                  team confirms them with PayPal.
                </p>
                {paid ? (
                  <p className="rounded-xl bg-primary/5 p-4 text-sm">Payment completed — pending verification. We'll email you once it is confirmed.</p>
                ) : (
                  <div ref={paypalRef} />
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                You didn't set a budget, so there is nothing to pay yet — we'll confirm the
                final price with you before payment is due.
              </p>
            )}
          </div>
        )}
      </section>
      <PriceCalculator />
    </PageShell>
  );
}

function Wrap({ label, children }: { label: string; children: React.ReactNode }) {
  /* Associate the label with its control: clone the child with a
     generated id and point the label's htmlFor at it. */
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const id = `f-${rawId}`;
  const child = isValidElement(children)
    ? cloneElement(children as React.ReactElement<Record<string, unknown>>, { id: (children as React.ReactElement<Record<string, unknown>>).props.id ?? id })
    : children;
  return (<div className="space-y-2"><Label htmlFor={id} className="text-sm font-medium">{label}</Label>{child}</div>);
}
