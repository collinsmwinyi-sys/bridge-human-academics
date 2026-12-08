import { createFileRoute } from "@tanstack/react-router";
import { PageShell, PageHeader } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from "react";
import { PriceCalculator } from "@/components/PriceCalculator";
import { submitSurveyRequest } from "@/lib/data";
import { isPastDate, todayISO } from "@/lib/dates";
import { isPaypalConfigured, renderPaypalButtons } from "@/lib/payments";
import { calculateSurveyEstimate, surveyPricing, surveyRecommendedIncentive } from "@/lib/pricing";

/* First number in a free-text completion time ("about 8 minutes"
   → 8); null when there is none — pricing then falls back to
   10 minutes. */
function parseMinutesText(v: string): number | null {
  const m = String(v || "").match(/[0-9]+(?:\.[0-9]+)?/);
  return m ? Number(m[0]) : null;
}

export const Route = createFileRoute("/survey-recruitment")({
  head: () => ({ meta: [{ title: "Survey Participants — StudyHuman" }, { name: "description", content: "Ethically recruit real participants for academic surveys worldwide." }]}),
  component: Page,
});

function Page() {
  const [ethics, setEthics] = useState(false);
  const [consent, setConsent] = useState(false);
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState("");
  const [institution, setInstitution] = useState("");
  const [target, setTarget] = useState("");
  const [region, setRegion] = useState("");
  const [count, setCount] = useState("");
  const [completionTime, setCompletionTime] = useState("");
  /* Prefilled at the recommended hourly rate for the default
     10-minute survey; follows the recommendation when the minutes
     change, unless the researcher has set their own figure. */
  const [incentive, setIncentive] = useState(() => String(surveyRecommendedIncentive(10)));
  const [deadline, setDeadline] = useState("");
  const [link, setLink] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | undefined>(undefined);
  const [paid, setPaid] = useState(false);
  const paypalRef = useRef<HTMLDivElement>(null);
  const paypalRendered = useRef(false);

  /* The computed survey total, charged the same way Request Help
     charges its budget. Survey pricing follows the Prolific model
     (src/lib/pricing.ts): participants are paid for their time at
     an hourly rate and the recruitment fee is a percentage on top.
     Minutes come from the free-text completion time (first number,
     10-minute fallback); the incentive from the incentive field —
     or the recommended hourly rate when the field is blank. */
  const participantTotal = Math.max(1, Number(count) || 1);
  const incentivePer = Number.parseFloat(String(incentive).replace(/[^0-9.]/g, "")) || 0;
  const minutesValue = parseMinutesText(completionTime) ?? 10;
  const surveyEstimate = calculateSurveyEstimate({
    participants: participantTotal,
    minutes: minutesValue,
    incentive: incentive.trim() === "" ? null : incentivePer,
  });
  const amount = Math.round(surveyEstimate.total * 100) / 100;
  const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
  const usd2 = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

  /* When the completion time changes, an incentive that still sits
     at the previous recommended rate follows the new one. */
  const prevRecRef = useRef(surveyRecommendedIncentive(10));
  useEffect(() => {
    const rec = surveyRecommendedIncentive(minutesValue);
    if (Math.abs(incentivePer - prevRecRef.current) < 0.001) setIncentive(String(rec));
    prevRecRef.current = rec;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minutesValue]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ethics) return toast.error("Please confirm the ethics statement.");
    if (!consent) return toast.error("Please confirm the consent statement.");
    if (isPastDate(deadline)) return toast.error("Please pick a deadline that is a real date, today or later.");
    setSubmitting(true);
    const result = await submitSurveyRequest({
      researchTitle: title,
      academicLevel: level,
      institution,
      targetParticipants: target,
      country: region,
      participantCount: count ? Number(count) : undefined,
      completionTime,
      incentive,
      deadline,
      surveyLink: link,
      notes,
    });
    setSubmitting(false);
    if (!result.ok) return toast.error(result.error ?? "Something went wrong — please try again.");
    setSubmittedId(result.id ?? "");
    toast.success("Recruitment request submitted!");
  };

  /* Payment step: PayPal Smart Buttons (PayPal account or guest card)
     for the submitted survey request — the same step Request Help
     has. Only exists when VITE_PAYPAL_CLIENT_ID is configured —
     without it this page behaves exactly as before. Captures are
     recorded as pending verification, never as final payment (see
     src/lib/payments.ts). */
  useEffect(() => {
    if (!isPaypalConfigured || submittedId === undefined || paid) return;
    if (!(amount > 0) || !paypalRef.current || paypalRendered.current) return;
    paypalRendered.current = true;
    renderPaypalButtons(paypalRef.current, {
      amount,
      description: `StudyHuman survey participants — ${title || "academic survey"}`,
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
  }, [submittedId, paid, amount, title]);

  return (
    <PageShell>
      <PageHeader eyebrow="Survey participants" title="Find Survey Participants" description="Need participants for your academic survey? StudyHuman helps students and researchers connect with real human participants for ethical, consent-based survey research. All survey participation must be voluntary, privacy-respecting, and based on clear informed consent." />
      <section className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <div className="mb-6 flex items-start gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-5 text-sm">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <p>All recruitment campaigns follow informed-consent and data-privacy standards. Participants opt in voluntarily and may withdraw at any time.</p>
        </div>
        {/* Participants Calculator — shares the count/incentive state
            with the request form below, so editing either side updates
            both (two-way sync by construction). */}
        <div className="mb-6 rounded-3xl border border-border bg-card p-8 shadow-card">
          <h2 className="font-display text-2xl">Participants Calculator</h2>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <Wrap label="Number of participants">
              <Input type="number" min={1} placeholder="e.g. 200" value={count} onChange={(e) => setCount(e.target.value)} />
            </Wrap>
            <Wrap label="Completion time (minutes)">
              <Input type="number" min={1} value={minutesValue} onChange={(e) => setCompletionTime(e.target.value === "" ? "" : `${Math.max(1, Number(e.target.value) || 10)} minutes`)} />
            </Wrap>
            <Wrap label="Incentive per participant (USD)">
              <Input type="number" min={0} step="any" placeholder="0" value={incentivePer ? String(incentivePer) : ""} onChange={(e) => setIncentive(e.target.value)} />
            </Wrap>
          </div>
          <dl className="mt-6 space-y-2 text-sm">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">Participant payments — {usd2(surveyEstimate.effectiveIncentive)} × {participantTotal} participant{participantTotal === 1 ? "" : "s"}</dt>
              <dd className="font-semibold">{usd(Math.round(surveyEstimate.payments))}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">Recruitment fee — {surveyPricing.feePercent}% of participant payments</dt>
              <dd className="font-semibold">{usd(Math.round(surveyEstimate.fee))}</dd>
            </div>
          </dl>
          <p className="mt-4 text-sm text-muted-foreground">Estimated total</p>
          <p className="font-display text-4xl text-primary">{usd(surveyEstimate.minPrice)} – {usd(surveyEstimate.maxPrice)}</p>
          {surveyEstimate.belowFloor && (
            <p className="mt-3 text-sm text-muted-foreground">That incentive is below the {usd(surveyPricing.hourlyMin)}/hour minimum for a {surveyEstimate.minutes}-minute survey — priced at the minimum ({usd2(surveyEstimate.floorIncentive)} per participant) instead.</p>
          )}
          <p className="mt-3 text-sm text-muted-foreground">Priced like Prolific: participants are paid for their time ({usd(surveyPricing.hourlyMin)}–{usd(surveyPricing.hourlyRecommended)} per hour), plus a {surveyPricing.feePercent}% recruitment fee.</p>
        </div>
        <form onSubmit={onSubmit} className="space-y-5 rounded-3xl border border-border bg-card p-8 shadow-card">
          <Wrap label="Research title"><Input placeholder="e.g. Mental health and remote learning" value={title} onChange={(e) => setTitle(e.target.value)} /></Wrap>
          <div className="grid gap-5 sm:grid-cols-2">
            <Wrap label="Academic level">
              <Select value={level} onValueChange={setLevel}><SelectTrigger><SelectValue placeholder="Select level" /></SelectTrigger>
                <SelectContent>{["Undergraduate","Master's","PhD","Independent Researcher"].map(l => <SelectItem key={l} value={l}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </Wrap>
            <Wrap label="Institution"><Input placeholder="University / organization" value={institution} onChange={(e) => setInstitution(e.target.value)} /></Wrap>
            <Wrap label="Target participants"><Input placeholder="e.g. university students 18–25" value={target} onChange={(e) => setTarget(e.target.value)} /></Wrap>
            <Wrap label="Country / region"><Input placeholder="e.g. Global, East Africa, EU" value={region} onChange={(e) => setRegion(e.target.value)} /></Wrap>
            <Wrap label="Participants needed"><Input type="number" placeholder="e.g. 200" value={count} onChange={(e) => setCount(e.target.value)} /></Wrap>
            <Wrap label="Estimated completion time"><Input placeholder="e.g. 8 minutes" value={completionTime} onChange={(e) => setCompletionTime(e.target.value)} /></Wrap>
            <Wrap label="Incentive / payment per participant"><Input placeholder="e.g. $2" value={incentive} onChange={(e) => setIncentive(e.target.value)} /></Wrap>
            <Wrap label="Deadline"><Input type="date" min={todayISO()} value={deadline} onChange={(e) => setDeadline(e.target.value)} /></Wrap>
          </div>
          <Wrap label="Survey link"><Input type="url" placeholder="https://..." value={link} onChange={(e) => setLink(e.target.value)} /></Wrap>
          <Wrap label="Additional notes"><Textarea rows={4} placeholder="Eligibility criteria, exclusions, screening questions, etc." value={notes} onChange={(e) => setNotes(e.target.value)} /></Wrap>
          <label className="flex items-start gap-3 rounded-xl bg-muted/60 p-4 text-sm">
            <Checkbox checked={ethics} onCheckedChange={(v) => setEthics(Boolean(v))} className="mt-0.5" />
            <span>My research has ethics approval (or does not require one).</span>
          </label>
          <label className="flex items-start gap-3 rounded-xl bg-primary/5 p-4 text-sm">
            <Checkbox checked={consent} onCheckedChange={(v) => setConsent(Boolean(v))} className="mt-0.5" />
            <span>I will provide participants with informed consent, allow withdrawal at any time, and protect their privacy.</span>
          </label>
          <Button type="submit" size="lg" disabled={submitting} className="w-full gradient-hero text-primary-foreground shadow-elegant">{submitting ? "Submitting…" : "Launch recruitment"}</Button>
        </form>
        {isPaypalConfigured && submittedId !== undefined && (
          <div className="mt-6 space-y-4 rounded-3xl border border-border bg-card p-8 shadow-card">
            <h2 className="font-display text-2xl">Pay for your recruitment</h2>
            <p className="text-sm text-muted-foreground">
              Pay ${amount.toFixed(2)} USD now with a PayPal account or by card as a guest.
              That covers participant payments of ${surveyEstimate.payments.toFixed(2)} for{" "}
              {participantTotal} participant{participantTotal === 1 ? "" : "s"} at{" "}
              ${surveyEstimate.effectiveIncentive.toFixed(2)} each, plus the{" "}
              {surveyPricing.feePercent}% recruitment fee of ${surveyEstimate.fee.toFixed(2)}.
              Your final price is confirmed before recruitment begins and any difference is
              settled then. Payments are recorded as <strong>pending verification</strong>{" "}
              until our team confirms them with PayPal.
            </p>
            {paid ? (
              <p className="rounded-xl bg-primary/5 p-4 text-sm">Payment completed — pending verification. We'll email you once it is confirmed.</p>
            ) : (
              <div ref={paypalRef} />
            )}
          </div>
        )}
      </section>
      <PriceCalculator mode="survey" defaultService="Survey Participants" />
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
