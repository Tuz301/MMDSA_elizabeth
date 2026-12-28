/**
 * Home visits: the review queue and the sync backlog.
 *
 * The wording carries the programme's rule: an unverified visit is a prompt
 * for a conversation, never a finding of misconduct. The review reason the
 * server composed says "confirm the household point is correct", and this
 * screen does not editorialise beyond it.
 */

import { useState } from "react";
import { useOutletContext } from "react-router-dom";

import {
  useAnomalies,
  useAnomalyDisposition,
  useReviewVisit,
  useSyncBatches,
  useVisits,
} from "../api/hooks";
import type { GeospatialAnomaly, HomeVisit, Me } from "../api/types";
import { formatDate, formatDateTime, words } from "../lib/format";
import {
  CodeSearch,
  type Column,
  ErrorBanner,
  Modal,
  StatusPill,
  Tabs,
  useListState,
  useTab,
  Worklist,
} from "../components/ui";

const TABS = [
  ["review", "Needs review"],
  ["all", "All visits"],
  ["anomalies", "Anomalies"],
  ["sync", "Handset sync"],
] as const;

export function VisitsPage() {
  const me = useOutletContext<Me>();
  const [tab, setTab] = useTab(TABS);

  return (
    <>
      <h1>Home visits</h1>
      <p className="subtitle">
        The location verdict is computed on the server. A flagged visit is
        usually genuine: a wrong household point, or a weak signal under a roof.
      </p>

      <Tabs label="Home visits" tabs={TABS} value={tab} onChange={setTab}>
        {tab === "review" && (
          <VisitsTable key="review" filters={{ pending_review: "true" }} me={me} reviewMode />
        )}
        {tab === "all" && <VisitsTable key="all" filters={{}} me={me} />}
        {tab === "anomalies" && <AnomaliesTab me={me} />}
        {tab === "sync" && <SyncTab />}
      </Tabs>
    </>
  );
}

function VisitsTable({
  filters,
  me,
  reviewMode = false,
}: {
  filters: Record<string, string>;
  me: Me;
  reviewMode?: boolean;
}) {
  const list = useListState(filters);
  const visits = useVisits(list.params);
  const review = useReviewVisit();
  const [reviewing, setReviewing] = useState<HomeVisit | null>(null);
  const [outcome, setOutcome] = useState("");

  const columns: Column<HomeVisit>[] = [
    { head: "Date", nowrap: true, cell: (visit) => formatDate(visit.visit_date) },
    { head: "Client", code: true, cell: (visit) => visit.client },
    { head: "Mentor mother", code: true, cell: (visit) => visit.mentor_mother },
    { head: "Purpose", cell: (visit) => words(visit.purpose) },
    { head: "Result", cell: (visit) => words(visit.result) },
    {
      head: "Location",
      cell: (visit) => (
        <>
          <StatusPill value={visit.location_status} />
          {visit.distance_from_household_metres !== null && (
            <div className="detail">
              {Math.round(visit.distance_from_household_metres).toLocaleString("en-NG")} m from
              household
            </div>
          )}
        </>
      ),
    },
    {
      head: reviewMode ? "Why flagged" : "Review",
      cell: (visit) =>
        reviewMode
          ? visit.review_reason
          : visit.reviewed_at
            ? `${visit.review_outcome} (${formatDate(visit.reviewed_at)})`
            : visit.flagged_for_review
              ? "Awaiting review"
              : "—",
    },
  ];
  if (reviewMode && me.may_enter_clinical_data) {
    columns.push({
      head: "Record",
      action: true,
      cell: (visit) => (
        <button
          className="secondary"
          onClick={() => {
            setOutcome("");
            setReviewing(visit);
          }}
        >
          Record review
        </button>
      ),
    });
  }

  return (
    <>
      <div className="toolbar">
        <CodeSearch label="Client or staff code" onSearch={list.setSearch} />
      </div>
      <Worklist
        label={reviewMode ? "Visits to review" : "Home visits"}
        query={visits}
        list={list}
        empty={reviewMode ? "No visits are waiting for review." : "No visits in your scope yet."}
        columns={columns}
      />

      {reviewing && (
        <Modal title="Record the review" onClose={() => setReviewing(null)}>
          <p style={{ marginTop: 0, color: "var(--ink-soft)" }}>
            {reviewing.review_reason ||
              "Speak with the mentor mother first. An unverified visit is usually genuine."}
          </p>
          <ErrorBanner error={review.error} />
          <div className="field">
            <label htmlFor="review-outcome">What you found</label>
            <textarea
              id="review-outcome"
              rows={3}
              style={{ width: "100%" }}
              value={outcome}
              onChange={(event) => setOutcome(event.target.value)}
            />
          </div>
          <div className="actions">
            <button className="secondary" onClick={() => setReviewing(null)}>
              Cancel
            </button>
            <button
              disabled={!outcome.trim() || review.isPending}
              onClick={() =>
                review.mutate(
                  { id: reviewing.id, review_outcome: outcome.trim() },
                  { onSuccess: () => setReviewing(null) },
                )
              }
            >
              Save review
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function AnomaliesTab({ me }: { me: Me }) {
  const list = useListState({ disposition: "OPEN" });
  const anomalies = useAnomalies(list.params);
  const disposition = useAnomalyDisposition();
  const [reviewing, setReviewing] = useState<GeospatialAnomaly | null>(null);
  const [kind, setKind] = useState("EXPLAINED");
  const [note, setNote] = useState("");
  const columns: Column<GeospatialAnomaly>[] = [
    { head: "Date", nowrap: true, cell: (anomaly) => formatDate(anomaly.detected_for_date) },
    { head: "Mentor mother", code: true, cell: (anomaly) => anomaly.mentor_mother },
    { head: "Pattern", cell: (anomaly) => words(anomaly.kind) },
    { head: "Confidence", cell: (anomaly) => words(anomaly.confidence) },
    { head: "What was measured", cell: (anomaly) => anomaly.detail },
  ];
  if (me.may_enter_clinical_data) {
    columns.push({
      head: "Record",
      action: true,
      cell: (anomaly) => (
        <button
          className="secondary"
          onClick={() => {
            setKind("EXPLAINED");
            setNote("");
            setReviewing(anomaly);
          }}
        >
          Record review
        </button>
      ),
    });
  }

  return (
    <>
      <p className="subtitle">
        A pattern the detection job noticed across visits. An anomaly is a
        prompt for a conversation with the mentor mother, never a finding of
        misconduct.
      </p>
      <Worklist
        label="Anomalies"
        query={anomalies}
        list={list}
        empty="No anomalies are waiting for review."
        columns={columns}
      />

      {reviewing && (
        <Modal title="Record the conversation" onClose={() => setReviewing(null)}>
          <p style={{ marginTop: 0, color: "var(--ink-soft)" }}>{reviewing.detail}</p>
          <ErrorBanner error={disposition.error} />
          <div className="field">
            <label htmlFor="anomaly-disposition">What the conversation found</label>
            <select
              id="anomaly-disposition"
              value={kind}
              onChange={(event) => setKind(event.target.value)}
            >
              <option value="EXPLAINED">An innocent explanation was found</option>
              <option value="DATA_CORRECTED">The underlying data was wrong</option>
              <option value="ESCALATED">Refer to the programme manager</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="anomaly-note">Notes</label>
            <textarea
              id="anomaly-note"
              rows={3}
              style={{ width: "100%" }}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div className="actions">
            <button className="secondary" onClick={() => setReviewing(null)}>
              Cancel
            </button>
            <button
              disabled={!note.trim() || disposition.isPending}
              onClick={() =>
                disposition.mutate(
                  {
                    id: reviewing.id,
                    disposition: kind,
                    review_note: note.trim(),
                  },
                  { onSuccess: () => setReviewing(null) },
                )
              }
            >
              Save
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function SyncTab() {
  const list = useListState();
  const batches = useSyncBatches(list.params);

  // No red rows here: a red row naming a person invites the blame framing the
  // programme forbids.
  return (
    <>
      <p className="subtitle">
        A handset that has not synchronised holds visit records nobody can act on.
      </p>
      <Worklist
        label="Synchronisation batches"
        query={batches}
        list={list}
        empty="No synchronisation batches yet."
        columns={[
          { head: "When", nowrap: true, cell: (batch) => formatDateTime(batch.created_at) },
          { head: "User", cell: (batch) => batch.user },
          { head: "Device", code: true, cell: (batch) => batch.device_id.slice(0, 12) },
          { head: "Status", cell: (batch) => <StatusPill value={batch.status} /> },
          { head: "Accepted", cell: (batch) => `${batch.records_accepted} of ${batch.records_submitted}` },
          { head: "Rejected", cell: (batch) => batch.records_rejected || "—" },
          {
            head: "Oldest record",
            cell: (batch) => (batch.backlog_hours !== null ? `${Math.round(batch.backlog_hours)} h` : "—"),
          },
        ]}
      />
    </>
  );
}
