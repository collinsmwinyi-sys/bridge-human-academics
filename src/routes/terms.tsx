import { createFileRoute } from "@tanstack/react-router";
import { PageShell, PageHeader } from "@/components/PageShell";
import { TermsContent } from "@/components/LegalContent";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — StudyHuman" },
      { name: "description", content: "The terms that govern your use of StudyHuman, including our academic integrity rules." },
    ],
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <PageShell>
      <PageHeader
        eyebrow="Legal"
        title="Terms of Service"
        description="The rules for using StudyHuman — starting with academic integrity."
      />
      <section className="mx-auto max-w-3xl px-4 pb-16 sm:px-6">
        <TermsContent />
      </section>
    </PageShell>
  );
}
