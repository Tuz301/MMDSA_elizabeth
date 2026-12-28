import type { Position, Purpose, Result, Visit } from "./types";

export interface VisitForm {
  client: string;
  infant: string | null;
  purpose: Purpose | null;
  result: Result | null;
  notes: string;
}

export const MAX_NOTES = 1000;
/** The server cannot judge a reading weaker than this. */
export const WEAK_METRES = 100;

/** 2026-12-28, in Lagos, whatever the phone is set to. */
export function lagosDate(now: Date): string {
  return new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10);
}

export function missing(form: VisitForm): string | null {
  if (!form.client) return "Choose a family.";
  if (!form.purpose) return "Say why you went.";
  if (!form.result) return "Say what happened.";
  return null;
}

/**
 * Make the record. The phone gives the identifier, so the same visit sent twice
 * is still one visit. A corrected visit keeps its identifier, its day and its
 * position: the correction is about the words and not about where she was.
 */
export function makeVisit(
  form: VisitForm,
  position: Position | null,
  id: string,
  now: Date,
  earlier?: Visit,
): Visit {
  const problem = missing(form);
  if (problem) throw new Error(problem);
  const place = position ?? {};
  return {
    ...(earlier ?? {
      id,
      visit_date: lagosDate(now),
      client_created_at: now.toISOString(),
      ...place,
    }),
    client: form.client,
    infant: form.infant,
    purpose: form.purpose!,
    result: form.result!,
    notes: form.notes.trim().slice(0, MAX_NOTES),
    // A day in the future is the usual reason for a refusal. She corrects the
    // phone, and the visit gets the right day.
    ...(earlier && earlier.visit_date > lagosDate(now) && { visit_date: lagosDate(now) }),
    state: "waiting",
    problem: undefined,
  };
}

/** Newest first, with the ones that need her at the top. */
export function inOrder(visits: Visit[]): Visit[] {
  const rank = { refused: 0, waiting: 1, sent: 2 };
  return [...visits].sort(
    (a, b) =>
      rank[a.state] - rank[b.state] ||
      b.visit_date.localeCompare(a.visit_date) ||
      b.client_created_at.localeCompare(a.client_created_at),
  );
}
