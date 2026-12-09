import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PageShell } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GraduationCap } from "lucide-react";
import { toast } from "sonner";
import { useState } from "react";
import { signInWithEmail } from "@/lib/data";

export const Route = createFileRoute("/login")({
  head: () => ({ meta: [{ title: "Log in — StudyHuman" }, { name: "description", content: "Secure login for StudyHuman students and experts." }]}),
  component: Login,
});

function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const result = await signInWithEmail(email, password);
    setBusy(false);
    if (!result.ok) return toast.error(result.error ?? "Sign-in failed — please try again.");
    toast.success(result.mode === "supabase" ? "Signed in — welcome back." : "Signed in (demo).");
    /* Land somewhere useful, like the static edition does. */
    navigate({ to: "/request-help" });
  };

  return (
    <PageShell>
      <section className="mx-auto flex max-w-md flex-col items-center px-4 py-16 sm:px-6">
        <div className="mb-6 grid h-12 w-12 place-items-center rounded-2xl gradient-hero text-primary-foreground shadow-elegant">
          <GraduationCap className="h-6 w-6" />
        </div>
        <h1 className="text-3xl">Welcome back</h1>
        <p className="mt-2 text-sm text-muted-foreground">Log in to your StudyHuman account.</p>
        <form
          onSubmit={onSubmit}
          className="mt-8 w-full space-y-4 rounded-3xl border border-border bg-card p-8 shadow-card"
        >
          <div className="space-y-2"><Label htmlFor="li-email">Email</Label><Input id="li-email" type="email" required placeholder="you@email.com" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div className="space-y-2">
            {/* No self-service password reset exists yet, so there is
                deliberately no "Forgot password?" link here (it used to
                point back at this page). */}
            <Label htmlFor="li-password">Password</Label>
            <Input id="li-password" type="password" required placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <Button type="submit" size="lg" disabled={busy} className="w-full gradient-hero text-primary-foreground shadow-elegant">{busy ? "Signing in…" : "Log in"}</Button>
          <p className="text-center text-sm text-muted-foreground">New here? <Link to="/register" className="font-medium text-primary">Create an account</Link></p>
        </form>
      </section>
    </PageShell>
  );
}
