/** Stands in for the phone when the screens are tested in a browser. Not shipped. */

import type { Place } from "./native";
import type { Secrets, Store } from "./types";

const box = window.sessionStorage;

export const secrets: Secrets = {
  get: async (key) => box.getItem(`s.${key}`),
  set: async (key, value) => (value === null ? box.removeItem(`s.${key}`) : box.setItem(`s.${key}`, value)),
};
export const uuid = () => crypto.randomUUID();
export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
export const hash = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))).join();

const store: Store = {
  get: async (key) => JSON.parse(box.getItem(`d.${key}`) ?? "null"),
  list: async <T,>(prefix: string) =>
    Object.keys(box)
      .filter((key) => key.startsWith(`d.${prefix}`))
      .map((key) => JSON.parse(box.getItem(key)!) as T),
  put: async (entries) => {
    for (const [key, value] of Object.entries(entries)) {
      if (value === null) box.removeItem(`d.${key}`);
      else box.setItem(`d.${key}`, JSON.stringify(value));
    }
  },
};
export const openStore = async () => store;

export async function findPlace(): Promise<Place> {
  await new Promise((done) => setTimeout(done, 700));
  const kind = box.getItem("test.place") ?? "found";
  if (kind !== "found") return { kind } as Place;
  return {
    kind,
    position: {
      latitude: "9.076500", longitude: "7.398600",
      location_accuracy_metres: Number(box.getItem("test.accuracy") ?? 14),
      location_captured_at: new Date().toISOString(),
    },
  };
}
export function onConnected(callback: () => void) {
  window.addEventListener("online", callback);
  return () => window.removeEventListener("online", callback);
}
export function defineBackground() {}
export async function startBackground() {}
export async function hideScreen() {}
