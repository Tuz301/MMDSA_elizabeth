/**
 * Sends what waits, then fetches what is new.
 *
 * A visit is marked as sent only when the server names it. If the network drops
 * before the answer, the visit goes again with the same identifier, and the
 * server recognises it.
 */

import { Refused, type Api } from "./api";
import type { Caseload, Store, Visit, VisitRecord } from "./types";
import { lagosDate } from "./visits";

const BATCH = 50;
/** A visit the server has stays on the phone this long, for her to look back. */
const KEEP_DAYS = 60;
/** More than this, and visits can get the wrong day. */
const CLOCK_LIMIT_MS = 10 * 60_000;

export interface SyncState {
  at: string;
  /** Set when the clock of the phone is wrong. */
  clockWrong: boolean;
}

interface PushAnswer {
  accepted: string[];
  duplicates: string[];
  rejected: { id: string; errors: Record<string, unknown> }[];
}
interface PullRow extends Omit<VisitRecord, "client_created_at"> {
  client_created_at: string | null;
  location_status: string;
}
interface PullAnswer {
  visits: PullRow[];
  has_more: boolean;
  next_since: string;
}

/** Why the server refused a visit, in words that say what to do. */
export function reason(errors: Record<string, unknown>): string {
  const all = JSON.stringify(errors);
  if ("visit_date" in errors) return "The date is wrong. Correct the date on your phone, then save again.";
  if ("infant" in errors) return "This child is not in this family. Choose the child again.";
  if (all.includes("another mentor mother")) return "This family is now with another mentor mother. Tell your supervisor.";
  if ("client" in errors) return "MMDSA does not know this family. Tell your supervisor.";
  return "MMDSA could not accept this visit. Tell your supervisor.";
}

/** The least the phone needs after the server has the visit. */
function asSent(visit: Visit): Visit {
  const { id, client, infant, purpose, result, visit_date, client_created_at, place } = visit;
  return { id, client, infant, purpose, result, visit_date, client_created_at, place, notes: "", state: "sent" };
}

async function push(store: Store, api: Api, device: string, version: string) {
  const waiting = (await store.list<Visit>("visit:")).filter((v) => v.state === "waiting");
  for (let i = 0; i < waiting.length; i += BATCH) {
    const batch = waiting.slice(i, i + BATCH);
    const answer = await api<PushAnswer>("POST", "/visits/sync/push/", {
      device_id: device,
      app_version: version,
      visits: batch.map(({ state: _s, problem: _p, place: _l, ...record }) => record),
    });
    const kept = new Set([...answer.accepted, ...answer.duplicates]);
    const refused = new Map(answer.rejected.map((r) => [r.id, r.errors]));
    const changes: Record<string, Visit> = {};
    for (const visit of batch) {
      const errors = refused.get(visit.id);
      if (kept.has(visit.id)) changes[`visit:${visit.id}`] = asSent(visit);
      // A fault of the server itself is not hers to correct. It goes again.
      else if (errors && !("server" in errors)) {
        changes[`visit:${visit.id}`] = { ...visit, state: "refused", problem: reason(errors) };
      }
    }
    await store.put(changes);
  }
}

async function pull(store: Store, api: Api, now: Date) {
  const oldest = lagosDate(new Date(now.getTime() - KEEP_DAYS * 86_400_000));
  let since = await store.get<string>("since");
  for (let page = 0; page < 20; page += 1) {
    const answer = await api<PullAnswer>(
      "GET",
      `/visits/sync/pull/${since ? `?since=${encodeURIComponent(since)}` : ""}`,
    );
    const entries: Record<string, unknown> = {};
    for (const row of answer.visits) {
      if (row.visit_date < oldest) continue;
      entries[`visit:${row.id}`] = asSent({
        ...row,
        client_created_at: row.client_created_at ?? row.visit_date,
        place: row.location_status,
        state: "sent",
      });
    }
    since = answer.next_since;
    await store.put({ ...entries, since });
    if (!answer.has_more) break;
  }
  const old = (await store.list<Visit>("visit:")).filter(
    (v) => v.state === "sent" && v.visit_date < oldest,
  );
  await store.put(Object.fromEntries(old.map((v) => [`visit:${v.id}`, null])));
}

/** Everything but the visits that only this phone has. */
export async function forgetServerData(store: Store) {
  const sent = (await store.list<Visit>("visit:")).filter((v) => v.state === "sent");
  await store.put({
    ...Object.fromEntries(sent.map((v) => [`visit:${v.id}`, null])),
    caseload: null,
    since: null,
    synced: null,
  });
}

export async function unsent(store: Store): Promise<number> {
  return (await store.list<Visit>("visit:")).filter((v) => v.state !== "sent").length;
}

let running: Promise<SyncState> | null = null;

/** One at a time. A second call waits for the first and gets its answer. */
export function sync(
  store: Store,
  api: Api,
  device: string,
  version: string,
  now: () => Date = () => new Date(),
): Promise<SyncState> {
  running ??= (async () => {
    try {
      // First: visits must leave the phone even if the rest fails.
      await push(store, api, device, version);
      await pull(store, api, now());
      const caseload = await api<Caseload>("GET", "/visits/sync/caseload/");
      const state = {
        at: now().toISOString(),
        clockWrong:
          Math.abs(now().getTime() - Date.parse(caseload.server_time)) > CLOCK_LIMIT_MS,
      };
      await store.put({ caseload, synced: state });
      return state;
    } catch (error) {
      // She left the programme, or the account was stopped. The families go.
      if (error instanceof Refused && error.status === 403) await forgetServerData(store);
      throw error;
    } finally {
      running = null;
    }
  })();
  return running;
}

/**
 * Calls back when a network comes. It starts as if there were none: if she
 * opens the app with no network, the phone reports only the change that follows.
 */
export function whenItReturns(callback: () => void) {
  let before = false;
  return (now: boolean) => {
    if (now && !before) callback();
    before = now;
  };
}
