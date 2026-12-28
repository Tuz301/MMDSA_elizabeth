/**
 * Display helpers.
 *
 * displayName is the privacy rule made visible: a record's name field is
 * optional because the server prunes it for roles outside the identifier
 * set, and every screen renders through this helper so the code-only view is
 * a designed state, never a blank cell.
 */

const LAGOS = "Africa/Lagos";

export function displayName(
  record: { full_name?: string; given_name?: string },
  code: string,
): string {
  return record.full_name ?? record.given_name ?? code;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: LAGOS,
  }).format(new Date(value));
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: LAGOS,
  }).format(new Date(value));
}

export function greeting(now: Date = new Date()): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: LAGOS }).format(now),
  );
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/** "20 h ago" or "3 days ago", for how long something has waited. */
export function ago(value: string, now: Date = new Date()): string {
  const hours = Math.max(0, (now.getTime() - new Date(value).getTime()) / 3_600_000);
  if (hours < 1) return "just now";
  if (hours < 48) return `${Math.floor(hours)} h ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

/** 14:05, in Lagos, from a millisecond timestamp. */
export function formatTime(value: number): string {
  return new Intl.DateTimeFormat("en-NG", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: LAGOS,
  }).format(new Date(value));
}

const WORDS: Record<string, string> = {
  LTFU: "Lost to follow-up",
  NEG_DISCHARGED: "HIV negative, discharged",
  POS_ON_ART: "HIV positive, on treatment",
  POS_NOT_LINKED: "HIV positive, not yet on treatment",
  MISSED_APPT: "Missed appointment",
  EID_REMINDER: "Test reminder",
  ART_LINKAGE: "Treatment linkage",
  ABSENT: "Client absent",
  MOVED: "Household moved",
  NO_FIX: "No position",
  NO_REFERENCE: "No household point",
  LOW_ACCURACY: "Imprecise position",
  ANC: "Antenatal",
  PNC: "Postnatal",
  LABOUR: "In labour",
  NONE: "Not pregnant",
  WEEK_6: "6 weeks",
  MONTH_9: "9 months",
  MONTH_18: "18 months",
  UNSCHEDULED: "Repeat test",
};

/** A server value in words a supervisor uses: OUT_OF_RANGE → Out of range. */
export function words(value: string): string {
  const plain = value.replaceAll("_", " ").toLowerCase();
  return WORDS[value] ?? plain.charAt(0).toUpperCase() + plain.slice(1);
}

/**
 * The term, if it can be a programme code, and otherwise nothing.
 *
 * Client, staff and sample codes hold a digit. An infant code can be eight
 * letters, always from B and never with I or O.
 */
export function asCode(term: string): string {
  const trimmed = term.trim();
  return /\d/.test(trimmed) || /^B[A-HJ-NP-Z2-9]{7}$/i.test(trimmed) ? trimmed : "";
}

/** "3 h left" / "5 h overdue" against a deadline, for the alert list. */
export function deadlineLabel(acknowledgeBy: string, now: Date = new Date()): string {
  const deltaHours = (new Date(acknowledgeBy).getTime() - now.getTime()) / 3_600_000;
  const rounded = Math.round(Math.abs(deltaHours) * 10) / 10;
  const amount = rounded >= 48 ? `${Math.round(rounded / 24)} d` : `${rounded} h`;
  return deltaHours >= 0 ? `${amount} left` : `${amount} overdue`;
}

export function formatHours(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${Math.round(value * 10) / 10} h`;
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value}%`;
}

/**
 * Today's date in Lagos as YYYY-MM-DD. new Date().toISOString() would give
 * the UTC date, which is yesterday between midnight and 01:00 local time —
 * and a clinical record dated yesterday is a data-quality incident.
 */
export function lagosToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: LAGOS,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
