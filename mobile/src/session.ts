/** Who is signed in. The tokens are in the phone's protected key storage. */

import { Offline, Refused, send, type Session } from "./api";
import type { Cognito, Tokens } from "./cognito";
import type { Secrets } from "./types";

const KEY = "mmdsa.tokens";
/** Renew a little early: a token can die on a slow network. */
const EARLY_MS = 60_000;

export interface Account extends Session {
  signedIn(): Promise<boolean>;
  keep(tokens: Tokens): Promise<void>;
  leave(): Promise<void>;
}

async function read(secrets: Secrets): Promise<Tokens | null> {
  const text = await secrets.get(KEY);
  return text ? (JSON.parse(text) as Tokens) : null;
}

export function pilotAccount(secrets: Secrets, cognito: Cognito): Account {
  const keep = (tokens: Tokens) => secrets.set(KEY, JSON.stringify(tokens));
  return {
    keep,
    signedIn: async () => (await read(secrets)) !== null,
    async token(renew = false) {
      const tokens = await read(secrets);
      if (!tokens) return null;
      if (!renew && Date.now() < tokens.expires - EARLY_MS) return tokens.access;
      const fresh = await cognito.renew(tokens.refresh);
      if (!fresh) return null;
      await keep(fresh);
      return fresh.access;
    },
    async leave() {
      const tokens = await read(secrets);
      await secrets.set(KEY, null);
      // The phone may have no network. The token then ends by itself.
      if (tokens) await cognito.revoke(tokens.refresh).catch(() => undefined);
    },
  };
}

/** One tap, made-up data. The server gives a session for twelve hours. */
export function demoAccount(secrets: Secrets, base: string): Account & { enter(): Promise<void> } {
  async function enter() {
    const response = await send(`${base}/api/v1/demo/session/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "MENTOR_MOTHER" }),
    });
    if (response.status >= 500) throw new Offline();
    if (!response.ok) throw new Refused(response.status, "The demonstration did not open.");
    const { token } = await response.json();
    await secrets.set(KEY, JSON.stringify({ access: token, refresh: "", expires: 0 }));
  }
  return {
    enter,
    keep: async () => undefined,
    signedIn: async () => (await read(secrets)) !== null,
    async token(renew = false) {
      if (renew && (await read(secrets))) await enter();
      return (await read(secrets))?.access ?? null;
    },
    leave: () => secrets.set(KEY, null),
  };
}
