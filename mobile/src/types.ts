export interface Family {
  code: string;
  last_visit: string | null;
  infants: { code: string; next_appointment: string | null }[];
}

export interface Task {
  text: string;
  urgent: boolean;
  client: string | null;
  infant: string | null;
}

export interface Caseload {
  server_time: string;
  staff_code: string;
  facility: string;
  clients: Family[];
  tasks: Task[];
}

export interface Position {
  latitude: string;
  longitude: string;
  location_accuracy_metres: number;
  location_captured_at: string;
}

/** What the server receives. */
export interface VisitRecord extends Partial<Position> {
  id: string;
  client: string;
  infant: string | null;
  purpose: Purpose;
  result: Result;
  visit_date: string;
  notes: string;
  client_created_at: string;
}

/**
 * waiting: only this phone has it.
 * sent:    the server has it. The phone keeps no notes and no position.
 * refused: the server says why, and she can correct it.
 */
export interface Visit extends VisitRecord {
  state: "waiting" | "sent" | "refused";
  problem?: string;
  place?: string;
}

export const PURPOSES = {
  ROUTINE: "Routine support",
  EID_REMINDER: "Remind of an appointment",
  MISSED_APPT: "Missed appointment",
  ART_LINKAGE: "Help to start treatment",
  TRACING: "Look for a family",
  POSTNATAL: "Support after birth",
} as const;
export type Purpose = keyof typeof PURPOSES;

export const RESULTS = {
  COMPLETED: "I met her",
  ABSENT: "She was not there",
  MOVED: "They moved away",
  REFUSED: "She did not want a visit",
  NOT_REACHED: "I could not reach the house",
} as const;
export type Result = keyof typeof RESULTS;

/** Small encrypted storage: a name, and any value that JSON can hold. */
export interface Store {
  get<T>(key: string): Promise<T | null>;
  list<T>(prefix: string): Promise<T[]>;
  /** All or nothing. A null removes the entry. */
  put(entries: Record<string, unknown>): Promise<void>;
}

/** The phone's protected key storage. */
export interface Secrets {
  get(key: string): Promise<string | null>;
  set(key: string, value: string | null): Promise<void>;
}
