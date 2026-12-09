import type { ReactNode } from "react";

/**
 * Legal page copy for StudyHuman.
 *
 * Written for what the product actually is: a marketplace that connects
 * learners with independent human helpers for essay and paper writing,
 * editing and proofreading, survey participants, PowerPoint presentations,
 * data analysis and maths, and AI check & humanizing.
 * The originality position is stated plainly: work is written by real
 * people, helpers never sit exams or impersonate a learner, and clients
 * remain responsible for how they use the work they receive.
 */

export const LEGAL_CONTACT_EMAIL = "hello@getstudyhuman.com";
export const LEGAL_LAST_UPDATED = "December 2026";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-2xl">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-muted-foreground">{children}</div>
    </section>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
}

export function PrivacyContent() {
  return (
    <div>
      <p className="text-[15px] leading-relaxed text-muted-foreground">
        StudyHuman ("we", "us") operates a marketplace that connects learners with independent human
        experts for essay and paper writing, editing and proofreading, survey participants,
        PowerPoint presentations, data analysis and maths, and AI check & humanizing. This policy
        explains what personal information we collect, why, and the choices you have. Questions
        about this policy can be sent to {LEGAL_CONTACT_EMAIL}.
      </p>

      <Section title="1. Information we collect">
        <p>We collect only what we need to run the marketplace:</p>
        <List
          items={[
            "Account details — your name, email address, country, and academic level when you register.",
            "Request details — the subject, level, deadline, instructions, and any files or text you share when asking for help, so an expert can understand and respond to your request.",
            "Expert application details — education, experience, areas of expertise, and rates, when you apply to become an expert.",
            "Messages — the conversations you have with experts and with our support team through the platform.",
            "Survey participation details — where you take part in a study, the responses and screening information the study requires, always under that study's informed-consent terms.",
            "Technical information — device, browser, and usage information needed to operate, secure, and improve the site.",
            "Payment information — payments are processed by payment providers. We receive confirmation and limited transaction details; we do not store full card numbers on our own systems.",
          ]}
        />
      </Section>

      <Section title="2. How we use your information">
        <List
          items={[
            "To match your request with a suitable human expert and to deliver the support you asked for.",
            "To communicate with you about your account, requests, and messages.",
            "To verify experts and to keep the marketplace safe and academically honest.",
            "To operate, maintain, and improve the service.",
            "To meet legal, accounting, and safety obligations.",
          ]}
        />
        <p>We do not sell your personal information.</p>
      </Section>

      <Section title="3. Who we share it with">
        <List
          items={[
            "The expert matched to your request receives the request details needed to help you — not your full account history.",
            "Researchers receive survey responses only as described in the study's consent information, and only for participants who opted in.",
            "Service providers that help us run StudyHuman (such as hosting, database, email, and payment providers), under their own privacy and security terms.",
            "Authorities, where we are legally required to share information or to protect people from harm.",
          ]}
        />
      </Section>

      <Section title="4. Survey participants">
        <p>
          Participation in any survey recruited through StudyHuman is voluntary and based on
          informed consent. You may withdraw at any time, as described in the study's own consent
          information. Researchers using the platform must protect participant privacy and may only
          use responses for the study described.
        </p>
      </Section>

      <Section title="5. Retention and security">
        <p>
          We keep personal information only for as long as needed for the purposes above, or as
          required by law, and then delete or anonymise it. We use access controls and reputable
          infrastructure providers to protect information, but no online service can guarantee
          absolute security.
        </p>
      </Section>

      <Section title="6. Your choices and rights">
        <p>
          You may ask us to access, correct, export, or delete your personal information, and you
          may object to or restrict certain uses. Contact us at {LEGAL_CONTACT_EMAIL} and we will
          respond within a reasonable time. You can also stop using the service and ask us to close
          your account at any time.
        </p>
      </Section>

      <Section title="7. Cookies">
        <p>
          We use the cookies and local storage needed for the site to work — for example to keep
          you signed in and to remember preferences such as the colour theme. We do not use
          third-party advertising trackers.
        </p>
      </Section>

      <Section title="8. Who the service is for">
        <p>
          StudyHuman supports learners from high school to PhD level. Learners under the age of
          majority in their country should use the service with the knowledge of a parent,
          guardian, or their school.
        </p>
      </Section>

      <Section title="9. Changes to this policy">
        <p>
          We may update this policy as the service develops. The current version will always be
          posted on this page, with the date it was last updated.
        </p>
      </Section>

      <p className="mt-10 text-sm text-muted-foreground">Last updated: {LEGAL_LAST_UPDATED}.</p>
    </div>
  );
}

export function TermsContent() {
  return (
    <div>
      <p className="text-[15px] leading-relaxed text-muted-foreground">
        These terms govern your use of StudyHuman, a marketplace that connects learners with
        independent human experts. By using the service you agree to them. If you do not agree,
        please do not use the service.
      </p>

      <Section title="1. What StudyHuman is">
        <p>
          StudyHuman connects learners with human experts for essay and paper writing, editing
          and proofreading, survey participants, PowerPoint presentations, data analysis and
          maths, and AI check & humanizing. Experts are independent providers, not employees
          of StudyHuman.
        </p>
      </Section>

      <Section title="2. Academic integrity — the core rule">
        <List
          items={[
            "Experts produce original work written by a real person: essays and papers written from scratch to your brief, editing and proofreading, presentations, data analysis and maths, and AI check & humanizing. Experts never sit exams or tests for anyone, and never impersonate a learner.",
            "You remain fully responsible for your own final submissions and for following your institution's academic integrity rules.",
            "Requests that ask an expert to sit an exam, impersonate you, or plagiarise existing work will be declined, and accounts involved may be closed.",
            "We do not guarantee grades, admissions, publication, or any other outcome.",
          ]}
        />
      </Section>

      <Section title="3. Accounts">
        <p>
          You must provide accurate information when registering and keep your login details
          secure. You are responsible for activity under your account. We may suspend or close
          accounts that breach these terms.
        </p>
      </Section>

      <Section title="4. Requests, matching, and pricing">
        <List
          items={[
            "Price estimates shown on the site are indicative. The final price for a request is confirmed with you before any paid work begins — you will never be charged for work you have not agreed to.",
            "Matching depends on expert availability and fit. We cannot guarantee a match for every request or deadline.",
            "Scope, deadline, and deliverables for a request are those agreed between you and your expert through the platform.",
          ]}
        />
      </Section>

      <Section title="5. Payments and refunds">
        <List
          items={[
            "Payment is arranged and confirmed before paid work starts, using the payment options we confirm with you for your request.",
            "If agreed work is not delivered as scoped, tell us promptly and we will review the case and, where appropriate, arrange rework by another expert or a refund of amounts paid for the undelivered work.",
            "Fees for work that has been delivered as agreed are not refundable simply because of a change of mind.",
          ]}
        />
      </Section>

      <Section title="6. Experts">
        <List
          items={[
            "Experts must hold the qualifications they claim, provide honest profiles, and follow the originality and fair-use rules in section 2 at all times.",
            "We review expert applications and credentials, but learners should still use their own judgement; an expert profile is not a guarantee of any outcome.",
            "Experts must keep learner information and materials confidential.",
          ]}
        />
      </Section>

      <Section title="7. Survey participant recruitment">
        <List
          items={[
            "Researchers must have ethics approval for their study where required, must provide clear informed-consent information, and must allow participants to withdraw at any time.",
            "Deceptive research designs and the collection of unnecessary sensitive personal data are not permitted.",
            "Participants take part voluntarily and are entitled to any incentive described in the study information.",
          ]}
        />
      </Section>

      <Section title="8. Acceptable use">
        <p>
          Do not use StudyHuman to break the law, infringe others' rights, harass anyone, upload
          material you do not have the right to share, or attempt to disrupt or misuse the
          platform.
        </p>
      </Section>

      <Section title="9. Your work and materials">
        <p>
          Your documents, drafts, and ideas remain yours. By sharing them through the platform you
          give us and your matched expert permission to view and work on them solely to provide
          the support you requested.
        </p>
      </Section>

      <Section title="10. Disclaimers and liability">
        <p>
          The service is provided "as is". To the maximum extent permitted by law, we are not
          liable for indirect or consequential losses arising from use of the service, and our
          total liability is limited to the amounts you paid us for the request in question.
          Nothing in these terms limits liability that cannot be limited by law.
        </p>
      </Section>

      <Section title="11. Changes and contact">
        <p>
          We may update these terms; the current version will always be posted on this page.
          These terms are governed by the laws of Kenya. Questions: {LEGAL_CONTACT_EMAIL}.
        </p>
      </Section>

      <p className="mt-10 text-sm text-muted-foreground">Last updated: {LEGAL_LAST_UPDATED}.</p>
    </div>
  );
}
