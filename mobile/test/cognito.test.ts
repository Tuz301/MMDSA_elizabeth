/** Sign-in against a stand-in for Cognito, and the maths against Amazon's library. */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";

import { Cognito, fromBase64, modPow, signature, timestamp, toBase64 } from "../src/cognito";
import vectors from "./srp-vectors.json";

it("proves the password exactly as Amazon's library does", () => {
  for (const v of vectors) {
    const a = BigInt(`0x${v.a}`);
    const A = groupPower(a);
    const proof = signature({
      a, A, B: BigInt(`0x${v.B}`), salt: v.salt, pool: v.pool, user: v.user,
      password: v.password, secretBlock: fromBase64(v.block), timestamp: v.timestamp,
    });
    expect(toBase64(proof)).toBe(v.signature);
  }
});

it("writes the time the way the service reads it", () => {
  expect(timestamp(new Date("2027-01-05T07:03:09.500Z"))).toBe("Tue Jan 5 07:03:09 UTC 2027");
});

it("reads and writes base64 like everybody else", () => {
  for (let n = 0; n < 40; n += 1) {
    const bytes = randomBytes(n);
    expect(toBase64(bytes)).toBe(bytes.toString("base64"));
    expect(Buffer.from(fromBase64(bytes.toString("base64"))).equals(bytes)).toBe(true);
  }
});

// -- A stand-in for the service, which checks the proof as the real one does ----

const P = BigInt(
  "0xFFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864D87602733EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E208E24FA074E5AB3143DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF",
);
function groupPower(e: bigint) {
  return modPow(2n, e, P);
}
const pad = (n: bigint) => {
  let h = n.toString(16);
  if (h.length % 2) h = `0${h}`;
  return Buffer.from(/^[89a-f]/.test(h) ? `00${h}` : h, "hex");
};
const H = (...parts: Buffer[]) => createHash("sha256").update(Buffer.concat(parts)).digest();
const int = (b: Buffer) => BigInt(`0x${b.toString("hex")}`);

function service({ password = "Right-password-1", mfa = "SMS_MFA", temporary = false } = {}) {
  const calls: string[] = [];
  const salt = randomBytes(16).toString("hex");
  const x = int(H(pad(BigInt(`0x${salt}`)), H(Buffer.from(`Ab1cognito-id:${password}`))));
  const v = groupPower(x);
  const b = int(randomBytes(32));
  const B = (int(H(pad(P), pad(2n))) * v + groupPower(b)) % P;
  const block = randomBytes(64);
  let A = 0n;
  const json = (status: number, body: object) => new Response(JSON.stringify(body), { status });
  const tokens = { AuthenticationResult: { AccessToken: "access", RefreshToken: "refresh", ExpiresIn: 3600 } };

  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("https://cognito-idp.af-south-1.amazonaws.com/");
    const text = String(init.body);
    expect(text).not.toContain(password);
    const body = JSON.parse(text);
    const action = (init.headers as Record<string, string>)["X-Amz-Target"].split(".")[1];
    calls.push(body.ChallengeName ?? body.AuthFlow ?? action);
    expect(body.ClientId).toBe("client");
    if (body.AuthFlow === "REFRESH_TOKEN_AUTH") {
      return body.AuthParameters.REFRESH_TOKEN === "refresh"
        ? json(200, { AuthenticationResult: { AccessToken: "access2", ExpiresIn: 3600 } })
        : json(400, { __type: "NotAuthorizedException" });
    }
    if (action === "InitiateAuth") {
      A = BigInt(`0x${body.AuthParameters.SRP_A}`);
      return json(200, {
        ChallengeName: "PASSWORD_VERIFIER",
        ChallengeParameters: {
          SRP_B: B.toString(16), SALT: salt, SECRET_BLOCK: block.toString("base64"),
          USER_ID_FOR_SRP: "cognito-id",
        },
      });
    }
    const given = body.ChallengeResponses;
    expect(given.USERNAME).toBe("cognito-id");
    if (body.ChallengeName === "PASSWORD_VERIFIER") {
      const u = int(H(pad(A), pad(B)));
      const S = modPow(A * modPow(v, u, P), b, P);
      const prk = createHmac("sha256", pad(u)).update(pad(S)).digest();
      const key = createHmac("sha256", prk).update("Caldera Derived Key\x01").digest().subarray(0, 16);
      const expected = createHmac("sha256", key).update("Ab1cognito-id").update(block).update(given.TIMESTAMP).digest("base64");
      if (given.PASSWORD_CLAIM_SIGNATURE !== expected) return json(400, { __type: "NotAuthorizedException" });
      return json(200, temporary ? { ChallengeName: "NEW_PASSWORD_REQUIRED", Session: "s1" } : { ChallengeName: mfa, Session: "s2" });
    }
    if (body.ChallengeName === "NEW_PASSWORD_REQUIRED") return json(200, { ChallengeName: mfa, Session: "s2" });
    if (body.ChallengeName === "SELECT_MFA_TYPE") return json(200, { ChallengeName: given.ANSWER, Session: "s2" });
    expect(body.Session).toBe("s2");
    return given[`${body.ChallengeName}_CODE`] === "123456" ? json(200, tokens) : json(400, { __type: "CodeMismatchException" });
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());
const cognito = () => new Cognito("af-south-1_Ab1", "client", (n) => new Uint8Array(randomBytes(n)));

it.each(["SMS_MFA", "SOFTWARE_TOKEN_MFA", "SELECT_MFA_TYPE"])("signs in with a second code: %s", async (mfa) => {
  service({ mfa });
  const step = await cognito().signIn("grace", "Right-password-1");
  if (step.kind !== "code") throw new Error(step.kind);
  expect(step.by).toBe(mfa === "SOFTWARE_TOKEN_MFA" ? "app" : "sms");
  await expect(cognito().giveCode(step, "000000")).rejects.toThrow("not right");
  const done = await cognito().giveCode(step, " 123456 ");
  expect(done).toMatchObject({ kind: "in", tokens: { access: "access", refresh: "refresh" } });
});

it("refuses a wrong password in words that do not say which part was wrong", async () => {
  service();
  await expect(cognito().signIn("grace", "Wrong-password-1")).rejects.toThrow("The username or the password is not right.");
});

it("asks for a new password the first time, and then for the code", async () => {
  service({ temporary: true });
  const step = await cognito().signIn("grace", "Right-password-1");
  if (step.kind !== "new-password") throw new Error(step.kind);
  expect((await cognito().newPassword(step, "Another-password-1")).kind).toBe("code");
});

it("does not open for an account with no second factor set up", async () => {
  service({ mfa: "MFA_SETUP" });
  await expect(cognito().signIn("grace", "Right-password-1")).rejects.toThrow("not ready");
});

it("renews with the kept token, and knows when that one is dead", async () => {
  service();
  expect(await cognito().renew("refresh")).toMatchObject({ access: "access2", refresh: "refresh" });
  expect(await cognito().renew("old")).toBeNull();
});
