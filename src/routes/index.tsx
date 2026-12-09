import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  GraduationCap, BookOpen, PenLine, FlaskConical, Sigma, Presentation, Users,
  ShieldCheck, Sparkles, Globe2, Clock, CheckCircle2, ChevronRight,
  MessageSquare, FileText, ClipboardList, BadgeCheck, Gift, ArrowRight,
  Bot, UserCheck, Award,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageShell } from "@/components/PageShell";
import { PriceCalculator } from "@/components/PriceCalculator";
import { getCurrentUser, getMyProfileRole } from "@/lib/data";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "StudyHuman — Human Academic Support for Every Level of Learning" },
      { name: "description", content: "Connect with real human writers and experts for essays and papers written from scratch, editing, presentations, data analysis, and ethical survey recruitment — from high school to PhD." },
      { property: "og:title", content: "StudyHuman — Human Academic Support" },
      { property: "og:description", content: "Ethical, human academic support for students worldwide." },
    ],
  }),
  component: Home,
});

function Home() {
  /* A signed-in client lands on their own home — the dashboard
     with their greeting, orders and payments — instead of the
     sales homepage. Signed-out visitors, and signed-in experts,
     admins and staff, keep the sales page: experts have their
     own Jobs dashboard, staff/admin the admin panel. While the
     role is still loading (or can't be read) the visitor is
     treated as a client, the same fail-open rule as the static
     edition's client home. */
  const [isClient, setIsClient] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all([getCurrentUser(), getMyProfileRole()])
      .then(([user, role]) => {
        if (cancelled) return;
        setIsClient(!!user && role !== "helper" && role !== "admin" && role !== "staff");
      })
      .catch(() => {
        if (!cancelled) setIsClient(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (isClient) return <Navigate to="/dashboard" replace />;
  return (
    <PageShell>
      <ReferralBanner />
      <Hero />
      <TrustBar />
      <LiveStats />
      <Services />
      <HelperSpotlight />
      <HowMatchingWorks />
      <SurveyCTA />
      <PricingOverview />
      <Integrity />
      <FAQ />
      <FinalCTA />
    </PageShell>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0 -z-10 gradient-soft" />
      <div className="absolute -top-32 right-0 -z-10 h-[480px] w-[480px] rounded-full bg-primary/10 blur-3xl" />
      <div className="absolute -bottom-32 -left-20 -z-10 h-[420px] w-[420px] rounded-full bg-accent/15 blur-3xl" />
      <div className="mx-auto grid max-w-[1440px] items-center gap-12 px-4 pb-16 pt-6 sm:px-6 sm:pt-8 lg:grid-cols-[1.1fr_1fr] lg:px-8 lg:pb-20 lg:pt-10">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card/70 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur">
            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
            Real people. Original human work — never AI-generated.
          </div>
          <h1 className="mt-5 text-5xl leading-[1.05] sm:text-6xl lg:text-7xl">
            Get Real Human<br />
            <span className="italic text-primary">Academic Support</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg text-muted-foreground">
            StudyHuman connects students from high school to PhD level with verified human experts for essay and paper writing, editing and proofreading, survey participants, PowerPoint presentations, data analysis and maths, and AI check & humanizing.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg" className="gradient-hero text-primary-foreground shadow-elegant">
              <a href="#estimate-calculator">Estimate Price <ChevronRight className="ml-1 h-4 w-4" /></a>
            </Button>
            <Button
              size="lg"
              variant="outline"
              onClick={() => window.dispatchEvent(new Event("studyhuman:open-chat"))}
            >
              <MessageSquare className="mr-1 h-4 w-4" /> Chat With a Human
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/survey-recruitment">Find Survey Participants</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to="/become-helper">Become an Expert</Link>
            </Button>
          </div>
          <div className="mt-5 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
            <div className="flex items-center gap-2"><Clock className="h-3.5 w-3.5 text-accent" /> Human support available 24/7</div>
            <div className="flex items-center gap-2"><BadgeCheck className="h-3.5 w-3.5 text-success" /> Verified experts</div>
            <div className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5 text-primary" /> Price confirmed before work begins</div>
            <div className="flex items-center gap-2"><Bot className="h-3.5 w-3.5 text-primary" /> Written by humans — never AI-generated</div>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-6 text-sm text-muted-foreground">
            <div className="flex items-center gap-2"><Globe2 className="h-4 w-4 text-primary" /> Learners worldwide</div>
          </div>
        </div>
        <div id="estimate-calculator" className="scroll-mt-24">
          <PriceCalculator compact />
        </div>
      </div>
    </section>
  );
}

function ReferralBanner() {
  return (
    <div className="border-b border-border bg-card/60 backdrop-blur">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
        <div className="flex items-start gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <Gift className="h-4 w-4" />
          </div>
          <div className="text-sm">
            <span className="mr-2 inline-block rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-foreground">
              Referral Bonus
            </span>
            <span className="font-medium">Invite Friends. Earn Study Credits.</span>
            <span className="ml-2 hidden text-muted-foreground sm:inline">
              Share StudyHuman and earn <span className="font-medium text-foreground">credits worth 15%</span> of what your referred friend pays.
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <Link to="/referrals" className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            How referrals work
          </Link>
          <Button asChild size="sm" className="gradient-hero text-primary-foreground shadow-elegant">
            <Link to="/referrals">Get My Referral Link <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function TrustBar() {
  const items = ["High School", "Diploma", "Undergraduate", "Master's", "PhD", "Researchers"];
  return (
    <div className="border-y border-border bg-background py-6">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-center gap-x-10 gap-y-3 px-6 text-xs uppercase tracking-widest text-muted-foreground">
        <span>Support for every stage</span>
        {items.map((i) => <span key={i} className="font-semibold text-foreground/70">{i}</span>)}
      </div>
    </div>
  );
}

function HowItWorks() {
  const steps = [
    { n: "01", t: "Submit your request", d: "Tell us your level, subject, deadline, and what kind of guidance you need.", icon: ClipboardList },
    { n: "02", t: "Get matched with a human expert", d: "We connect you with a verified academic expert who fits your topic.", icon: Users },
    { n: "03", t: "Learn, refine, succeed", d: "Work together via chat, get feedback, and submit your own original work.", icon: Sparkles },
  ];
  return (
    <Section eyebrow="How it works" title="A clear path to better academic outcomes">
      <div className="grid gap-6 md:grid-cols-3">
        {steps.map((s) => (
          <div key={s.n} className="group relative rounded-2xl border border-border bg-card p-7 shadow-card transition-all hover:-translate-y-1 hover:shadow-elegant">
            <div className="flex items-center justify-between">
              <span className="font-serif text-3xl text-primary/40">{s.n}</span>
              <s.icon className="h-5 w-5 text-primary" />
            </div>
            <h3 className="mt-4 text-2xl">{s.t}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{s.d}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Levels() {
  const levels = [
    { t: "High School", d: "Core subjects, exam prep, study skills." },
    { t: "Diploma", d: "Coursework guidance, technical concepts, projects." },
    { t: "Undergraduate", d: "Essays, lab reports, citations, research methods." },
    { t: "Master's", d: "Thesis structure, literature reviews, data analysis." },
    { t: "PhD", d: "Dissertation coaching, methodology, publication support." },
  ];
  return (
    <Section eyebrow="Academic Levels" title="Support for every stage of learning">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {levels.map((l) => (
          <div key={l.t} className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <p className="font-display text-xl">{l.t}</p>
            <p className="mt-2 text-sm text-muted-foreground">{l.d}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Services() {
  const services = [
    { icon: PenLine, t: "Essay & Paper Writing", d: "Original essays and papers written from scratch by a human writer, to your brief." },
    { icon: Users, t: "Survey Participants", d: "Connect with willing, ethical participants worldwide." },
    { icon: FileText, t: "Editing & Proofreading", d: "Polish grammar, clarity, structure, and academic tone." },
    { icon: Presentation, t: "PowerPoint Presentations", d: "Clear, well-structured slides with speaker notes, built around your topic." },
    { icon: Sigma, t: "Data Analysis & Maths", d: "SPSS, R, Stata, Python, and maths — analysis worked through and explained." },
    { icon: ShieldCheck, t: "AI Check & Humanizing", d: "A human check for AI-like patterns, and humanizing that keeps your own voice." },
  ];
  return (
    <Section eyebrow="Services" title="Everything you need — ethically delivered">
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {services.map((s) => (
          <div key={s.t} className="group rounded-2xl border border-border bg-card p-6 shadow-card transition-all hover:-translate-y-0.5 hover:shadow-soft">
            <div className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><s.icon className="h-5 w-5" /></div>
            <p className="font-display text-xl">{s.t}</p>
            <p className="mt-2 text-sm text-muted-foreground">{s.d}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

function WhyHuman() {
  const reasons = [
    { t: "Real expertise", d: "Experts are verified academics, writers, and researchers — not chatbots." },
    { t: "Personalized guidance", d: "Feedback shaped to your level, topic, and goals." },
    { t: "Human, not AI", d: "Every piece of work is written and checked by a real person — never generated by AI." },
    { t: "Accountability", d: "Track conversations, deliverables, and milestones transparently." },
  ];
  return (
    <Section eyebrow="Why human support" title="Because learning still happens between people">
      <div className="grid gap-5 md:grid-cols-2">
        {reasons.map((r) => (
          <div key={r.t} className="flex gap-4 rounded-2xl border border-border bg-card p-6 shadow-card">
            <CheckCircle2 className="mt-1 h-5 w-5 shrink-0 text-success" />
            <div>
              <p className="font-display text-xl">{r.t}</p>
              <p className="mt-1 text-sm text-muted-foreground">{r.d}</p>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function SurveyCTA() {
  return (
    <Section>
      <div className="overflow-hidden rounded-3xl border border-border gradient-hero p-8 text-primary-foreground shadow-elegant sm:p-12">
        <div className="grid items-center gap-8 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary-foreground/80">Survey Participants</p>
            <h2 className="mt-3 text-3xl text-primary-foreground sm:text-4xl">Find real participants for your academic research</h2>
            <p className="mt-3 max-w-xl text-primary-foreground/85">
              Ethically recruit students and adults across countries — with informed consent, privacy protection, and clear incentives.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button asChild size="lg" variant="secondary" className="bg-card text-foreground hover:bg-card/90">
                <Link to="/survey-recruitment">Find Survey Participants</Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="border-primary-foreground/40 bg-transparent text-primary-foreground hover:bg-primary-foreground/10">
                <Link to="/">Ethical human academic support</Link>
              </Button>
            </div>
          </div>
          <div className="rounded-2xl bg-primary-foreground/10 p-5 backdrop-blur">
            {[
              { k: "Consent", v: "Informed, always" },
              { k: "Participation", v: "Voluntary — withdraw anytime" },
              { k: "Privacy", v: "Protected by design" },
            ].map((s) => (
              <div key={s.k} className="flex items-center justify-between border-b border-primary-foreground/10 py-3 last:border-0">
                <span className="text-sm text-primary-foreground/80">{s.k}</span>
                <span className="font-display text-xl">{s.v}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}

function PricingOverview() {
  const tiers = [
    { t: "Essay & Paper Writing", d: "Original writing from scratch, to your brief.", p: "Custom quote" },
    { t: "Editing & Proofreading", d: "Detailed academic feedback.", p: "Custom quote" },
    { t: "PowerPoint Presentations", d: "Slides and speaker notes.", p: "Custom quote" },
  ];
  return (
    <Section eyebrow="Pricing" title="Fair, transparent, scoped to your needs">
      <div className="grid gap-5 md:grid-cols-3">
        {tiers.map((t, i) => (
          <div key={t.t} className={`rounded-2xl border bg-card p-7 shadow-card ${i === 1 ? "border-primary/40 ring-1 ring-primary/20" : "border-border"}`}>
            <p className="font-display text-2xl">{t.t}</p>
            <p className="mt-2 text-sm text-muted-foreground">{t.d}</p>
            <p className="mt-4 font-display text-3xl text-primary">{t.p}</p>
          </div>
        ))}
      </div>
      <div className="mt-6 text-center">
        <div className="flex flex-wrap justify-center gap-3">
          <Button asChild className="gradient-hero text-primary-foreground shadow-soft">
            <a href="#estimate-calculator">Estimate Price</a>
          </Button>
          <Button asChild variant="outline"><Link to="/pricing">See full pricing</Link></Button>
        </div>
      </div>
    </Section>
  );
}

function Integrity() {
  return (
    <Section>
      <div className="rounded-3xl border border-border bg-card p-8 shadow-card sm:p-12">
        <div className="grid gap-8 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Ethical human academic support</p>
            <h2 className="mt-3 text-3xl sm:text-4xl">Original work, written by real people.</h2>
            <p className="mt-4 text-muted-foreground">
              StudyHuman's experts write original essays and papers from scratch, edit and proofread, build presentations, work through data analysis and maths, recruit survey participants, and check and humanize writing. Every piece of work is produced by a real person. You remain responsible for how you use the work you receive.
            </p>
            <Button asChild variant="link" className="mt-3 px-0">
              <Link to="/request-help">Learn How StudyHuman Works <ChevronRight className="h-4 w-4" /></Link>
            </Button>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {[
              "100% original — checked for plagiarism",
              "Written by humans — never AI-generated",
              "No exam impersonation",
              "No guaranteed grades",
              "Clear scope on every request",
              "Private and confidential",
            ].map((x) => (
              <li key={x} className="flex items-center gap-2 rounded-xl border border-border bg-background p-3 text-sm">
                <ShieldCheck className="h-4 w-4 text-primary" /> {x}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}


function FAQ() {
  const faqs = [
    { q: "Will you write my essay for me?", a: "Yes. A verified human writer writes your essay or paper from scratch, to your brief — original work, never AI-generated or copied. You remain responsible for how you use the work you receive." },
    { q: "Are experts real people?", a: "Yes. Every expert is verified through credentials and an experience review." },
    { q: "How do payments work?", a: "Every request starts with a free estimate. You confirm the scope and the final price before any paid work begins, and payment is arranged with you at that point — no surprise charges, and nothing is taken before you agree." },
    { q: "Can I get survey participants ethically?", a: "Yes. Our recruitment workflow includes informed consent, privacy controls, and optional ethics approval verification." },
  ];
  return (
    <Section eyebrow="FAQ" title="Answers to common questions">
      <div className="mx-auto max-w-3xl space-y-3">
        {faqs.map((f, i) => (
          <details key={i} className="group rounded-2xl border border-border bg-card p-5 shadow-card open:shadow-soft">
            <summary className="flex cursor-pointer items-center justify-between gap-4 list-none">
              <span className="font-display text-lg">{f.q}</span>
              <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
            </summary>
            <p className="mt-3 text-sm text-muted-foreground">{f.a}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}

function FinalCTA() {
  return (
    <Section>
      <div className="rounded-3xl border border-border bg-card p-10 text-center shadow-card sm:p-14">
        <h2 className="text-4xl sm:text-5xl">Ready to learn with a real human expert?</h2>
        <p className="mx-auto mt-3 max-w-xl text-muted-foreground">
          Create your free account and submit your first request in minutes. Real people. Real academic support.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button asChild size="lg" className="gradient-hero text-primary-foreground shadow-elegant">
            <a href="#estimate-calculator">Estimate Price</a>
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => window.dispatchEvent(new Event("studyhuman:open-chat"))}
          >
            <MessageSquare className="mr-1 h-4 w-4" /> Chat With a Human
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to="/survey-recruitment">Find Survey Participants</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to="/become-helper">Become an Expert</Link>
          </Button>
        </div>
        <div className="mt-5 flex flex-wrap justify-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><Clock className="h-3.5 w-3.5 text-accent" /> Human support 24/7</span>
          <span className="flex items-center gap-1.5"><BadgeCheck className="h-3.5 w-3.5 text-success" /> Verified experts</span>
          <span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-primary" /> Price confirmed before work begins</span>
          <span className="flex items-center gap-1.5"><Bot className="h-3.5 w-3.5 text-primary" /> Written by humans — never AI-generated</span>
        </div>
      </div>
    </Section>
  );
}

function Section({
  eyebrow, title, children,
}: { eyebrow?: string; title?: string; children: React.ReactNode }) {
  return (
    <section className="mx-auto max-w-[1440px] px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
      {(eyebrow || title) && (
        <div className="mb-8 max-w-2xl">
          {eyebrow && <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">{eyebrow}</p>}
          {title && <h2 className="mt-3 text-3xl sm:text-4xl">{title}</h2>}
        </div>
      )}
      {children}
    </section>
  );
}

// ensure MessageSquare import isn't dead-stripped warnings; not used directly above but kept for header.
void MessageSquare;

function LiveStats() {
  // Launch-stage honesty: no invented learner counts, ratings, or match
  // times. This band states what the service is, not numbers we don't have.
  const stats = [
    { icon: Users, k: "Real people — never AI-generated work", v: "100% human" },
    { icon: UserCheck, k: "Experts reviewed before they can help", v: "Verified" },
    { icon: BookOpen, k: "High school through to PhD", v: "5 levels" },
    { icon: ShieldCheck, k: "Original work — written for you by humans", v: "Integrity first" },
  ];
  return (
    <section className="border-b border-border bg-card/40">
      <div className="mx-auto grid max-w-[1440px] grid-cols-2 gap-4 px-4 py-10 sm:px-6 lg:grid-cols-4 lg:px-8">
        {stats.map((s) => (
          <div key={s.k} className="flex items-center gap-3 rounded-2xl border border-border bg-background p-4 shadow-card">
            <div className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10 text-primary">
              <s.icon className="h-5 w-5" />
            </div>
            <div>
              <p className="font-display text-2xl leading-none">{s.v}</p>
              <p className="mt-1 text-[11px] uppercase tracking-wider text-muted-foreground">{s.k}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function HelperSpotlight() {
  // Example profiles: StudyHuman is at launch stage, so these cards show
  // the kinds of specialists you can request — not real people, ratings,
  // or session counts. Real profiles replace them as helpers are verified.
  const helpers = [
    { name: "Research Methods Specialist", role: "Example profile · PhD-level support", tags: ["Literature Reviews", "APA", "Qualitative"] },
    { name: "Statistics & Data Coach", role: "Example profile · MSc-level support", tags: ["SPSS", "R", "Regression"] },
    { name: "Academic Writing Editor", role: "Example profile · MA-level support", tags: ["Editing", "Structure", "Clarity"] },
  ];
  return (
    <Section eyebrow="Meet the experts" title="Verified humans, not chatbots">
      <p className="-mt-4 mb-8 max-w-2xl text-sm text-muted-foreground">
        These example profiles show the kinds of specialists you can request. Real expert
        profiles — with names, backgrounds, and reviews — will appear here as experts complete
        verification and onboarding.
      </p>
      <div className="grid gap-5 md:grid-cols-3">
        {helpers.map((h) => (
          <div key={h.name} className="group flex flex-col rounded-2xl border border-border bg-card p-6 shadow-card transition-all hover:-translate-y-1 hover:border-primary/40 hover:shadow-elegant">
            <div className="flex items-center gap-3">
              <div className="grid h-12 w-12 place-items-center rounded-full gradient-hero text-primary-foreground">
                <GraduationCap className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="font-semibold">{h.name}</p>
                <p className="text-xs text-muted-foreground">{h.role}</p>
              </div>
              <span className="ml-auto flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                Example
              </span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {h.tags.map((t) => (
                <span key={t} className="rounded-full border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground">{t}</span>
              ))}
            </div>
            <div className="mt-5 flex items-center justify-between border-t border-border pt-4 text-sm">
              <span className="text-muted-foreground">Matched to your subject and level</span>
              <Award className="h-4 w-4 text-primary" />
            </div>
            <div className="mt-5 flex flex-col gap-2">
              <Button asChild size="sm" className="w-full gradient-hero text-primary-foreground shadow-soft">
                <Link to="/request-help">Request this expert</Link>
              </Button>
              <Link
                to="/request-help"
                className="text-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                View profile
              </Link>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-6 text-center">
        <Button asChild variant="outline"><Link to="/request-help">Browse verified experts</Link></Button>
      </div>
    </Section>
  );
}

function HowMatchingWorks() {
  const steps = [
    { n: "01", t: "Tell us what you need", d: "Share your subject, level, deadline, and the type of support.", icon: ClipboardList },
    { n: "02", t: "See an instant estimate", d: "Get a transparent price before you commit.", icon: Sigma },
    { n: "03", t: "Match with a verified human expert", d: "We connect you to a real expert who fits your topic.", icon: UserCheck },
    { n: "04", t: "Confirm scope, deadline, and price", d: "Approve the plan and the final price before any work begins.", icon: ShieldCheck },
  ];
  return (
    <Section eyebrow="How matching works" title="From request to real human help in minutes">
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s) => (
          <div key={s.n} className="relative rounded-2xl border border-border bg-card p-6 shadow-card transition-all hover:-translate-y-0.5 hover:shadow-soft">
            <div className="flex items-center justify-between">
              <span className="font-serif text-2xl text-primary/40">{s.n}</span>
              <s.icon className="h-5 w-5 text-primary" />
            </div>
            <h3 className="mt-3 font-display text-lg">{s.t}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{s.d}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

