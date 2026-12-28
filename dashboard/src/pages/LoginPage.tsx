/**
 * Sign in.
 *
 * Cognito mode is the pilot: username and password over SRP, with the forced
 * first-password change surfaced inline rather than as a dead-end error.
 * Token mode is development only: a bearer token pasted from a local tool.
 */

import { useState, type FormEvent } from "react";

import type { Role } from "../api/types";
import { AUTH_MODE, useAuth } from "../auth/AuthContext";
import { DemoBanner } from "../components/Layout";
import { Icon } from "../components/icons";
import { ErrorBanner } from "../components/ui";
import { setTheme, useTheme } from "../lib/theme";

const DEMO_ROLES: [Role, string, string][] = [
  ["FACILITY_SUPERVISOR", "Facility supervisor", "One facility. Start here."],
  ["MENTOR_MOTHER", "Mentor mother", "Her own clients only"],
  ["LGA_COORDINATOR", "LGA coordinator", "One area. Codes, no names"],
  ["STATE_MANAGER", "State programme manager", "One state. Codes, no names"],
  ["SYSTEM_ADMIN", "System administrator", "All sites and analytics"],
];

function DemoEntry() {
  const { signInWithDemo, authNotice } = useAuth();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function enter(role: Role) {
    setBusy(true);
    setError(null);
    try {
      await signInWithDemo(role);
    } catch (reason) {
      setError(reason);
      setBusy(false);
    }
  }

  return (
    <>
      <DemoBanner />
      <div className="login-wrap">
        <div className="login-card wide">
          <h1>MMDSA</h1>
          <p>Choose who you are today.</p>
          <ErrorBanner error={error ?? (authNotice ? new Error(authNotice) : null)} />
          <div className="role-list">
            {DEMO_ROLES.map(([role, name, detail]) => (
              <button key={role} disabled={busy} onClick={() => void enter(role)}>
                <span>
                  <strong>{name}</strong>
                  {detail}
                </span>
                <Icon name="next" />
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

export function LoginPage() {
  const { dark } = useTheme();
  return (
    <>
      {AUTH_MODE === "demo" ? <DemoEntry /> : <AccountEntry />}
      <button
        className="theme-button"
        aria-label={dark ? "Use light mode" : "Use dark mode"}
        title={dark ? "Use light mode" : "Use dark mode"}
        onClick={() => setTheme(dark ? "light" : "dark")}
      >
        <Icon name={dark ? "sun" : "moon"} />
      </button>
    </>
  );
}

function AccountEntry() {
  const { signInWithToken, signInWithCognito, signInWithSession, authNotice } =
    useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [needsNewPassword, setNeedsNewPassword] = useState(false);
  const [token, setToken] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);

    if (AUTH_MODE === "session") {
      signInWithSession();
      return;
    }
    if (AUTH_MODE === "token") {
      if (token.trim()) signInWithToken(token);
      else setMessage("Paste an access token to continue.");
      return;
    }

    setBusy(true);
    try {
      const outcome = await signInWithCognito(
        username,
        password,
        needsNewPassword ? newPassword : undefined,
      );
      if (outcome.kind === "new-password-required") {
        setNeedsNewPassword(true);
        setMessage("First sign-in: choose a new password to replace the temporary one.");
      } else if (outcome.kind === "failure") {
        setMessage(outcome.message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <h1>MMDSA Supervision</h1>
        <p>Sign in with your programme account.</p>
        {(message ?? authNotice) && (
          <div className="banner-error">{message ?? authNotice}</div>
        )}

        {AUTH_MODE === "session" ? (
          <p>
            Development mode: sign in to the Django admin at{" "}
            <code className="code">/admin/</code> on the backend first, then
            continue here with that session.
          </p>
        ) : AUTH_MODE === "token" ? (
          <div className="field">
            <label htmlFor="token">Access token (development mode)</label>
            <textarea
              id="token"
              rows={4}
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
          </div>
        ) : (
          <>
            <div className="field">
              <label htmlFor="username">Username</label>
              <input
                id="username"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="password">
                {needsNewPassword ? "Temporary password" : "Password"}
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            {needsNewPassword && (
              <div className="field">
                <label htmlFor="new-password">New password (12 characters or more)</label>
                <input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
              </div>
            )}
          </>
        )}

        <button disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
