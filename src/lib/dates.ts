/* Date helpers shared by the request-style forms: deadlines and
   target dates must be real dates, today or later — the same rule the
   static edition enforces (docs/index.html dateOk). */

export function todayISO(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** True when the value is a YYYY-MM-DD date before today. Empty is fine (fields are optional). */
export function isPastDate(value: string): boolean {
  if (!value) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return true;
  return value < todayISO();
}
