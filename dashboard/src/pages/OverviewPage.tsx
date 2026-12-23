/**
 * The overview.
 *
 * The first number on the screen is the number the system exists to drive to
 * zero: positive results nobody has acknowledged, right now. Everything else
 * is context. The tile links straight into the worklist, because a number
 * you cannot act on from where you see it is a poster, not a dashboard.
 */

import { Link, useOutletContext } from "react-router-dom";

import { useAlerts, useMetricsSummary } from "../api/hooks";
import type { Me, MetricsSummary } from "../api/types";
import { deadlineLabel, formatDate, formatHours, formatPercent } from "../lib/format";
import {
  DataTable,
  Empty,
  Loading,
  LoadProblem,
  SeverityPill,
  StatusPill,
} from "../components/ui";

const VERDICT_WORDS: Record<string, string> = {
  OUT_OF_RANGE: "out of range",
  LOW_ACCURACY: "imprecise",
  NO_FIX: "no position",
  NO_REFERENCE: "no household point",
};

const SHOWN_ALERTS = 8;
/** Above this share of failed messages the reminder loop is not working. */
const SMS_FAILURE_LIMIT_PCT = 5;

export function OverviewPage() {
  const me = useOutletContext<Me>();
  const summary = useMetricsSummary();
  const alerts = useAlerts({ status__in: "OPEN,ESCALATED", limit: String(SHOWN_ALERTS) });
  const s = summary.data;

  return (
    <>
      <h1>Overview</h1>
      <p className="subtitle">
        {s
          ? `${formatDate(s.window.date_from)} to ${formatDate(s.window.date_to)}, except the figures marked “now”.`
          : "The last 90 days."}
      </p>
      <LoadProblem query={summary} />
      {/* No figure without data behind it. A zero here means that somebody has
          seen every positive result, and only the server can say that. */}
      {s ? (
        <KeyFigures s={s} clinical={me.may_enter_clinical_data} />
      ) : (
        !summary.error && <Loading rows={2} what="key figures" />
      )}

      <h2>Open alerts, now</h2>
      <LoadProblem query={alerts} />
      {!alerts.data ? (
        !alerts.error && <Loading what="alerts" />
      ) : alerts.data.results.length === 0 ? (
        <Empty>No open alerts.</Empty>
      ) : (
        <>
          <DataTable
            label="Open alerts"
            rows={alerts.data.results}
            isUrgent={(alert) => alert.is_past_deadline}
            columns={[
              { head: "Severity", cell: (alert) => <SeverityPill severity={alert.severity} /> },
              { head: "What", cell: (alert) => <strong>{alert.title}</strong> },
              { head: "Deadline", nowrap: true, cell: (alert) => deadlineLabel(alert.acknowledge_by) },
              { head: "Status", cell: (alert) => <StatusPill value={alert.status} /> },
            ]}
          />
          <p className="more">
            <Link to="/alerts">
              {alerts.data.count > SHOWN_ALERTS
                ? `See all ${alerts.data.count.toLocaleString("en-NG")} open alerts`
                : "Go to alerts"}
            </Link>
          </p>
        </>
      )}
    </>
  );
}

function KeyFigures({ s, clinical }: { s: MetricsSummary; clinical: boolean }) {
  const waiting = s.eid_cascade.unacknowledged_positives_now;
  const linked = s.art_linkage.pct_linked_within_target;
  const { verified_pct: verified, target_pct: target } = s.location_verification;
  const smsFailure = s.sms.delivery_failure_pct;
  const unverified = Object.entries(s.location_verification.verdicts)
    .filter(([verdict]) => verdict !== "VERIFIED")
    .map(([verdict, count]) => `${count} ${VERDICT_WORDS[verdict] ?? verdict.toLowerCase()}`)
    .join(", ");

  return (
    <>
      <div className="stat-row">
        <section className={`card stat lead ${waiting > 0 ? "urgent" : "ok"}`}>
          <h3 className="stat-label">Positive results nobody has acknowledged, now</h3>
          <div className="stat-value">{waiting}</div>
          <div className="stat-note">
            {waiting === 0 ? (
              "Every positive result has been seen."
            ) : clinical ? (
              <Link to="/eid">Open the worklist and acknowledge</Link>
            ) : (
              "The facility supervisor acknowledges these."
            )}
          </div>
        </section>
        <section className="card stat">
          <h3 className="stat-label">Median relay delay, positive results</h3>
          <div className="stat-value">
            {formatHours(s.eid_cascade.relay_delay_median_hours_positive)}
          </div>
          <div className="stat-note">From result entered to acknowledged.</div>
        </section>
        <section className="card stat">
          <h3 className="stat-label">
            On treatment within {s.art_linkage.linkage_target_days} days
          </h3>
          <div className="stat-value">{formatPercent(linked)}</div>
          <div className="stat-note">
            Of {s.art_linkage.cohort_size} positive infants
            {s.art_linkage.linkages_missing_issue_date > 0 &&
              `. ${s.art_linkage.linkages_missing_issue_date} more have no laboratory date`}
          </div>
        </section>
        <section className={`card stat ${s.alerts.past_deadline_now > 0 ? "warn" : ""}`}>
          <h3 className="stat-label">Alerts past their deadline, now</h3>
          <div className="stat-value">{s.alerts.past_deadline_now}</div>
          <div className="stat-note">
            {formatPercent(s.alerts.sla_compliance_pct)} of {s.alerts.due} due alerts were
            acknowledged in time.
          </div>
        </section>
        <section className={`card stat ${verified !== null && verified < target ? "warn" : ""}`}>
          <h3 className="stat-label">Home visits with a verified location</h3>
          <div className="stat-value">{formatPercent(verified)}</div>
          <div className="stat-note">
            {verified !== null && verified < target ? "Below" : "Target"} {target}%
            {verified !== null && verified < target && " target"}, of{" "}
            {s.location_verification.visits} visits.
          </div>
        </section>
      </div>
      {/* The reasons, because a bare percentage invites reading an unverified
          visit as misconduct when most are honest failures. */}
      <p className="also">
        {unverified && <>Unverified visits: {unverified}. </>}
        {s.sms.dispatch_attempted > 0 && (
          <span className={(smsFailure ?? 0) > SMS_FAILURE_LIMIT_PCT ? "flag" : ""}>
            Text messages not delivered: {formatPercent(smsFailure)} of {s.sms.dispatch_attempted}.
          </span>
        )}{" "}
        {s.sms.blocked_by_privacy_guard > 0 &&
          `The privacy guard blocked ${s.sms.blocked_by_privacy_guard}.`}
      </p>
    </>
  );
}
