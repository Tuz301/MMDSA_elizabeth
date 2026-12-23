/**
 * The shell: navigation shaped by role.
 *
 * The nav is built from the /me payload rather than guessed from failed
 * requests. A mentor mother with a smartphone sees her alerts and visits; a
 * supervisor sees the clinical worklists; only user administrators see the
 * accounts area. Hiding a link is convenience, not security — the server
 * enforces every permission again.
 */

import { useEffect, useRef } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

import { useMe } from "../api/hooks";
import { AUTH_MODE, useAuth } from "../auth/AuthContext";
import { ErrorBanner, SavedNotice } from "./ui";

export function DemoBanner() {
  return (
    <div className="demo-banner" role="note">
      <strong>Demonstration.</strong> Every record is made up. Do not enter real
      patient details: other visitors can see what you type. It reloads every night.
    </div>
  );
}

const PAGES: [path: string, name: string, clinicalOnly?: boolean][] = [
  ["/", "Overview"],
  ["/alerts", "Alerts"],
  ["/eid", "EID cascade", true],
  ["/visits", "Home visits"],
  ["/registry", "Registry", true],
  ["/analytics", "Analytics"],
];

export function Layout() {
  const { data: me, error, isLoading, refetch } = useMe();
  const { signOut } = useAuth();

  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const arrived = useRef(pathname);

  // A new page: name it in the browser tab, and start reading at its top.
  useEffect(() => {
    const name = PAGES.find(([path]) => path === pathname)?.[1];
    document.title = name ? `${name} · MMDSA` : "MMDSA Supervision";
    if (arrived.current === pathname) return;
    arrived.current = pathname;
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  if (isLoading) {
    return <div className="main" role="status">Loading your workspace…</div>;
  }
  if (!me) {
    return (
      <div className="main">
        <ErrorBanner
          error={error ?? new Error("Could not load your account.")}
          onRetry={() => void refetch()}
        />
        <button className="secondary" onClick={signOut}>Back to sign in</button>
      </div>
    );
  }

  const scope = me.facility?.name ?? me.lga?.name ?? me.state?.name ?? "All sites";
  const clinical = me.may_enter_clinical_data;

  return (
    <>
    <a className="skip" href="#main">Skip to the page</a>
    {AUTH_MODE === "demo" && <DemoBanner />}
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          MMDSA
          <small>PMTCT supervision</small>
        </div>
        <nav aria-label="Pages">
          {PAGES.filter(([, , clinicalOnly]) => clinical || !clinicalOnly).map(([path, name]) => (
            <NavLink key={path} to={path} end={path === "/"}>{name}</NavLink>
          ))}
        </nav>
        <div className="whoami">
          <span className="whoami-detail">
            <strong>{me.username}</strong>
            {me.role_display}
            <div>{scope}</div>
          </span>
          <button className="subtle" onClick={signOut}>
            {AUTH_MODE === "demo" ? "Switch role" : "Sign out"}
          </button>
        </div>
      </aside>
      <main className="main" id="main" ref={main} tabIndex={-1}>
        <Outlet context={me} />
      </main>
    </div>
    <SavedNotice />
    </>
  );
}
