/**
 * The shell: navigation shaped by role.
 *
 * The nav is built from the /me payload rather than guessed from failed
 * requests. A mentor mother with a smartphone sees her alerts and visits; a
 * supervisor sees the clinical worklists; only user administrators see the
 * accounts area. Hiding a link is convenience, not security — the server
 * enforces every permission again.
 *
 * A computer shows a panel at the side, which folds to symbols. A phone shows a
 * bar under the thumb, and the rest under More.
 */

import { Fragment, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

import { useMe, useMetricsSummary } from "../api/hooks";
import type { Me } from "../api/types";
import { AUTH_MODE, useAuth } from "../auth/AuthContext";
import { useIdleSignOut } from "../auth/useIdleSignOut";
import { setTheme, useTheme } from "../lib/theme";
import { Icon, type IconName } from "./icons";
import { ErrorBanner, SavedNotice, Sheet, Switch } from "./ui";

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
  /** A heading in the panel, above this page. */
  group?: string;
  show?: (me: Me) => boolean;
}

const clinical = (me: Me) => me.may_enter_clinical_data;
const PAGES: Page[] = [
  { path: "/", name: "Home", icon: "home" },
  { path: "/alerts", name: "Alerts", icon: "bell" },
  { path: "/eid", name: "Tests", icon: "drop", show: clinical },
  { path: "/visits", name: "Visits", icon: "pin" },
  { path: "/registry", name: "Registry", icon: "people", group: "Programme", show: clinical },
  { path: "/analytics", name: "Analytics", icon: "chart" },
  { path: "/reminders", name: "Reminders", icon: "chat", show: (me) => me.role !== "MENTOR_MOTHER" },
];
/** A phone shows this many pages in the bar and the rest under More. */
const ON_PHONE = 4;
const FOLDED = "mmdsa.panel";

export function Layout() {
  const { data: me, error, isLoading, refetch } = useMe();
  const { signOut } = useAuth();
  // The demonstration holds nobody's records, and people show it on a projector.
  useIdleSignOut(AUTH_MODE !== "demo");

  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const arrived = useRef(pathname);
  const [more, setMore] = useState(false);
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(FOLDED) === "folded";
    } catch {
      return false;
    }
  });

  function fold() {
    setFolded(!folded);
    try {
      localStorage.setItem(FOLDED, folded ? "open" : "folded");
    } catch {
      // Storage can be blocked. The panel still folds for now.
    }
  }

  // A new page: name it in the browser tab, and start reading at its top.
  useEffect(() => {
    const name =
      pathname === "/settings" ? "Settings" : PAGES.find(({ path }) => path === pathname)?.name;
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

  const pages = PAGES.filter(({ show }) => !show || show(me));
  const extra = pages.slice(ON_PHONE);
  const underMore = [...extra.map(({ path }) => path), "/settings"].includes(pathname);

  return (
    <>
      <a className="skip" href="#main">Skip to the page</a>
      {AUTH_MODE === "demo" && <DemoBanner />}
      <div className="shell">
        <aside className={`sidebar ${folded ? "folded" : ""}`}>
          <div className="brand">
            <span>MMDSA</span>
            <button
              aria-label={folded ? "Open the panel" : "Fold the panel"}
              title={folded ? "Open the panel" : "Fold the panel"}
              aria-expanded={!folded}
              onClick={fold}
            >
              <Icon name="panel" />
            </button>
          </div>
          <nav aria-label="Pages">
            {pages.map((page, i) => (
              <Fragment key={page.path}>
                {page.group && <h2>{page.group}</h2>}
                <PageLink page={page} className={i < ON_PHONE ? "" : "extra"} />
              </Fragment>
            ))}
            <button
              className={`more ${underMore ? "active" : ""}`}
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
    <NavLink to={page.path} end={page.path === "/"} className={className} title={page.name}>
      <Icon name={page.icon} />
      <span className="name">{page.name}</span>
      {badge && (
        <b>
          {waiting}
          <span className="sr-only"> positive results waiting</span>
        </b>
      )}
    </NavLink>
  );
}

export function scopeName(me: Me) {
  return me.facility?.name ?? me.lga?.name ?? me.state?.name ?? "All sites";
}
export const LEAVE = AUTH_MODE === "demo" ? "Switch role" : "Sign out";

/** Settings, theme and sign-out, together at the end of the panel. */
function Account({ me, onLeave }: { me: Me; onLeave: () => void }) {
  const { dark } = useTheme();
  return (
    <div className="account">
      <div className="switch-row">
        <span>Dark mode</span>
        <Switch label="Dark mode" on={dark} onChange={(on) => setTheme(on ? "dark" : "light")} />
      </div>
      <NavLink to="/settings" className="who" title="Settings">
        <i><Icon name="person" /></i>
        <div>
          <strong>Settings</strong>
          <span>{me.role_display}</span>
        </div>
        <Icon name="next" />
      </NavLink>
      <button className="secondary" title={LEAVE} onClick={onLeave}>
        <Icon name="leave" />
        <span className="name">{LEAVE}</span>
      </button>
    </div>
  );
}
