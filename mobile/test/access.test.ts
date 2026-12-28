/** The PIN, the session, and the calls that carry it. */
import { afterEach, expect, it, vi } from "vitest";

import { makeApi, Offline, Refused, SessionEnded } from "../src/api";
import type { Cognito } from "../src/cognito";
import { checkPin, clearPin, hasPin, setPin, tooEasy } from "../src/pin";
import { demoAccount, pilotAccount } from "../src/session";
import { memorySecrets } from "./fakes";

const hash = async (text: string) => `#${[...text].reverse().join("")}`;
afterEach(() => vi.unstubAllGlobals());
const answer = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

it("opens with the right number only, and never stores it", async () => {
  const secrets = memorySecrets();
  await setPin(secrets, async () => "digest", "salt", "4829");
  expect([...secrets.all.values()].join()).not.toContain("4829");
  await setPin(secrets, hash, "salt", "4829");
  expect(await hasPin(secrets)).toBe(true);
  expect(await checkPin(secrets, hash, "1111")).toMatchObject({ ok: false, left: 9, waitSeconds: 0 });
  expect(await checkPin(secrets, hash, "4829")).toEqual({ ok: true });
  await clearPin(secrets);
  expect(await checkPin(secrets, hash, "4829")).toMatchObject({ ok: false, out: true });
});

it("makes a guesser wait, and after ten tries sends her to sign in", async () => {
  const secrets = memorySecrets();
  await setPin(secrets, hash, "salt", "4829");
  let now = 1_000;
  for (let i = 0; i < 4; i += 1) await checkPin(secrets, hash, "0001", now);
  expect(await checkPin(secrets, hash, "0001", now)).toMatchObject({ waitSeconds: 60 });
  // The right number does not help during the wait either.
  expect(await checkPin(secrets, hash, "4829", now + 1_000)).toMatchObject({ ok: false, waitSeconds: 59 });
  for (let i = 0; i < 5; i += 1) {
    now += 3_600_000;
    await checkPin(secrets, hash, "0001", now);
  }
  expect(await checkPin(secrets, hash, "4829", now + 3_600_000)).toMatchObject({ ok: false, out: true });
});

it("knows the numbers that everybody tries", () => {
  for (const pin of ["0000", "7777", "1234", "4321"]) expect(tooEasy(pin)).toBe(true);
  for (const pin of ["1357", "4829", "1123"]) expect(tooEasy(pin)).toBe(false);
});

it("renews an old token, and says so when the session is over", async () => {
  const secrets = memorySecrets();
  const renew = vi.fn(async () => ({ access: "new", refresh: "r", expires: Date.now() + 3_600_000 }) as never);
  const account = pilotAccount(secrets, { renew, revoke: async () => undefined } as unknown as Cognito);
  expect(await account.token()).toBeNull();
  await account.keep({ access: "old", refresh: "r", expires: Date.now() + 3_600_000 });
  expect(await account.token()).toBe("old");
  await account.keep({ access: "old", refresh: "r", expires: Date.now() + 1_000 });
  expect(await account.token()).toBe("new");
  renew.mockResolvedValueOnce(null as never);
  expect(await account.token(true)).toBeNull();
  await account.leave();
  expect(await account.signedIn()).toBe(false);
});

it("tries one time with a new token after a refusal, and then asks her to sign in", async () => {
  const used: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    used.push((init.headers as Record<string, string>).Authorization);
    return answer(401, {});
  });
  const api = makeApi("https://x", { token: async (renew) => (renew ? "b" : "a") });
  await expect(api("GET", "/me/")).rejects.toBeInstanceOf(SessionEnded);
  expect(used).toEqual(["Bearer a", "Bearer b"]);
});

it("does not mistake a hotspot page, a fault or silence for an answer", async () => {
  const api = makeApi("https://x", { token: async () => "a" });
  for (const reply of [() => answer(200, "<html>Buy data</html>"), () => answer(503, {}), () => answer(429, {})]) {
    vi.stubGlobal("fetch", async () => reply());
    await expect(api("GET", "/a/")).rejects.toBeInstanceOf(Offline);
  }
  vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Network request failed")));
  await expect(api("GET", "/a/")).rejects.toBeInstanceOf(Offline);
  vi.stubGlobal("fetch", async () => answer(403, { detail: "Not yours." }));
  await expect(api("GET", "/a/")).rejects.toMatchObject(new Refused(403, "Not yours."));
});

it("opens a new demonstration session by itself", async () => {
  let n = 0;
  vi.stubGlobal("fetch", async () => answer(200, { token: `t${(n += 1)}` }));
  const account = demoAccount(memorySecrets(), "https://x");
  expect(await account.token(true)).toBeNull();
  await account.enter();
  expect(await account.token()).toBe("t1");
  expect(await account.token(true)).toBe("t2");
});
