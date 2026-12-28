/** The one session, the one store, and the work that also runs with no screen. */

import { makeApi } from "./api";
import { Cognito } from "./cognito";
import { API_URL, COGNITO, DEMO, VERSION } from "./config";
import { openStore, randomBytes, secrets, uuid } from "./native";
import { demoAccount, pilotAccount } from "./session";
import { sync } from "./sync";

export const cognito = new Cognito(COGNITO.poolId, COGNITO.clientId, randomBytes);
export const demo = demoAccount(secrets, API_URL);
export const account = DEMO ? demo : pilotAccount(secrets, cognito);
export const api = makeApi(API_URL, account);

/** A number made on this phone. It is not the phone's own number or serial. */
async function device(): Promise<string> {
  const store = await openStore();
  const known = await store.get<string>("device");
  if (known) return known;
  const made = uuid();
  await store.put({ device: made });
  return made;
}

export async function syncNow() {
  if (!(await account.signedIn())) return null;
  return sync(await openStore(), api, await device(), VERSION);
}
