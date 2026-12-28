/**
 * Home.
 *
 * The first thing on the screen is the number the system exists to drive to
 * zero: positive results nobody has acknowledged, right now, with the button
 * that leads to them. A figure explains itself when it is tapped, so the page
 * needs no small print.
 */

import { useState, type ReactNode } from "react";
import { Link, useOutletContext } from "react-router-dom";

import { useAlerts, useMetricsSummary } from "../api/hooks";
import type { Alert, Me, MetricsSummary } from "../api/types";
import { Icon, type IconName } from "../components/icons";
import { Empty, Facts, ItemList, Loading, LoadProblem, Ring, Sheet } from "../components/ui";
import { formatDate, formatHours, formatPercent, greeting, words } from "../lib/format";
import { alertRow, AlertSheet } from "./AlertsPage";

const SHOWN_ALERTS = 5;
/** Above this share of failed messages the reminder loop is not working. */
const SMS_FAILURE_LIMIT_PCT = 5;

const ACTIONS: [icon: IconName, name: string, to: string][] = [
  ["drop", "Enter result", "/eid?show=pending"],
  ["check", "Record sample", "/eid?tab=appointments"],
  ["plus", "Enrol client", "/registry?new=1"],
  ["pin", "Review visits", "/visits"],
];

export function OverviewPage() {
  const me = useOutletContext<Me>();
  const [openAlert, setOpenAlert] = useState<Alert | null>(null);
  const summary = useMetricsSummary();
  const alerts = useAlerts({ status__in: "OPEN,ESCALATED", limit: String(SHOWN_ALERTS) });
  const s = summary.data;
  const clinical = me.may_enter_clinical_data;

  return (
    <>
      <h1>{greeting()}</h1>
      <LoadProblem query={summary} />
      {/* No figure without data behind it. A zero here means that somebody has
          seen every positive result, and only the server can say that. */}
      {s ? (
        <Hero waiting={s.eid_cascade.unacknowledged_positives_now} clinical={clinical} />
      ) : (
        !summary.error && <Loading rows={2} what="key figures" />
      )}

      {clinical && (
        <nav className="actions-grid" aria-label="Quick actions">
          {ACTIONS.map(([icon, name, to]) => (
            <Link key={name} to={to}>
              <i><Icon name={icon} /></i>
              {name}
            </Link>
          ))}
        </nav>
      )}

      {s && <KeyFigures s={s} />}

      <header className="section">
        <h2>Open alerts</h2>
        <Link to="/alerts">
          See all{alerts.data ? ` ${alerts.data.count.toLocaleString("en-NG")}` : ""}
        </Link>
      </header>
      <LoadProblem query={alerts} />
      {!alerts.data ? (
        !alerts.error && <Loading what="alerts" />
      ) : alerts.data.results.length === 0 ? (
        <Empty>No open alerts.</Empty>
      ) : (
        <ItemList
          label="Open alerts"
          rows={alerts.data.results}
          row={alertRow}
          onOpen={setOpenAlert}
        />
      )}
      {openAlert && (
        <AlertSheet
          me={me}
          alert={openAlert}
          onChange={setOpenAlert}
          onClose={() => setOpenAlert(null)}
        />
      )}
    </>
  );
}

function Hero({ waiting, clinical }: { waiting: number; clinical: boolean }) {
  if (waiting === 0) {
    return (
      <section className="hero ok">
        <strong><Icon name="check" size={56} /></strong>
        <p>Every positive result has been seen.</p>
      </section>
    );
  }
  return (
    <section className="hero urgent">
      <strong>{waiting}</strong>
      <p>
        positive {waiting === 1 ? "result is" : "results are"} waiting for someone to act
      </p>
      {clinical && <Link className="button" to="/eid">See {waiting === 1 ? "it" : "them"} now</Link>}
    </section>
  );
}

interface FigureView {
  name: string;
  value: string;
  of: string;
  pct?: number | null;
  target?: number;
  warn?: boolean;
  meaning: string;
  facts: [string, ReactNode][];
}

function figures(s: MetricsSummary): FigureView[] {
  const { location_verification: visits, art_linkage: linkage, alerts, sms } = s;
  const smsWarn = (sms.delivery_failure_pct ?? 0) > SMS_FAILURE_LIMIT_PCT;
  return [
    {
      name: "Time to act on a positive",
      value: formatHours(s.eid_cascade.relay_delay_median_hours_positive),
      of: "typical case",
      meaning: "The median time from result entered to result acknowledged, for positive results.",
      facts: [["For every result", formatHours(s.eid_cascade.relay_delay_median_hours_all)]],
    },
    {
      name: `On treatment in ${linkage.linkage_target_days} days`,
      value: formatPercent(linkage.pct_linked_within_target),
      of: `of ${linkage.cohort_size} infants`,
      pct: linkage.pct_linked_within_target,
      meaning: `Infants with a positive result who started treatment within ${linkage.linkage_target_days} days of the laboratory date.`,
      facts: [
        ["Infants counted", linkage.cohort_size],
        ["Typical time to start", linkage.days_to_linkage_median === null ? null : `${linkage.days_to_linkage_median} days`],
        ["Left out: no laboratory date", linkage.linkages_missing_issue_date || null],
      ],
    },
    {
      name: "Alerts answered in time",
      value: formatPercent(alerts.sla_compliance_pct),
      of: `of ${alerts.due} due`,
      pct: alerts.sla_compliance_pct,
      warn: alerts.past_deadline_now > 0,
      meaning: "Alerts that were due, and how many were acknowledged before their deadline.",
      facts: [
        ["Late now", alerts.past_deadline_now],
        ["Raised", alerts.raised],
        ["Texts tried", sms.dispatch_attempted || null],
        [
          "Texts not delivered",
          sms.dispatch_attempted ? (
            <span className={smsWarn ? "flag" : ""}>{formatPercent(sms.delivery_failure_pct)}</span>
          ) : null,
        ],
        ["Texts stopped by the privacy guard", sms.blocked_by_privacy_guard || null],
      ],
    },
    {
      name: "Visits at the right place",
      value: formatPercent(visits.verified_pct),
      of: `of ${visits.visits} visits`,
      pct: visits.verified_pct,
      target: visits.target_pct,
      warn: visits.verified_pct !== null && visits.verified_pct < visits.target_pct,
      // A bare percentage invites reading an unverified visit as misconduct
      // when most are honest failures. The reasons say otherwise.
      meaning: `The target is ${visits.target_pct}%. A visit that is not verified is usually genuine: a wrong household point, or a weak signal under a roof.`,
      facts: Object.entries(visits.verdicts).map(([verdict, count]) => [words(verdict), count]),
    },
  ];
}

function KeyFigures({ s }: { s: MetricsSummary }) {
  const [open, setOpen] = useState<FigureView | null>(null);
  return (
    <>
      <header className="section">
        <h2>Last 90 days</h2>
      </header>
      <div className="figures">
        {figures(s).map((figure) => (
          <button key={figure.name} className={figure.warn ? "warn" : ""} onClick={() => setOpen(figure)}>
            {typeof figure.pct === "number" && <Ring pct={figure.pct} target={figure.target} warn={figure.warn} />}
            <strong>{figure.value}</strong>
            <span>{figure.name}</span>
            <span className="of">{figure.of}</span>
          </button>
        ))}
      </div>
      {open && (
        <Sheet title={open.name} onClose={() => setOpen(null)}>
          <p className="big">{open.value} <span>{open.of}</span></p>
          <p>{open.meaning}</p>
          <Facts
            items={[
              ...open.facts,
              ["Period", `${formatDate(s.window.date_from)} to ${formatDate(s.window.date_to)}`],
            ]}
          />
        </Sheet>
      )}
    </>
  );
}
