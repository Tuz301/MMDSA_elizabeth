/**
 * The alert worklist.
 *
 * Acknowledge is one click: it records "a person has seen this" and stops the
 * escalation clock, so nothing may stand between the supervisor and it.
 * Resolve requires a note, because the server refuses an empty resolution —
 * an alert closed with no reason is indistinguishable from one dismissed.
 */

import { useState } from "react";
import { Link, useOutletContext } from "react-router-dom";

import { useAcknowledgeAlert, useAlerts, useResolveAlert } from "../api/hooks";
import type { Alert, Me } from "../api/types";
import { deadlineLabel, formatDateTime } from "../lib/format";
import {
  CodeSearch,
  ErrorBanner,
  Modal,
  SeverityPill,
  StatusPill,
  useListState,
  Worklist,
} from "../components/ui";

/** Where the thing an alert concerns can be acted on. */
function subjectRoute(subjectType: string): string | null {
  if (subjectType === "eid.EidAppointment") return "/eid?tab=appointments";
  if (subjectType === "eid.ArtLinkage") return "/eid?tab=linkages";
  if (subjectType.startsWith("eid.") || subjectType === "registry.Infant") return "/eid";
  if (subjectType === "visits.HomeVisit") return "/visits";
  return null;
}

//: The default view is everything still demanding action. ESCALATED is the
//: most urgent state an alert can be in — it already missed its deadline
//: once — and a default that hid it would bury exactly the wrong rows.
const VIEWS: [string, string, Record<string, string>][] = [
  ["actionable", "Open and escalated", { status__in: "OPEN,ESCALATED" }],
  ["acknowledged", "Acknowledged", { status: "ACKNOWLEDGED" }],
  ["resolved", "Resolved", { status: "RESOLVED" }],
  ["all", "All", {}],
];

export function AlertsPage() {
  const me = useOutletContext<Me>();
  const [view, setView] = useState<string>("actionable");
  const list = useListState(VIEWS.find(([key]) => key === view)?.[2] ?? {});
  const alerts = useAlerts(list.params);
  const acknowledge = useAcknowledgeAlert();
  const resolve = useResolveAlert();
  const [resolving, setResolving] = useState<Alert | null>(null);
  const [note, setNote] = useState("");

  return (
    <>
      <h1>Alerts</h1>
      <p className="subtitle">
        Ordered by severity, nearest deadline first. An unanswered alert
        escalates on its own.
      </p>
      <ErrorBanner error={acknowledge.error} />

      <div className="toolbar">
        <div>
          <label htmlFor="status-filter">Show</label>
          <select
            id="status-filter"
            value={view}
            onChange={(event) => {
              setView(event.target.value);
              list.setPage(0);
            }}
          >
            {VIEWS.map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </div>
        <CodeSearch label="Facility or staff code" onSearch={list.setSearch} />
      </div>

      <Worklist
        label="Alerts"
        query={alerts}
        list={list}
        empty={view === "actionable" ? "No open alerts." : "Nothing in this view."}
        isUrgent={(alert) => alert.is_past_deadline}
        columns={[
          { head: "Severity", cell: (alert) => <SeverityPill severity={alert.severity} /> },
          {
            head: "What",
            cell: (alert) => (
              <>
                <strong>{alert.title}</strong>
                {alert.detail && <div className="detail">{alert.detail}</div>}
                {me.may_enter_clinical_data && subjectRoute(alert.subject_type) && (
                  <Link className="detail" to={subjectRoute(alert.subject_type)!}>
                    Open the worklist
                  </Link>
                )}
              </>
            ),
          },
          { head: "Assigned", code: true, cell: (alert) => alert.assigned_mentor_mother ?? "—" },
          { head: "Raised", nowrap: true, cell: (alert) => formatDateTime(alert.raised_at) },
          {
            head: "Deadline",
            nowrap: true,
            cell: (alert) =>
              ["OPEN", "ESCALATED"].includes(alert.status)
                ? deadlineLabel(alert.acknowledge_by)
                : "—",
          },
          {
            head: "Status",
            cell: (alert) => (
              <>
                <StatusPill value={alert.status} />
                {alert.acknowledgement_channel === "SMS" && (
                  <div className="detail">by SMS reply</div>
                )}
              </>
            ),
          },
          {
            head: "Action",
            action: true,
            cell: (alert) =>
              ["OPEN", "ESCALATED"].includes(alert.status) ? (
                <button disabled={acknowledge.isPending} onClick={() => acknowledge.mutate(alert.id)}>
                  Acknowledge
                </button>
              ) : alert.status === "ACKNOWLEDGED" && me.may_enter_clinical_data ? (
                <button
                  className="secondary"
                  onClick={() => {
                    setNote("");
                    setResolving(alert);
                  }}
                >
                  Resolve
                </button>
              ) : (
                "—"
              ),
          },
        ]}
      />

      {resolving && (
        <Modal title="Resolve alert" onClose={() => setResolving(null)}>
          <p style={{ marginTop: 0 }}>{resolving.title}</p>
          <ErrorBanner error={resolve.error} />
          <div className="field">
            <label htmlFor="resolution-note">
              What was done? This is read at the monthly review.
            </label>
            <textarea
              id="resolution-note"
              rows={3}
              style={{ width: "100%" }}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div className="actions">
            <button className="secondary" onClick={() => setResolving(null)}>
              Cancel
            </button>
            <button
              disabled={!note.trim() || resolve.isPending}
              onClick={() =>
                resolve.mutate(
                  { id: resolving.id, note: note.trim() },
                  { onSuccess: () => setResolving(null) },
                )
              }
            >
              Resolve
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
