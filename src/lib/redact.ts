/**
 * Contact-detail redaction — the platform's privacy rule in one
 * pure function, mirrored line-for-line in the static edition
 * (docs/index.html).
 *
 * StudyHuman parties never exchange personal contact details:
 * wherever text crosses from one party to the other — chat
 * messages, order descriptions shown to writers, file names, and
 * the stored copy of readable uploaded documents — email
 * addresses, phone numbers, and off-platform contact links are
 * replaced with "[contact removed]" and the content still flows.
 * Nothing is blocked and nothing is silently edited without the
 * caller knowing: the return value reports how many spans were
 * removed so the UI can tell the sender.
 *
 * Phone detection is deliberately conservative to avoid eating
 * legitimate numbers (dates, prices, quantities): a candidate
 * must carry 9–15 digits (7–15 with an explicit leading +), or be
 * a 10-digit local number starting with 0.
 */

export const CONTACT_REMOVED = "[contact removed]";

export interface RedactionResult {
  text: string;
  redactions: number;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const LINK_RE =
  /(?:https?:\/\/)?(?:www\.)?(?:wa\.me|t\.me|telegram\.me|chat\.whatsapp\.com)\/\S+/gi;
const INTL_PHONE_RE = /\+\d[\d\s().-]{5,}\d/g;
const GROUPED_PHONE_RE = /(?:\b\d{2,4}[\s-]){2,}\d{2,4}\b/g;
const LOCAL_PHONE_RE = /\b0\d{9}\b/g;
const LONG_DIGITS_RE = /\b\d{10,15}\b/g;

function digitCount(s: string): number {
  return (s.match(/\d/g) || []).length;
}

function replaceValidated(
  text: string,
  re: RegExp,
  valid: (match: string) => boolean,
): RedactionResult {
  let redactions = 0;
  const out = text.replace(re, (m) => {
    if (!valid(m)) return m;
    redactions++;
    return CONTACT_REMOVED;
  });
  return { text: out, redactions };
}

/** Every contact-detail span the detector finds in `text`. */
export function findContacts(text: string): string[] {
  const found: string[] = [];
  const collect = (re: RegExp, valid: (m: string) => boolean) => {
    for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
      if (valid(m[0])) found.push(m[0]);
    }
  };
  collect(EMAIL_RE, () => true);
  collect(LINK_RE, () => true);
  collect(INTL_PHONE_RE, (m) => {
    const n = digitCount(m);
    return n >= 7 && n <= 15;
  });
  collect(GROUPED_PHONE_RE, (m) => {
    const n = digitCount(m);
    return n >= 9 && n <= 15;
  });
  collect(LOCAL_PHONE_RE, () => true);
  collect(LONG_DIGITS_RE, () => true);
  return found;
}

export function containsContact(text: string): boolean {
  return findContacts(text).length > 0;
}

/**
 * Returns `text` with every contact-detail span replaced by
 * "[contact removed]", plus the number of spans removed.
 * Idempotent: the replacement text itself matches nothing.
 */
export function redactContacts(text: string): RedactionResult {
  if (!text) return { text: text ?? "", redactions: 0 };
  let total = 0;
  let out = text;
  const apply = (re: RegExp, valid: (m: string) => boolean) => {
    const r = replaceValidated(out, re, valid);
    out = r.text;
    total += r.redactions;
  };
  apply(EMAIL_RE, () => true);
  apply(LINK_RE, () => true);
  apply(INTL_PHONE_RE, (m) => {
    const n = digitCount(m);
    return n >= 7 && n <= 15;
  });
  apply(GROUPED_PHONE_RE, (m) => {
    const n = digitCount(m);
    return n >= 9 && n <= 15;
  });
  apply(LOCAL_PHONE_RE, () => true);
  apply(LONG_DIGITS_RE, () => true);
  return { text: out, redactions: total };
}
