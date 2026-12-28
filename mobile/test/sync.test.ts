/** What happens to a visit between her phone and the server. */
import { beforeEach, expect, it } from "vitest";

import { Offline, Refused, type Api } from "../src/api";
import { reason, sync, unsent, whenItReturns } from "../src/sync";
import type { Caseload, Visit } from "../src/types";
import { inOrder, lagosDate, makeVisit, missing } from "../src/visits";
import { memoryStore } from "./fakes";

const NOW = new Date("2026-12-28T10:00:00Z");
const place = { latitude: "9.076500", longitude: "7.398600", location_accuracy_metres: 12, location_captured_at: NOW.toISOString() };
const form = { client: "CL-1", infant: null, purpose: "ROUTINE", result: "COMPLETED", notes: " She is well. " } as const;
const caseload: Caseload = { server_time: NOW.toISOString(), staff_code: "MM-1", facility: "Demo", clients: [], tasks: [] };

/** A server that keeps what it is given, and can lose the network at any point. */
function server() {
  const kept = new Map<string, object>();
  const state = {
    kept,
    calls: [] as string[],
    refuse: {} as Record<string, object>,
    /** Fail when a call to this path starts, or after it has done its work. */
    dropBefore: "",
    dropAfter: "",
    caseload: caseload as Caseload | Refused,
    pages: [] as object[],
  };
  const api: Api = async <T,>(_method: string, path: string, body?: unknown) => {
    state.calls.push(path);
    if (state.dropBefore && path.includes(state.dropBefore)) throw new Offline();
    let answer: unknown;
    if (path.includes("push")) {
      const result = { accepted: [] as string[], duplicates: [] as string[], rejected: [] as object[] };
      for (const visit of (body as { visits: { id: string }[] }).visits) {
        if (state.refuse[visit.id]) result.rejected.push({ id: visit.id, errors: state.refuse[visit.id] });
        else if (kept.has(visit.id)) result.duplicates.push(visit.id);
        else {
          kept.set(visit.id, visit);
          result.accepted.push(visit.id);
        }
      }
      answer = result;
    } else if (path.includes("pull")) {
      answer = state.pages.shift() ?? { visits: [], has_more: false, next_since: "t1" };
    } else {
      if (state.caseload instanceof Refused) throw state.caseload;
      answer = state.caseload;
    }
    if (state.dropAfter && path.includes(state.dropAfter)) throw new Offline();
    return JSON.parse(JSON.stringify(answer)) as T;
  };
  return { ...state, state, api };
}

let store: ReturnType<typeof memoryStore>;
beforeEach(() => {
  store = memoryStore();
});
const add = (id: string, more: Partial<Visit> = {}) =>
  store.put({ [`visit:${id}`]: { ...makeVisit(form, place, id, NOW), ...more } });
const visit = (id: string) => store.get<Visit>(`visit:${id}`);
const run = (api: Api) => sync(store, api, "phone", "1.0.0", () => NOW);

it("sends a visit, and then keeps only the least of it", async () => {
  const { api, state } = server();
  await add("a");
  await run(api);
  expect(state.kept.get("a")).toMatchObject({ client: "CL-1", notes: "She is well.", latitude: "9.076500", visit_date: "2026-12-28" });
  expect(state.kept.get("a")).not.toHaveProperty("state");
  const kept = (await visit("a"))!;
  expect(kept.state).toBe("sent");
  expect(kept.notes).toBe("");
  expect(JSON.stringify([...store.all])).not.toContain("9.0765");
});

it("loses nothing without a network", async () => {
  const { api, state } = server();
  state.dropBefore = "push";
  await add("a");
  await expect(run(api)).rejects.toBeInstanceOf(Offline);
  expect(await visit("a")).toMatchObject({ state: "waiting", notes: "She is well.", latitude: "9.076500" });
  expect(await unsent(store)).toBe(1);
});

it("makes one visit when the answer is lost and the phone sends again", async () => {
  const { api, state } = server();
  state.dropAfter = "push";
  await add("a");
  await expect(run(api)).rejects.toBeInstanceOf(Offline);
  expect((await visit("a"))!.state).toBe("waiting");
  state.dropAfter = "";
  await run(api);
  expect(state.kept.size).toBe(1);
  expect((await visit("a"))!.state).toBe("sent");
});

it("keeps a sent visit as sent when the network drops later in the same run", async () => {
  const { api, state } = server();
  state.dropBefore = "pull";
  await add("a");
  await expect(run(api)).rejects.toBeInstanceOf(Offline);
  expect((await visit("a"))!.state).toBe("sent");
});

it("says why one visit was refused, and still sends the others", async () => {
  const { api, state } = server();
  state.refuse = { b: { visit_date: ["x"] } };
  await Promise.all(["a", "b", "c"].map((id) => add(id)));
  await run(api);
  expect((await visit("a"))!.state).toBe("sent");
  expect(await visit("b")).toMatchObject({ state: "refused", notes: "She is well." });
  expect((await visit("b"))!.problem).toContain("date");
  await run(api);
  expect(state.calls.filter((c) => c.includes("push"))).toHaveLength(1);
});

it("sends again when the fault was in the server", async () => {
  const { api, state } = server();
  state.refuse = { a: { server: ["DataError"] } };
  await add("a");
  await run(api);
  expect((await visit("a"))!.state).toBe("waiting");
});

it("sends a long backlog in parts", async () => {
  const { api, state } = server();
  for (let i = 0; i < 120; i += 1) await add(`v${i}`);
  await run(api);
  expect(state.kept.size).toBe(120);
  expect(state.calls.filter((c) => c.includes("push"))).toHaveLength(3);
});

it("reads every page of the history, and forgets what is old", async () => {
  const { api, state } = server();
  const row = (id: string, day: string) => ({ id, client: "CL-1", infant: null, purpose: "ROUTINE", result: "COMPLETED", visit_date: day, notes: "private", latitude: "9.1", longitude: "7.1", client_created_at: null, location_status: "VERIFIED" });
  state.pages = [
    { visits: [row("p1", "2026-12-01"), row("old", "2026-01-01")], has_more: true, next_since: "t/1+1" },
    { visits: [row("p2", "2026-12-20")], has_more: false, next_since: "t2" },
  ];
  await add("gone", { state: "sent", visit_date: "2026-02-01" });
  await run(api);
  expect(await visit("p1")).toMatchObject({ place: "VERIFIED", notes: "" });
  expect(await visit("p2")).not.toBeNull();
  expect([await visit("old"), await visit("gone")]).toEqual([null, null]);
  expect(state.calls).toContain("/visits/sync/pull/?since=t%2F1%2B1");
  expect(await store.get("since")).toBe("t2");
  expect(JSON.stringify([...store.all])).not.toContain("private");
});

it("forgets her families when she has left, and keeps the visits only she has", async () => {
  const { api, state } = server();
  await run(api);
  await add("sent", { state: "sent" });
  await add("mine", { state: "refused" });
  state.caseload = new Refused(403, "no");
  await expect(run(api)).rejects.toBeInstanceOf(Refused);
  expect(await store.get("caseload")).toBeNull();
  expect(await visit("sent")).toBeNull();
  expect(await visit("mine")).not.toBeNull();
});

it("runs one time when two things ask together", async () => {
  const { api, state } = server();
  await add("a");
  await Promise.all([run(api), run(api)]);
  expect(state.calls.filter((c) => c.includes("push"))).toHaveLength(1);
});

it("notices a phone with the wrong date", async () => {
  const { api, state } = server();
  expect((await run(api)).clockWrong).toBe(false);
  state.caseload = { ...caseload, server_time: "2026-12-28T10:30:00Z" };
  expect((await run(api)).clockWrong).toBe(true);
});

it("gives each refusal a next step", () => {
  expect(reason({ client: ["This client is assigned to another mentor mother."] })).toContain("another mentor mother");
  expect(reason({ client: ["does not exist"] })).toContain("does not know this family");
  expect(reason({ odd: ["?"] })).toContain("supervisor");
});

it("uses the day in Lagos, also just after midnight there", () => {
  expect(lagosDate(new Date("2026-12-28T23:30:00Z"))).toBe("2026-12-29");
});

it("asks for the three things a visit needs", () => {
  expect(missing({ ...form, client: "" })).toContain("family");
  expect(missing({ ...form, purpose: null })).toContain("why");
  expect(missing({ ...form, result: null })).toContain("what happened");
  expect(() => makeVisit({ ...form, result: null }, null, "x", NOW)).toThrow();
});

it("keeps the identifier and the place of a visit she corrects, and repairs a day in the future", () => {
  const wrong = makeVisit(form, place, "a", new Date("2027-01-10T10:00:00Z"));
  const right = makeVisit({ ...form, notes: "New words" }, null, "other", NOW, { ...wrong, state: "refused", problem: "p" });
  expect(right).toMatchObject({ id: "a", latitude: "9.076500", notes: "New words", state: "waiting", visit_date: "2026-12-28" });
  expect(right.problem).toBeUndefined();
});

it("puts the visits that need her first", () => {
  const make = (id: string, state: Visit["state"]) => ({ ...makeVisit(form, null, id, NOW), state });
  expect(inOrder([make("s", "sent"), make("w", "waiting"), make("r", "refused")]).map((v) => v.id)).toEqual(["r", "w", "s"]);
});

describe("the network returns", () => {
  it("is noticed when she opened the app with none", () => {
    let calls = 0;
    const heard = whenItReturns(() => calls++);
    heard(true);
    expect(calls).toBe(1);
    heard(true);
    expect(calls).toBe(1);
    heard(false);
    heard(true);
    expect(calls).toBe(2);
  });
});
