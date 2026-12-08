import { createFileRoute } from "@tanstack/react-router";
import { PageShell, PageHeader } from "@/components/PageShell";
import { PrivacyContent } from "@/components/LegalContent";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — StudyHuman" },
      { name: "description", content: "How StudyHuman collects, uses, and protects your personal information." },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <PageShell>
      <PageHeader
        eyebrow="Legal"
        title="Privacy Policy"
        description="What we collect, why we collect it, and the choices you have."
      />
      <section className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        <PrivacyContent />
      </section>
    </PageShell>
  );
}
