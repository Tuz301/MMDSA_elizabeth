/**
 * The four numbers that open the app.
 *
 * The people in her house may know how to unlock her phone. This number is a
 * different one. After five wrong tries she waits, and after ten she must sign
 * in again. No visit is lost.
 */

import type { Secrets } from "./types";

const KEY = "mmdsa.pin";
const WAIT_AFTER = 5;
const OUT_AFTER = 10;

interface Kept {
  salt: string;
  hash: string;
  wrong: number;
  until: number;
}
export type Check = { ok: true } | { ok: false; left: number; waitSeconds: number; out: boolean };
export type Hash = (text: string) => Promise<string>;

/** Numbers that a person tries first. */
export function tooEasy(pin: string): boolean {
  const steps = [...pin].slice(1).map((c, i) => Number(c) - Number(pin[i]));
  return steps.every((s) => s === steps[0] && Math.abs(s) <= 1);
}

export async function setPin(secrets: Secrets, hash: Hash, salt: string, pin: string) {
  if (!/^\d{4}$/.test(pin)) throw new Error("Use four numbers.");
  const kept: Kept = { salt, hash: await hash(salt + pin), wrong: 0, until: 0 };
  await secrets.set(KEY, JSON.stringify(kept));
}

export async function hasPin(secrets: Secrets) {
  return (await secrets.get(KEY)) !== null;
}

export async function clearPin(secrets: Secrets) {
  await secrets.set(KEY, null);
}

export async function checkPin(secrets: Secrets, hash: Hash, pin: string, now = Date.now()): Promise<Check> {
  const text = await secrets.get(KEY);
  if (!text) return { ok: false, left: 0, waitSeconds: 0, out: true };
  const kept = JSON.parse(text) as Kept;
  if (kept.wrong >= OUT_AFTER) return { ok: false, left: 0, waitSeconds: 0, out: true };
  if (now < kept.until) {
    return { ok: false, left: OUT_AFTER - kept.wrong, waitSeconds: Math.ceil((kept.until - now) / 1000), out: false };
  }
  if ((await hash(kept.salt + pin)) === kept.hash) {
    await secrets.set(KEY, JSON.stringify({ ...kept, wrong: 0, until: 0 }));
    return { ok: true };
  }
  const wrong = kept.wrong + 1;
  const waitSeconds = wrong >= WAIT_AFTER ? 60 * (wrong - WAIT_AFTER + 1) : 0;
  await secrets.set(KEY, JSON.stringify({ ...kept, wrong, until: now + waitSeconds * 1000 }));
  return { ok: false, left: OUT_AFTER - wrong, waitSeconds, out: wrong >= OUT_AFTER };
}
