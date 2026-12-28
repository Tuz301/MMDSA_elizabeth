/**
 * Everything that only a phone can do. native.web.ts stands in for it when the
 * screens are tested in a browser.
 */

import * as BackgroundTask from "expo-background-task";
import * as Crypto from "expo-crypto";
import * as Location from "expo-location";
import * as Network from "expo-network";
import * as ScreenCapture from "expo-screen-capture";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import * as TaskManager from "expo-task-manager";

import type { Position, Secrets, Store } from "./types";

export const secrets: Secrets = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) =>
    value === null ? SecureStore.deleteItemAsync(key) : SecureStore.setItemAsync(key, value),
};

export const uuid = Crypto.randomUUID;
export const randomBytes = Crypto.getRandomBytes;
export const hash = (text: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);

const FILE = "mmdsa.db";
const KEY = "mmdsa.key";
let opened: Promise<Store> | null = null;

/** The records, encrypted with a key that never leaves the phone. */
export function openStore(): Promise<Store> {
  opened ??= open().catch((error) => {
    opened = null;
    throw error;
  });
  return opened;
}

async function open(): Promise<Store> {
  let key = await SecureStore.getItemAsync(KEY);
  if (!key) {
    // A file without its key can never be read again.
    await SQLite.deleteDatabaseAsync(FILE).catch(() => undefined);
    key = Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, "0")).join("");
    await SecureStore.setItemAsync(KEY, key);
  }
  const db = await SQLite.openDatabaseAsync(FILE);
  // Without SQLCipher the next line does nothing and says nothing, and the
  // records would lie on the phone in clear text.
  if (!(await db.getFirstAsync("PRAGMA cipher_version"))) {
    throw new Error("This build cannot encrypt the records.");
  }
  await db.execAsync(`PRAGMA key = "x'${key}'"`);
  await db.execAsync("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");

  return {
    async get<T>(k: string) {
      const row = await db.getFirstAsync<{ v: string }>("SELECT v FROM kv WHERE k = ?", k);
      return row ? (JSON.parse(row.v) as T) : null;
    },
    async list<T>(prefix: string) {
      const rows = await db.getAllAsync<{ v: string }>(
        "SELECT v FROM kv WHERE k >= ? AND k < ?", prefix, `${prefix}\uffff`,
      );
      return rows.map((row) => JSON.parse(row.v) as T);
    },
    // Synchronous on purpose: nothing else can write between two of these lines.
    async put(entries) {
      db.withTransactionSync(() => {
        for (const [k, value] of Object.entries(entries)) {
          if (value === null) db.runSync("DELETE FROM kv WHERE k = ?", k);
          else db.runSync("INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)", k, JSON.stringify(value));
        }
      });
    },
  };
}

export type Place =
  | { kind: "found"; position: Position }
  | { kind: "denied" | "off" | "none" | "mocked" };

const GOOD_METRES = 30;
const LOOK_MS = 25_000;

/**
 * Where the phone is now. It listens until the reading is good or the time is
 * over, and takes the best one. The first reading is often a kilometre wrong.
 */
export async function findPlace(): Promise<Place> {
  const { granted } = await Location.requestForegroundPermissionsAsync();
  if (!granted) return { kind: "denied" };
  if (!(await Location.hasServicesEnabledAsync())) return { kind: "off" };

  const started = Date.now();
  let best: Location.LocationObject | null = null;
  let watching: Location.LocationSubscription | null = null;
  await new Promise<void>((done) => {
    const timer = setTimeout(done, LOOK_MS);
    Location.watchPositionAsync(
      // Without the last line Google covers the form with its own question, which needs a network.
      {
        accuracy: Location.Accuracy.Highest, timeInterval: 1000, distanceInterval: 0,
        mayShowUserSettingsDialog: false,
      },
      (reading) => {
        // The phone first repeats an old reading, which can be from her home.
        if (reading.timestamp < started - 60_000) return;
        if (!best || (reading.coords.accuracy ?? 1e9) < (best.coords.accuracy ?? 1e9)) best = reading;
        if ((best.coords.accuracy ?? 1e9) <= GOOD_METRES) {
          clearTimeout(timer);
          done();
        }
      },
    ).then(
      (subscription) => {
        watching = subscription;
      },
      () => {
        clearTimeout(timer);
        done();
      },
    );
  });
  (watching as Location.LocationSubscription | null)?.remove();

  const found = best as Location.LocationObject | null;
  if (!found) return { kind: "none" };
  if (found.mocked) return { kind: "mocked" };
  return {
    kind: "found",
    position: {
      latitude: found.coords.latitude.toFixed(6),
      longitude: found.coords.longitude.toFixed(6),
      location_accuracy_metres: Math.round(found.coords.accuracy ?? 9999),
      location_captured_at: new Date(found.timestamp).toISOString(),
    },
  };
}

/** Calls back each time the phone gets a network after it had none. */
export function onConnected(callback: () => void): () => void {
  let before = true;
  const subscription = Network.addNetworkStateListener(({ isInternetReachable, isConnected }) => {
    const now = Boolean(isInternetReachable ?? isConnected);
    if (now && !before) callback();
    before = now;
  });
  return () => subscription.remove();
}

const TASK = "mmdsa.sync";

/** Must run when the program loads: Android can start it with no screen. */
export function defineBackground(work: () => Promise<unknown>) {
  TaskManager.defineTask(TASK, async () => {
    try {
      await work();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

/** Android decides the moment. It waits for a network and for enough battery. */
export async function startBackground() {
  await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 30 }).catch(() => undefined);
}

/** No screenshots, and a blank picture in the list of open apps. */
export async function hideScreen() {
  await ScreenCapture.preventScreenCaptureAsync();
}
