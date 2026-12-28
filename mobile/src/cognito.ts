/**
 * Sign-in with AWS Cognito: password, second code, and renewal.
 *
 * The password never leaves the phone. SRP proves that she knows it. The maths
 * follows Amazon's own library, and test/cognito.test.ts compares the two. That
 * library is not used here because it stores the tokens in clear text.
 */

import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";

import { send } from "./api";

const N_HEX =
  "FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864D87602733EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E208E24FA074E5AB3143DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF";
const N = BigInt(`0x${N_HEX}`);
const G = 2n;

export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let b = base % modulus;
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
  }
  return result;
}

/** Whole bytes, and never a first bit that reads as a minus sign. */
function pad(value: bigint): Uint8Array {
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  if (/^[89a-f]/.test(hex)) hex = `00${hex}`;
  return hexToBytes(hex);
}
const toInt = (bytes: Uint8Array) => BigInt(`0x${bytesToHex(bytes)}`);
const K = toInt(sha256(concatBytes(pad(N), pad(G))));

export function signature(input: {
  a: bigint;
  A: bigint;
  B: bigint;
  salt: string;
  pool: string;
  user: string;
  password: string;
  secretBlock: Uint8Array;
  timestamp: string;
}): Uint8Array {
  const { a, A, B } = input;
  if (B % N === 0n) throw new Error("The sign-in service gave a wrong answer.");
  const u = toInt(sha256(concatBytes(pad(A), pad(B))));
  const identity = sha256(utf8ToBytes(`${input.pool}${input.user}:${input.password}`));
  const x = toInt(sha256(concatBytes(pad(BigInt(`0x${input.salt}`)), identity)));
  const base = (((B - K * modPow(G, x, N)) % N) + N) % N;
  const S = modPow(base, a + u * x, N);
  const prk = hmac(sha256, pad(u), pad(S));
  const key = hmac(sha256, prk, concatBytes(utf8ToBytes("Caldera Derived Key"), Uint8Array.of(1))).slice(0, 16);
  return hmac(
    sha256,
    key,
    concatBytes(utf8ToBytes(input.pool + input.user), input.secretBlock, utf8ToBytes(input.timestamp)),
  );
}

/** Tue Jan 5 07:03:09 UTC 2027 */
export function timestamp(now: Date): string {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${days[now.getUTCDay()]} ${months[now.getUTCMonth()]} ${now.getUTCDate()} ${now
    .toISOString()
    .slice(11, 19)} UTC ${now.getUTCFullYear()}`;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63];
    out += i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? ALPHABET[n & 63] : "=";
  }
  return out;
}
export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const c of clean) {
    value = ((value << 6) | ALPHABET.indexOf(c)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (value >> bits) & 255;
    }
  }
  return out;
}

export interface Tokens {
  access: string;
  refresh: string;
  /** Milliseconds since 1970. */
  expires: number;
}
/** What the person must do next. */
export type Step =
  | { kind: "in"; tokens: Tokens }
  | { kind: "code"; by: "sms" | "app"; name: string; user: string; session: string }
  | { kind: "new-password"; user: string; session: string };

interface Answer {
  ChallengeName?: string;
  ChallengeParameters?: Record<string, string>;
  Session?: string;
  AuthenticationResult?: { AccessToken: string; RefreshToken?: string; ExpiresIn: number };
}

/** The refusals that need different words. The rest get one general line. */
const WORDS: Record<string, string> = {
  NotAuthorizedException: "The username or the password is not right.",
  UserNotFoundException: "The username or the password is not right.",
  CodeMismatchException: "That code is not right. Try again.",
  ExpiredCodeException: "That code is too old. Sign in again to get a new one.",
  InvalidPasswordException: "Use 12 or more characters, with a capital letter, a number and a symbol.",
  TooManyRequestsException: "Too many tries. Wait some minutes.",
  LimitExceededException: "Too many tries. Wait some minutes.",
  PasswordResetRequiredException: "Your password was reset. Ask your programme manager.",
};

export class Cognito {
  constructor(
    private readonly poolId: string,
    private readonly clientId: string,
    private readonly randomBytes: (n: number) => Uint8Array,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async call(action: string, body: object): Promise<Answer> {
    const response = await send(`https://cognito-idp.${this.poolId.split("_")[0]}.amazonaws.com/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-amz-json-1.1",
        "X-Amz-Target": `AWSCognitoIdentityProviderService.${action}`,
      },
      body: JSON.stringify({ ClientId: this.clientId, ...body }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const name = String(data.__type ?? "").split("#").pop()!;
      const error = new Error(WORDS[name] ?? "Sign-in did not work. Check the date on your phone.");
      error.name = name;
      throw error;
    }
    return data;
  }

  private async next(user: string, answer: Answer, refresh = ""): Promise<Step> {
    const done = answer.AuthenticationResult;
    if (done) {
      return {
        kind: "in",
        tokens: {
          access: done.AccessToken,
          refresh: done.RefreshToken ?? refresh,
          expires: this.now().getTime() + done.ExpiresIn * 1000,
        },
      };
    }
    const session = answer.Session ?? "";
    switch (answer.ChallengeName) {
      case "SMS_MFA":
        return { kind: "code", by: "sms", name: "SMS_MFA", user, session };
      case "SOFTWARE_TOKEN_MFA":
        return { kind: "code", by: "app", name: "SOFTWARE_TOKEN_MFA", user, session };
      case "NEW_PASSWORD_REQUIRED":
        return { kind: "new-password", user, session };
      case "SELECT_MFA_TYPE":
        return this.answer(user, session, "SELECT_MFA_TYPE", { ANSWER: "SMS_MFA" });
      default:
        throw new Error("This account is not ready. Ask your programme manager.");
    }
  }

  private async answer(user: string, session: string, name: string, values: Record<string, string>) {
    return this.next(
      user,
      await this.call("RespondToAuthChallenge", {
        ChallengeName: name,
        ...(session && { Session: session }),
        ChallengeResponses: { USERNAME: user, ...values },
      }),
    );
  }

  async signIn(username: string, password: string): Promise<Step> {
    const a = toInt(this.randomBytes(32));
    const A = modPow(G, a, N);
    const first = await this.call("InitiateAuth", {
      AuthFlow: "USER_SRP_AUTH",
      AuthParameters: { USERNAME: username, SRP_A: A.toString(16) },
    });
    if (first.ChallengeName !== "PASSWORD_VERIFIER") return this.next(username, first);
    const given = first.ChallengeParameters!;
    const user = given.USER_ID_FOR_SRP;
    const at = timestamp(this.now());
    const proof = signature({
      a, A, B: BigInt(`0x${given.SRP_B}`), salt: given.SALT, password, user,
      pool: this.poolId.split("_")[1],
      secretBlock: fromBase64(given.SECRET_BLOCK),
      timestamp: at,
    });
    return this.answer(user, first.Session ?? "", "PASSWORD_VERIFIER", {
      PASSWORD_CLAIM_SECRET_BLOCK: given.SECRET_BLOCK,
      PASSWORD_CLAIM_SIGNATURE: toBase64(proof),
      TIMESTAMP: at,
    });
  }

  giveCode(step: Extract<Step, { kind: "code" }>, code: string) {
    return this.answer(step.user, step.session, step.name, { [`${step.name}_CODE`]: code.trim() });
  }

  newPassword(step: Extract<Step, { kind: "new-password" }>, password: string) {
    return this.answer(step.user, step.session, "NEW_PASSWORD_REQUIRED", { NEW_PASSWORD: password });
  }

  /** Null when the 30 days are over or somebody stopped the account. */
  async renew(refresh: string): Promise<Tokens | null> {
    try {
      const step = await this.next(
        "",
        await this.call("InitiateAuth", {
          AuthFlow: "REFRESH_TOKEN_AUTH",
          AuthParameters: { REFRESH_TOKEN: refresh },
        }),
        refresh,
      );
      return step.kind === "in" ? step.tokens : null;
    } catch (error) {
      if (error instanceof Error && error.name === "NotAuthorizedException") return null;
      throw error;
    }
  }

  async revoke(refresh: string) {
    await this.call("RevokeToken", { Token: refresh });
  }
}
