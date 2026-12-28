/** The server, as seen from a phone that is often without a network. */

/** No answer. Nothing is wrong: try again later. */
export class Offline extends Error {
  constructor() {
    super("No connection.");
  }
}
/** The server no longer accepts this sign-in. */
export class SessionEnded extends Error {
  constructor() {
    super("Please sign in again.");
  }
}
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Session {
  /** A token, renewed when it is old. Null when nobody is signed in. */
  token(renew?: boolean): Promise<string | null>;
}

export type Api = <T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown) => Promise<T>;

const TIMEOUT_MS = 30_000;

export async function send(url: string, init: RequestInit): Promise<Response> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: stop.signal });
  } catch {
    throw new Offline();
  } finally {
    clearTimeout(timer);
  }
}

export function makeApi(base: string, session: Session): Api {
  return async (method, path, body) => {
    for (const renew of [false, true]) {
      const token = await session.token(renew);
      if (!token) throw new SessionEnded();
      const response = await send(`${base}/api/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.status === 401) continue;
      if (response.status >= 500 || response.status === 429) throw new Offline();
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Refused(response.status, String(data?.detail ?? "MMDSA refused this."));
      }
      // A login page of a hotspot answers 200 with a web page.
      if (data === null) throw new Offline();
      return data;
    }
    throw new SessionEnded();
  };
}
