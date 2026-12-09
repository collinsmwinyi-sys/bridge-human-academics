import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PageShell, PageHeader } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { cloneElement, isValidElement, useId, useState } from "react";
import { signUpWithEmail } from "@/lib/data";

export const Route = createFileRoute("/register")({
  head: () => ({ meta: [
    { title: "Create your student account — StudyHuman" },
    { name: "description", content: "Sign up as a student to access verified academic experts worldwide." },
  ]}),
  component: Register,
});

function Register() {
  const navigate = useNavigate();
  const [agree, setAgree] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [country, setCountry] = useState("");
  const [level, setLevel] = useState("");
  const [subjectArea, setSubjectArea] = useState("");
  const [helpNeeded, setHelpNeeded] = useState("");
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agree) return toast.error("Please accept the academic integrity policy.");
    setBusy(true);
    const result = await signUpWithEmail({ email, password, fullName, country, academicLevel: level, subjectArea, helpNeeded });
    setBusy(false);
    if (!result.ok) return toast.error(result.error ?? "Sign-up failed — please try again.");
    if (result.mode === "supabase" && result.needsEmailConfirmation) {
      return toast.success("Account created — check your email to confirm it, then log in.");
    }
    toast.success("Account created — welcome to StudyHuman!");
    navigate({ to: "/request-help" });
  };

  return (
    <PageShell>
      <PageHeader eyebrow="Student registration" title="Create your StudyHuman account" description="Create your account to request ethical, human academic support — guidance, tutoring, and feedback from real people." />
      <section className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <form
          onSubmit={onSubmit}
          className="space-y-5 rounded-3xl border border-border bg-card p-8 shadow-card"
        >
          <Field label="Full name"><Input required placeholder="Jane Doe" value={fullName} onChange={(e) => setFullName(e.target.value)} /></Field>
          <Field label="Email"><Input required type="email" placeholder="you@email.com" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Password"><Input required type="password" placeholder="At least 8 characters" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="Country"><Input required placeholder="e.g. Kenya" value={country} onChange={(e) => setCountry(e.target.value)} /></Field>
          <Field label="Academic level">
            <Select value={level} onValueChange={setLevel}><SelectTrigger><SelectValue placeholder="Select your level" /></SelectTrigger>
              <SelectContent>
                {["High School","Diploma","Undergraduate","Master's","PhD"].map(l => <SelectItem key={l} value={l}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Subject area"><Input required spellCheck placeholder="e.g. Biology, Economics" value={subjectArea} onChange={(e) => setSubjectArea(e.target.value)} /></Field>
          <Field label="Type of help needed"><Textarea spellCheck placeholder="Briefly describe what you're looking for" value={helpNeeded} onChange={(e) => setHelpNeeded(e.target.value)} /></Field>
          <label className="flex items-start gap-3 rounded-xl bg-muted/60 p-4 text-sm">
            <Checkbox checked={agree} onCheckedChange={(v) => setAgree(Boolean(v))} className="mt-0.5" />
            <span>I agree that StudyHuman provides ethical human academic support — guidance, tutoring, and feedback only, not completed assignments. I remain responsible for my own final submissions.</span>
          </label>
          <Button type="submit" size="lg" disabled={busy} className="w-full gradient-hero text-primary-foreground shadow-elegant">{busy ? "Creating account…" : "Create account"}</Button>
          <p className="text-center text-sm text-muted-foreground">Already have an account? <Link to="/login" className="font-medium text-primary">Log in</Link></p>
        </form>
      </section>
    </PageShell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  /* Associate the label with its control via a generated id. */
  const id = `f-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const child = isValidElement(children)
    ? cloneElement(children as React.ReactElement<Record<string, unknown>>, { id: (children as React.ReactElement<Record<string, unknown>>).props.id ?? id })
    : children;
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
      {child}
    </div>
  );
}
