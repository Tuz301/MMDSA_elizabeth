/**
 * Home visits: the review queue, unusual patterns and the sync backlog.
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
  useMetricsSummary,
  useReviewVisit,
  useSyncBatches,
  useVisits,
} from "../api/hooks";
import type { GeospatialAnomaly, HomeVisit, Me, SyncBatch } from "../api/types";
import {
  CodeSearch,
  ErrorBanner,
  Facts,
  Sheet,
  StatusPill,
  Tabs,
  useListState,
  useTab,
  Worklist,
} from "../components/ui";
import { formatDate, formatDateTime, words } from "../lib/format";

const TABS = [
  ["review", "Review"],
  ["all", "All"],
  ["anomalies", "Patterns"],
  ["sync", "Phones"],
] as const;

export function VisitsPage() {
  const me = useOutletContext<Me>();
  const [tab, setTab] = useTab(TABS);

  return (
    <>
      <h1>Home visits</h1>
      <Tabs label="Home visits" tabs={TABS} value={tab} onChange={setTab}>
        {tab === "review" && (
          <VisitList
            key="review"
            filters={{ pending_review: "true" }}
            empty="No visits are waiting for review."
            me={me}
          />
        )}
        {tab === "all" && <VisitList key="all" filters={{}} empty="No visits yet." me={me} />}
        {tab === "anomalies" && <AnomaliesTab me={me} />}
        {tab === "sync" && <SyncTab />}
      </Tabs>
    </>
  );
}

function VisitList({
  filters,
  empty,
  me,
}: {
  filters: Record<string, string>;
  empty: string;
  me: Me;
}) {
  const list = useListState(filters);
  const visits = useVisits(list.params);
  const [open, setOpen] = useState<HomeVisit | null>(null);

  return (
    <>
      <CodeSearch label="Search client or staff code" onSearch={list.setSearch} />
      <Worklist
        label="Home visits"
        query={visits}
        list={list}
        empty={empty}
        row={(visit) => ({
          title: <span className="code">{visit.client}</span>,
          sub: `${words(visit.purpose)}, ${formatDate(visit.visit_date)}`,
          tag: <StatusPill value={visit.location_status} />,
        })}
        onOpen={setOpen}
      />
      {open && <VisitSheet visit={open} me={me} onClose={() => setOpen(null)} />}
    </>
  );
}

function VisitSheet({ visit, me, onClose }: { visit: HomeVisit; me: Me; onClose: () => void }) {
  const review = useReviewVisit();
  const radius = useMetricsSummary().data?.location_verification.radius_metres;
  const [outcome, setOutcome] = useState("");
  const distance = visit.distance_from_household_metres;
  const mayReview =
    visit.flagged_for_review && !visit.reviewed_at && me.may_enter_clinical_data;

  return (
    <Sheet
      title={<span className="code">{visit.client}</span>}
      onClose={onClose}
      keep={outcome.trim() !== ""}
    >
      <p className="tags"><StatusPill value={visit.location_status} /></p>
      {distance !== null && radius !== undefined && (
        <DistanceMap metres={distance} radius={radius} />
      )}
      {/* With the picture above, the server's sentence would say it twice. */}
      {mayReview && <p>{distance === null ? visit.review_reason : "Check that the household point is correct."}</p>}
      <Facts
        items={[
          ["Visit", `${words(visit.purpose)}, ${formatDate(visit.visit_date)}`],
          ["Result", words(visit.result)],
          ["Mentor mother", <span className="code">{visit.mentor_mother}</span>],
          ["Reviewed", visit.reviewed_at ? formatDate(visit.reviewed_at) : null],
          ["What was found", visit.review_outcome],
        ]}
      />
      {mayReview && (
        <>
          <ErrorBanner error={review.error} />
          <div className="field">
            <label htmlFor="review-outcome">Speak with her first. What did you find?</label>
            <textarea
              id="review-outcome"
              rows={3}
              value={outcome}
              onChange={(event) => setOutcome(event.target.value)}
            />
          </div>
          <div className="sheet-actions">
            <button
              disabled={!outcome.trim() || review.isPending}
              onClick={() =>
                review.mutate(
                  { id: visit.id, review_outcome: outcome.trim() },
                  { onSuccess: onClose },
                )
              }
            >
              Save review
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

/**
 * How far the visit was from the household point, against the allowed circle.
 *
 * Not a street map, on purpose. Map tiles come from another company, and a
 * request for the tiles around a household tells that company where it is. The
 * server sends the distance and never the direction.
 */
function DistanceMap({ metres, radius }: { metres: number; radius: number }) {
  const inside = metres <= radius;
  const W = 340;
  const H = 180;
  const home = { x: inside ? W / 2 : 96, y: H / 2 };
  // To scale, until the visit is so far away that the circle would vanish.
  const far = Math.max(metres, radius);
  const scale = Math.min(72 / radius, (W - home.x - 34) / far);
  const circle = Math.max(26, radius * scale);
  const visit = home.x + (inside ? metres * scale : Math.max(circle + 24, metres * scale));
  const words = `${Math.round(metres).toLocaleString("en-NG")} m`;
  return (
    <figure className="distance">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`The visit was ${words} from the household point. The limit is ${radius} m.`}>
        <circle cx={home.x} cy={home.y} r={circle} className="allowed" />
        <line x1={home.x} x2={visit} y1={home.y} y2={home.y} />
        <path d="M-10,2 L0,-8 L10,2 M-7,0 V9 H7 V0" transform={`translate(${home.x},${home.y})`} className="house" />
        <g transform={`translate(${visit},${home.y})`} className={inside ? "visit ok" : "visit"}>
          <path d="M0,0 C-13,-14 -13,-34 0,-34 C13,-34 13,-14 0,0 Z" />
          <circle cy="-22" r="5" />
        </g>
      </svg>
      <figcaption>
        <strong>{words}</strong> from the household point. The limit is {radius} m.
      </figcaption>
    </figure>
  );
}

const FOUND = [
  ["EXPLAINED", "There is an innocent explanation"],
  ["DATA_CORRECTED", "The data was wrong"],
  ["ESCALATED", "Refer to the programme manager"],
] as const;

function AnomaliesTab({ me }: { me: Me }) {
  const list = useListState({ disposition: "OPEN" });
  const anomalies = useAnomalies(list.params);
  const disposition = useAnomalyDisposition();
  const [open, setOpen] = useState<GeospatialAnomaly | null>(null);
  const [kind, setKind] = useState<string>("EXPLAINED");
  const [note, setNote] = useState("");

  function show(anomaly: GeospatialAnomaly | null) {
    setKind("EXPLAINED");
    setNote("");
    setOpen(anomaly);
  }

  return (
    <>
      <p className="lead-in">A pattern is a reason to talk with her, never a finding against her.</p>
      <Worklist
        label="Patterns"
        query={anomalies}
        list={list}
        empty="No patterns are waiting for review."
        row={(anomaly) => ({
          title: words(anomaly.kind),
          sub: `${anomaly.mentor_mother}, ${formatDate(anomaly.detected_for_date)}`,
        })}
        onOpen={show}
      />
      {open && (
        <Sheet title={words(open.kind)} onClose={() => show(null)} keep={note.trim() !== ""}>
          <p>{open.detail}</p>
          <Facts
            items={[
              ["Mentor mother", <span className="code">{open.mentor_mother}</span>],
              ["Date", formatDate(open.detected_for_date)],
              ["Confidence", words(open.confidence)],
            ]}
          />
          {me.may_enter_clinical_data && (
            <>
              <ErrorBanner error={disposition.error} />
              <div className="field">
                <label htmlFor="anomaly-disposition">What did the conversation find?</label>
                <select
                  id="anomaly-disposition"
                  value={kind}
                  onChange={(event) => setKind(event.target.value)}
                >
                  {FOUND.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="anomaly-note">Notes</label>
                <textarea
                  id="anomaly-note"
                  rows={3}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
              <div className="sheet-actions">
                <button
                  disabled={!note.trim() || disposition.isPending}
                  onClick={() =>
                    disposition.mutate(
                      { id: open.id, disposition: kind, review_note: note.trim() },
                      { onSuccess: () => show(null) },
                    )
                  }
                >
                  Save
                </button>
              </div>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

function SyncTab() {
  const list = useListState();
  const batches = useSyncBatches(list.params);
  const [open, setOpen] = useState<SyncBatch | null>(null);

  // No red rows here: a red row naming a person invites the blame framing the
  // programme forbids.
  return (
    <>
      <p className="lead-in">Records on a phone that has not sent them cannot help anyone yet.</p>
      <Worklist
        label="Phone uploads"
        query={batches}
        list={list}
        empty="No uploads yet."
        row={(batch) => ({
          title: batch.user,
          sub: `${batch.records_accepted} of ${batch.records_submitted} records, ${formatDate(batch.created_at)}`,
          tag: <StatusPill value={batch.status} />,
        })}
        onOpen={setOpen}
      />
      {open && (
        <Sheet title={open.user} onClose={() => setOpen(null)}>
          <Facts
            items={[
              ["Sent", formatDateTime(open.created_at)],
              ["Accepted", `${open.records_accepted} of ${open.records_submitted}`],
              ["Rejected", open.records_rejected],
              ["Oldest record", open.backlog_hours === null ? null : `${Math.round(open.backlog_hours)} h old`],
              ["Phone", <span className="code">{open.device_id.slice(0, 12)}</span>],
            ]}
          />
        </Sheet>
      )}
    </>
  );
}
