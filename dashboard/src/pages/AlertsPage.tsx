/**
 * The alert worklist.
 *
 * Acknowledge records "a person has seen this" and stops the deadline.
 * Resolve requires a note, because the server refuses an empty resolution: an
 * alert closed with no reason is indistinguishable from one dismissed.
 *
 * An alert about a positive result is different. To acknowledge the alert
 * alone would leave the result with nobody, so for those who can act on the
 * result the only button leads to it, and acknowledging it there closes both.
 */

import { useState } from "react";
import { Link, useOutletContext } from "react-router-dom";

import { useAcknowledgeAlert, useAlerts, useResolveAlert } from "../api/hooks";
import type { Alert, Me } from "../api/types";
import {
  CodeSearch,
  ErrorBanner,
  Facts,
  FilterChips,
  type RowView,
  Sheet,
  SeverityPill,
  StatusPill,
  useListState,
  useShown,
  Worklist,
} from "../components/ui";
import { deadlineLabel, formatDateTime, words } from "../lib/format";

const isWaiting = (alert: Alert) => ["OPEN", "ESCALATED"].includes(alert.status);

/** Where the thing an alert concerns can be acted on. */
function subjectRoute(alert: Alert): string | null {
  const type = alert.subject_type;
  if (type === "eid.EidSample") return `/eid?tab=samples&open=${alert.subject_id}`;
  if (type === "eid.EidAppointment") return "/eid?tab=appointments";
  if (type === "eid.ArtLinkage") return "/eid?tab=linkages";
  if (type.startsWith("eid.") || type === "registry.Infant") return "/eid";
  if (type === "visits.HomeVisit") return "/visits";
  return null;
}

export function alertRow(alert: Alert): RowView {
  return {
    title: alert.title,
    sub: isWaiting(alert) ? deadlineLabel(alert.acknowledge_by) : words(alert.status),
    tag: <SeverityPill severity={alert.severity} />,
    urgent: alert.is_past_deadline,
  };
}

//: The default view is everything still demanding action. ESCALATED is the
//: most urgent state an alert can be in, and a default that hid it would bury
//: exactly the wrong rows.
const VIEWS = [
  ["actionable", "To do"],
  ["acknowledged", "Acknowledged"],
  ["resolved", "Resolved"],
  ["all", "All"],
] as const;
const FILTERS: Record<(typeof VIEWS)[number][0], Record<string, string>> = {
  actionable: { status__in: "OPEN,ESCALATED" },
  acknowledged: { status: "ACKNOWLEDGED" },
  resolved: { status: "RESOLVED" },
  all: {},
};

export function AlertsPage() {
  const me = useOutletContext<Me>();
  const [view, setView] = useShown(VIEWS);
  const list = useListState(FILTERS[view]);
  const alerts = useAlerts(list.params);
  const [open, setOpen] = useState<Alert | null>(null);

  return (
    <>
      <h1>Alerts</h1>
      <CodeSearch label="Search facility or staff code" onSearch={list.setSearch} />
      <FilterChips
        label="Show"
        options={VIEWS}
        value={view}
        onChange={(key) => {
          list.setPage(0);
          setView(key);
        }}
      />
      <Worklist
        label="Alerts"
        query={alerts}
        list={list}
        empty={view === "actionable" ? "No open alerts." : "Nothing here."}
        row={alertRow}
        onOpen={setOpen}
      />
      {open && <AlertSheet me={me} alert={open} onChange={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

export function AlertSheet({
  me,
  alert,
  onChange,
  onClose,
}: {
  me: Me;
  alert: Alert;
  onChange: (alert: Alert) => void;
  onClose: () => void;
}) {
  const acknowledge = useAcknowledgeAlert();
  const resolve = useResolveAlert();
  const [note, setNote] = useState("");
  const clinical = me.may_enter_clinical_data;
  const route = clinical ? subjectRoute(alert) : null;
  const aboutResult = clinical && alert.alert_type === "POS_UNACK";

  return (
    <Sheet title={alert.title} onClose={onClose} keep={note.trim() !== ""}>
      <p className="tags">
        <SeverityPill severity={alert.severity} />
        <StatusPill value={alert.status} />
      </p>
      {alert.detail && <p>{alert.detail}</p>}
      <Facts
        items={[
          ["Deadline", isWaiting(alert) ? deadlineLabel(alert.acknowledge_by) : null],
          ["Raised", formatDateTime(alert.raised_at)],
          ["Mentor mother", alert.assigned_mentor_mother],
          ["Acknowledged", formatDateTime(alert.acknowledged_at)],
          ["Acknowledged by", alert.acknowledgement_channel === "SMS" ? "SMS reply" : null],
          ["What was done", alert.resolution_note],
        ]}
      />
      <ErrorBanner error={acknowledge.error ?? resolve.error} />

      {isWaiting(alert) && aboutResult && route ? (
        <div className="sheet-actions">
          <Link className="button" to={route}>Open the result</Link>
        </div>
      ) : isWaiting(alert) ? (
        <div className="sheet-actions">
          {route && <Link className="button secondary" to={route}>Open</Link>}
          <button
            disabled={acknowledge.isPending}
            onClick={() => acknowledge.mutate(alert.id, { onSuccess: onChange })}
          >
            Acknowledge
          </button>
        </div>
      ) : (
        alert.status === "ACKNOWLEDGED" &&
        clinical && (
          <>
            <div className="field">
              <label htmlFor="resolution-note">What was done?</label>
              <textarea
                id="resolution-note"
                rows={3}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            <div className="sheet-actions">
              {route && <Link className="button secondary" to={route}>Open</Link>}
              <button
                disabled={!note.trim() || resolve.isPending}
                onClick={() =>
                  resolve.mutate({ id: alert.id, note: note.trim() }, { onSuccess: onClose })
                }
              >
                Resolve
              </button>
            </div>
          </>
        )
      )}
    </Sheet>
  );
}
