import { createFileRoute } from "@tanstack/react-router";
import { PageShell, PageHeader } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { cloneElement, isValidElement, useId, useState } from "react";

export const Route = createFileRoute("/become-helper")({
  head: () => ({ meta: [{ title: "Become an expert — StudyHuman" }, { name: "description", content: "Apply to join StudyHuman as a verified academic expert." }]}),
  component: Page,
});

function Page() {
  const [agree, setAgree] = useState(false);
  const [sent, setSent] = useState(false);
  return (
    <PageShell>
      <PageHeader eyebrow="Apply as an expert" title="Share your expertise. Help students learn ethically." description="Writers, editors, analysts, and academic mentors — join our verified global community." />
      <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        {/* Helper applications have no backend table yet, so — exactly
            like the static edition — the form validates and then says
            applications are not open online yet. It must never claim an
            application was submitted when nothing was stored. */}
        <form onSubmit={(e) => { e.preventDefault(); if (!agree) return toast.error("Please accept the expert policy."); setSent(true); }} className="space-y-5 rounded-3xl border border-border bg-card p-8 shadow-card">
          <div className="grid gap-5 sm:grid-cols-2">
            <Wrap label="Full name"><Input required /></Wrap>
            <Wrap label="Email"><Input required type="email" /></Wrap>
            <Wrap label="Country"><Input required /></Wrap>
            <Wrap label="Highest education level">
              <Select><SelectTrigger><SelectValue placeholder="Select level" /></SelectTrigger>
                <SelectContent>{["Bachelor's","Master's","PhD","Postdoc","Professional"].map(l => <SelectItem key={l} value={l}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </Wrap>
          </div>
          <Wrap label="Areas of expertise"><Input spellCheck placeholder="e.g. Statistics, English Literature, Public Health" /></Wrap>
          <Wrap label="Experience"><Textarea rows={4} spellCheck placeholder="Briefly describe your writing, editing, analysis, or research experience." /></Wrap>
          <Wrap label="Preferred services"><Input spellCheck placeholder="e.g. Essay Writing, Editing, Data Analysis" /></Wrap>
          <div className="grid gap-5 sm:grid-cols-2">
            <Wrap label="Hourly rate (USD)"><Input type="number" placeholder="e.g. 25" /></Wrap>
            <Wrap label="Project rate (optional)"><Input type="number" placeholder="e.g. 150" /></Wrap>
          </div>
          <p className="rounded-2xl border border-dashed border-border bg-muted/40 px-6 py-5 text-sm text-muted-foreground">
            Please have your CV / resume (PDF or DOCX) ready — your expert will ask you to share it once applications open. This form can't take file uploads yet.
          </p>
          <label className="flex items-start gap-3 rounded-xl bg-primary/5 p-4 text-sm">
            <Checkbox checked={agree} onCheckedChange={(v) => setAgree(Boolean(v))} className="mt-0.5" />
            <span>I agree to StudyHuman's original-work policy — I will produce original work of my own, never plagiarise, and never impersonate a student in an exam or test.</span>
          </label>
          <Button type="submit" size="lg" className="w-full gradient-hero text-primary-foreground shadow-elegant">Submit application</Button>
          {sent && (
            <p className="rounded-xl bg-muted/60 p-4 text-sm" role="status">
              Expert applications open very soon — we're finishing our setup. Please check back shortly. Nothing was sent.
            </p>
          )}
        </form>
      </section>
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
