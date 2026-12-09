import { Link } from "@tanstack/react-router";
import { GraduationCap } from "lucide-react";

export function SiteFooter() {
  const cols = [
    {
      title: "Platform",
      links: [
        { to: "/", label: "About StudyHuman" },
        { to: "/pricing", label: "Pricing" },
        { to: "/become-helper", label: "Become an Expert" },
      ],
    },
    {
      title: "For Students",
      links: [
        { to: "/request-help", label: "Services" },
        { to: "/survey-recruitment", label: "Find survey participants" },
        { to: "/ai-writing-check", label: "AI Check & Humanizing" },
      ],
    },
    {
      title: "Support",
      links: [
        { to: "/messages", label: "Human Support" },
        { to: "/messages", label: "Contact" },
        { to: "/privacy", label: "Privacy Policy" },
        { to: "/terms", label: "Terms of Service" },
      ],
    },
  ] as const;

  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto max-w-[1440px] px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Link to="/" className="flex items-center gap-2">
              <div className="grid h-9 w-9 place-items-center rounded-xl gradient-hero text-primary-foreground">
                <GraduationCap className="h-5 w-5" />
              </div>
              <span className="text-lg font-semibold">StudyHuman</span>
            </Link>
            <p className="mt-4 max-w-sm text-sm text-muted-foreground">
              Ethical, human academic support for students worldwide — from high school to PhD.
            </p>
          </div>
          {cols.map((c) => (
            <div key={c.title}>
              <h4 className="font-sans text-sm font-semibold tracking-wide text-foreground">{c.title}</h4>
              <ul className="mt-4 space-y-3">
                {c.links.map((l, i) => (
                  <li key={i}>
                    <Link to={l.to} className="text-sm text-muted-foreground hover:text-foreground">{l.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-12 flex flex-col items-start justify-between gap-2 border-t border-border pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center">
          <p>© 2026 StudyHuman. All rights reserved.</p>
          <div className="flex items-center gap-4">
            <p>Made for learners worldwide.</p>
            <Link to="/admin" className="hover:text-foreground">Admin</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}