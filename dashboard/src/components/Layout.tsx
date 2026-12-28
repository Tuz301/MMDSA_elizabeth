/**
 * The shell: navigation shaped by role.
 *
 * The nav is built from the /me payload rather than guessed from failed
 * requests. A mentor mother with a smartphone sees her alerts and visits; a
 * supervisor sees the clinical worklists; only user administrators see the
 * accounts area. Hiding a link is convenience, not security — the server
 * enforces every permission again.
 */

import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

import { useMe, useMetricsSummary } from "../api/hooks";
import type { Me } from "../api/types";
import { AUTH_MODE, useAuth } from "../auth/AuthContext";
import { Icon, type IconName } from "./icons";
import { ErrorBanner, SavedNotice, Sheet } from "./ui";

export function DemoBanner() {
  return (
    <div className="demo-banner" role="note">
      <strong>Demonstration.</strong> Made-up records. Never enter real patient details.
    </div>
  );
}

interface Page {
  path: string;
  name: string;
  icon: IconName;
  clinicalOnly?: boolean;
}

const PAGES: Page[] = [
  { path: "/", name: "Home", icon: "home" },
  { path: "/alerts", name: "Alerts", icon: "bell" },
  { path: "/eid", name: "Tests", icon: "drop", clinicalOnly: true },
  { path: "/visits", name: "Visits", icon: "pin" },
  { path: "/registry", name: "Registry", icon: "people", clinicalOnly: true },
  { path: "/analytics", name: "Analytics", icon: "chart" },
];
/** A phone shows this many pages in the bar and the rest under More. */
const ON_PHONE = 4;

export function Layout() {
  const { data: me, error, isLoading, refetch } = useMe();
  const { signOut } = useAuth();

  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const arrived = useRef(pathname);
  const [more, setMore] = useState(false);

  // A new page: name it in the browser tab, and start reading at its top.
  useEffect(() => {
    const name = PAGES.find(({ path }) => path === pathname)?.name;
    document.title = name ? `${name} · MMDSA` : "MMDSA Supervision";
    if (arrived.current === pathname) return;
    arrived.current = pathname;
    setMore(false);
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

  const pages = PAGES.filter((page) => me.may_enter_clinical_data || !page.clinicalOnly);
  const extra = pages.slice(ON_PHONE);

  return (
    <>
      <a className="skip" href="#main">Skip to the page</a>
      {AUTH_MODE === "demo" && <DemoBanner />}
      <div className="shell">
        <aside className="sidebar">
          <div className="brand">MMDSA</div>
          <nav aria-label="Pages">
            {pages.map((page, i) => (
              <PageLink key={page.path} page={page} className={i < ON_PHONE ? "" : "extra"} />
            ))}
            <button
              className={`more ${extra.some(({ path }) => path === pathname) ? "active" : ""}`}
              aria-haspopup="dialog"
              onClick={() => setMore(true)}
            >
              <Icon name="menu" />
              More
            </button>
          </nav>
          <Account me={me} onLeave={signOut} />
        </aside>
        <main className="main" id="main" ref={main} tabIndex={-1}>
          <Outlet context={me} />
        </main>
      </div>
      {more && (
        <Sheet title="More" onClose={() => setMore(false)}>
          {extra.length > 0 && (
            <nav className="more-pages" aria-label="More pages">
              {extra.map((page) => <PageLink key={page.path} page={page} />)}
            </nav>
          )}
          <Account me={me} onLeave={signOut} />
        </Sheet>
      )}
      <SavedNotice />
    </>
  );
}

function PageLink({ page, className = "" }: { page: Page; className?: string }) {
  const waiting = useMetricsSummary().data?.eid_cascade.unacknowledged_positives_now ?? 0;
  const badge = page.path === "/eid" && waiting > 0;
  return (
    <NavLink to={page.path} end={page.path === "/"} className={className}>
      <Icon name={page.icon} />
      {page.name}
      {badge && (
        <b>
          {waiting}
          <span className="sr-only"> positive results waiting</span>
        </b>
      )}
    </NavLink>
  );
}

function Account({ me, onLeave }: { me: Me; onLeave: () => void }) {
  const scope = me.facility?.name ?? me.lga?.name ?? me.state?.name ?? "All sites";
  return (
    <div className="account">
      <strong>{me.role_display}</strong>
      <span>{scope}</span>
      <button className="secondary" onClick={onLeave}>
        {AUTH_MODE === "demo" ? "Switch role" : "Sign out"}
      </button>
    </div>
  );
}
