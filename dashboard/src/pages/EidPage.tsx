/**
 * The EID cascade worklist: samples, appointments, treatment linkage.
 *
 * The screen mirrors the cascade the backend measures. Entry and
 * acknowledgement are separate buttons on purpose — the gap between them is
 * the relay delay, the pilot's primary indicator, and the interface must not
 * blur what the measurement depends on. The server orders samples with the
 * oldest unacknowledged positive first, and this screen trusts that order.
 */

import { useState } from "react";

import {
  useAcknowledgeSample,
  useAppointmentAction,
  useAppointments,
  useCaregiverInformed,
  useEnterResult,
  useLinkages,
  useRegisterSample,
  useSamples,
  useUpdateLinkage,
} from "../api/hooks";
import type { ArtLinkage, EidAppointment, EidSample } from "../api/types";
import { formatDate, formatDateTime, formatHours, lagosToday, words } from "../lib/format";
import {
  CodeSearch,
  ErrorBanner,
  FieldError,
  Modal,
  StatusPill,
  Tabs,
  useListState,
  useTab,
  Worklist,
} from "../components/ui";

const TABS = [
  ["samples", "Samples and results"],
  ["appointments", "Appointments"],
  ["linkages", "Treatment linkage"],
] as const;

export function EidPage() {
  const [tab, setTab] = useTab(TABS);

  return (
    <>
      <h1>EID cascade</h1>
      <p className="subtitle">
        Sample collected → result entered → acknowledged → caregiver informed →
        treatment started. The server records the time of every step.
      </p>
      <Tabs label="EID cascade" tabs={TABS} value={tab} onChange={setTab}>
        {tab === "samples" && <SamplesTab />}
        {tab === "appointments" && <AppointmentsTab />}
        {tab === "linkages" && <LinkagesTab />}
      </Tabs>
    </>
  );
}

// -- Samples ----------------------------------------------------------------

function SamplesTab() {
  // Finished work stays out of the way until someone asks for it. A positive
  // result nobody has acknowledged is first in either view.
  const [view, setView] = useState("open");
  const list = useListState(view === "open" ? { needs_action: "true" } : {});
  const samples = useSamples(list.params);
  const acknowledge = useAcknowledgeSample();
  const caregiverInformed = useCaregiverInformed();
  const [entering, setEntering] = useState<EidSample | null>(null);
  const [confirming, setConfirming] = useState<{
    kind: "acknowledge" | "informed";
    sample: EidSample;
  } | null>(null);

  return (
    <>
      <ErrorBanner error={acknowledge.error ?? caregiverInformed.error} />
      <div className="toolbar">
        <div>
          <label htmlFor="sample-view">Show</label>
          <select
            id="sample-view"
            value={view}
            onChange={(event) => {
              setView(event.target.value);
              list.setPage(0);
            }}
          >
            <option value="open">Needs a next step</option>
            <option value="all">All samples</option>
          </select>
        </div>
        <CodeSearch label="Infant or sample code" onSearch={list.setSearch} />
      </div>
      <Worklist
        label="Samples"
        query={samples}
        list={list}
        empty={
          view === "open"
            ? "Every sample is complete, from result to caregiver."
            : "No samples in your scope yet."
        }
        isUrgent={(sample) => sample.is_unacknowledged_positive}
        columns={[
          { head: "Infant", code: true, cell: (sample) => sample.baby_code },
          { head: "Sample", code: true, cell: (sample) => sample.sample_identifier },
          { head: "Collected", nowrap: true, cell: (sample) => formatDate(sample.collected_on) },
          { head: "Result", cell: (sample) => <StatusPill value={sample.result} /> },
          { head: "Entered", nowrap: true, cell: (sample) => formatDateTime(sample.result_entered_at) },
          {
            head: "Relay delay",
            cell: (sample) =>
              sample.result_acknowledged_at
                ? formatHours(sample.hours_entry_to_acknowledgement)
                : sample.result_entered_at
                  ? "Running"
                  : "—",
          },
          {
            head: "Next step",
            action: true,
            cell: (sample) => (
              <NextStep
                sample={sample}
                onEnter={() => setEntering(sample)}
                onAcknowledge={() => setConfirming({ kind: "acknowledge", sample })}
                onCaregiverInformed={() => setConfirming({ kind: "informed", sample })}
                busy={acknowledge.isPending || caregiverInformed.isPending}
              />
            ),
          },
        ]}
      />

      {entering && (
        <ResultEntryModal sample={entering} onClose={() => setEntering(null)} />
      )}

      {confirming && (
        <Modal
          title={
            confirming.kind === "acknowledge"
              ? "Acknowledge this result"
              : "Caregiver informed"
          }
          onClose={() => setConfirming(null)}
        >
          <p style={{ marginTop: 0 }}>
            {confirming.kind === "acknowledge" ? (
              <>
                Acknowledge the{" "}
                <strong>{words(confirming.sample.result).toLowerCase()}</strong> result for{" "}
                <span className="code">{confirming.sample.baby_code}</span>?
                The time of acknowledgement is recorded once and cannot be
                changed.
              </>
            ) : (
              <>
                Record that the caregiver of{" "}
                <span className="code">{confirming.sample.baby_code}</span> has
                been told the result? This is recorded once and cannot be
                changed.
              </>
            )}
          </p>
          <div className="actions">
            <button className="secondary" onClick={() => setConfirming(null)}>
              Cancel
            </button>
            <button
              disabled={acknowledge.isPending || caregiverInformed.isPending}
              onClick={() => {
                const { kind, sample } = confirming;
                const mutation =
                  kind === "acknowledge" ? acknowledge : caregiverInformed;
                mutation.mutate(sample.id, {
                  onSuccess: () => setConfirming(null),
                });
              }}
            >
              Confirm
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function NextStep({
  sample,
  onEnter,
  onAcknowledge,
  onCaregiverInformed,
  busy,
}: {
  sample: EidSample;
  onEnter: () => void;
  onAcknowledge: () => void;
  onCaregiverInformed: () => void;
  busy: boolean;
}) {
  if (sample.result === "PENDING") {
    return <button className="secondary" onClick={onEnter}>Enter result</button>;
  }
  if (!sample.result_acknowledged_at) {
    return (
      <button disabled={busy} onClick={onAcknowledge}>
        Acknowledge
      </button>
    );
  }
  if (!sample.caregiver_informed_at) {
    return (
      <button className="secondary" disabled={busy} onClick={onCaregiverInformed}>
        Caregiver informed
      </button>
    );
  }
  return <span className="pill ok">Complete</span>;
}

function ResultEntryModal({
  sample,
  onClose,
}: {
  sample: EidSample;
  onClose: () => void;
}) {
  const enter = useEnterResult();
  const [result, setResult] = useState("NEGATIVE");
  const [issuedOn, setIssuedOn] = useState("");
  const [laboratory, setLaboratory] = useState("");

  return (
    <Modal title={`Enter result for ${sample.baby_code}`} onClose={onClose}>
      <p style={{ marginTop: 0, color: "var(--ink-soft)" }}>
        Entering the result starts the acknowledgement clock. Acknowledge is a
        separate step: the gap between the two is the relay delay the pilot
        measures.
      </p>
      <ErrorBanner error={enter.error} />
      <div className="field">
        <label htmlFor="result">Laboratory result</label>
        <select
          id="result"
          value={result}
          onChange={(event) => setResult(event.target.value)}
        >
          <option value="NEGATIVE">HIV not detected</option>
          <option value="POSITIVE">HIV detected</option>
          <option value="INDETERMINATE">Indeterminate, repeat required</option>
          <option value="REJECTED">Sample rejected by the laboratory</option>
        </select>
        <FieldError error={enter.error} field="result" />
      </div>
      <div className="field">
        <label htmlFor="issued-on">Date the laboratory issued it</label>
        <input
          id="issued-on"
          type="date"
          value={issuedOn}
          onChange={(event) => setIssuedOn(event.target.value)}
        />
        <FieldError error={enter.error} field="result_issued_on" />
      </div>
      <div className="field">
        <label htmlFor="laboratory">Laboratory (optional)</label>
        <input
          id="laboratory"
          value={laboratory}
          onChange={(event) => setLaboratory(event.target.value)}
        />
      </div>
      <div className="actions">
        <button className="secondary" onClick={onClose}>Cancel</button>
        <button
          disabled={!issuedOn || enter.isPending}
          onClick={() =>
            enter.mutate(
              {
                id: sample.id,
                result,
                result_issued_on: issuedOn,
                laboratory_name: laboratory || undefined,
              },
              { onSuccess: onClose },
            )
          }
        >
          Save result
        </button>
      </div>
    </Modal>
  );
}

// -- Appointments -----------------------------------------------------------

const APPOINTMENT_VIEWS: [string, string, Record<string, string>][] = [
  ["overdue", "Overdue", { overdue: "true" }],
  ["upcoming", "Scheduled", { status__in: "SCHEDULED,RESCHEDULED" }],
  ["missed", "Missed", { status: "MISSED" }],
];

function AppointmentsTab() {
  const [view, setView] = useState("overdue");
  const filters =
    APPOINTMENT_VIEWS.find(([key]) => key === view)?.[2] ?? {};
  const list = useListState(filters);
  const appointments = useAppointments(list.params);
  const act = useAppointmentAction();
  const [recordingSample, setRecordingSample] = useState<EidAppointment | null>(null);
  const [rescheduling, setRescheduling] = useState<EidAppointment | null>(null);
  const [confirmingMissed, setConfirmingMissed] = useState<EidAppointment | null>(null);

  return (
    <>
      <ErrorBanner error={act.error} />
      <div className="toolbar">
        <div>
          <label htmlFor="appointment-view">Show</label>
          <select
            id="appointment-view"
            value={view}
            onChange={(event) => {
              setView(event.target.value);
              list.setPage(0);
            }}
          >
            {APPOINTMENT_VIEWS.map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </div>
        <CodeSearch label="Infant code" onSearch={list.setSearch} />
      </div>
      <Worklist
        label="Appointments"
        query={appointments}
        list={list}
        empty={
          view === "overdue"
            ? "No overdue appointments. That is the goal."
            : "Nothing in this view."
        }
        isUrgent={(appointment) => appointment.days_overdue > 0}
        columns={[
          { head: "Infant", code: true, cell: (appointment) => appointment.infant },
          { head: "Test", cell: (appointment) => words(appointment.milestone) },
          { head: "Due", nowrap: true, cell: (appointment) => formatDate(appointment.due_date) },
          { head: "Days overdue", cell: (appointment) => appointment.days_overdue || "—" },
          { head: "Status", cell: (appointment) => <StatusPill value={appointment.status} /> },
          {
            head: "Record",
            action: true,
            cell: (appointment) => (
              <div className="row-actions">
                {["SCHEDULED", "RESCHEDULED"].includes(appointment.status) && (
                  <>
                    <button className="secondary" onClick={() => setRecordingSample(appointment)}>
                      Record sample
                    </button>
                    <button
                      className="subtle"
                      disabled={act.isPending}
                      onClick={() => setConfirmingMissed(appointment)}
                    >
                      Missed
                    </button>
                  </>
                )}
                {["SCHEDULED", "RESCHEDULED", "MISSED"].includes(appointment.status) && (
                  <button className="subtle" onClick={() => setRescheduling(appointment)}>
                    Reschedule
                  </button>
                )}
              </div>
            ),
          },
        ]}
      />

      {recordingSample && (
        <RegisterSampleModal
          appointment={recordingSample}
          onClose={() => setRecordingSample(null)}
        />
      )}

      {rescheduling && (
        <RescheduleModal
          appointment={rescheduling}
          onClose={() => setRescheduling(null)}
        />
      )}

      {confirmingMissed && (
        <Modal title="Mark this appointment missed" onClose={() => setConfirmingMissed(null)}>
          <p style={{ marginTop: 0 }}>
            Mark the{" "}
            {words(confirmingMissed.milestone).toLowerCase()} test
            for <span className="code">{confirmingMissed.infant}</span> as
            missed? The engine will prompt a follow-up, and the appointment can
            be rescheduled afterwards.
          </p>
          <div className="actions">
            <button className="secondary" onClick={() => setConfirmingMissed(null)}>
              Cancel
            </button>
            <button
              disabled={act.isPending}
              onClick={() =>
                act.mutate(
                  { id: confirmingMissed.id, action: "missed" },
                  { onSuccess: () => setConfirmingMissed(null) },
                )
              }
            >
              Mark missed
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function RegisterSampleModal({
  appointment,
  onClose,
}: {
  appointment: EidAppointment;
  onClose: () => void;
}) {
  const register = useRegisterSample();
  const [sampleId, setSampleId] = useState("");
  const [collectedOn, setCollectedOn] = useState(lagosToday());
  const [laboratory, setLaboratory] = useState("");

  return (
    <Modal
      title={`Record the sample for ${appointment.infant}`}
      onClose={onClose}
    >
      <p style={{ marginTop: 0, color: "var(--ink-soft)" }}>
        Attendance is recorded through the sample: registering the dried
        blood spot marks the{" "}
        {words(appointment.milestone).toLowerCase()} appointment
        attended and starts the laboratory clock.
      </p>
      <ErrorBanner error={register.error} />
      <div className="field">
        <label htmlFor="sample-id">Sample identifier (from the DBS card)</label>
        <input
          id="sample-id"
          value={sampleId}
          onChange={(event) => setSampleId(event.target.value)}
        />
        <FieldError error={register.error} field="sample_identifier" />
      </div>
      <div className="field">
        <label htmlFor="collected-on">Collected on</label>
        <input
          id="collected-on"
          type="date"
          value={collectedOn}
          onChange={(event) => setCollectedOn(event.target.value)}
        />
        <FieldError error={register.error} field="collected_on" />
      </div>
      <div className="field">
        <label htmlFor="sample-laboratory">Laboratory (optional)</label>
        <input
          id="sample-laboratory"
          value={laboratory}
          onChange={(event) => setLaboratory(event.target.value)}
        />
      </div>
      <div className="actions">
        <button className="secondary" onClick={onClose}>Cancel</button>
        <button
          disabled={!sampleId.trim() || !collectedOn || register.isPending}
          onClick={() =>
            register.mutate(
              {
                appointment: appointment.id,
                sample_identifier: sampleId.trim(),
                collected_on: collectedOn,
                laboratory_name: laboratory.trim() || undefined,
              },
              { onSuccess: onClose },
            )
          }
        >
          Record sample
        </button>
      </div>
    </Modal>
  );
}

function RescheduleModal({
  appointment,
  onClose,
}: {
  appointment: EidAppointment;
  onClose: () => void;
}) {
  const act = useAppointmentAction();
  const [dueDate, setDueDate] = useState("");

  return (
    <Modal title={`Reschedule for ${appointment.infant}`} onClose={onClose}>
      <ErrorBanner error={act.error} />
      <div className="field">
        <label htmlFor="new-due-date">New appointment date</label>
        <input
          id="new-due-date"
          type="date"
          value={dueDate}
          onChange={(event) => setDueDate(event.target.value)}
        />
      </div>
      <div className="actions">
        <button className="secondary" onClick={onClose}>Cancel</button>
        <button
          disabled={!dueDate || act.isPending}
          onClick={() =>
            act.mutate(
              {
                id: appointment.id,
                action: "reschedule",
                body: { due_date: dueDate },
              },
              { onSuccess: onClose },
            )
          }
        >
          Reschedule
        </button>
      </div>
    </Modal>
  );
}

// -- Linkages ---------------------------------------------------------------

function LinkagesTab() {
  // REFUSED and UNREACHABLE stay in the default view: those infants are
  // still awaiting treatment, and a recorded refusal must not remove a
  // child from the only worklist tracking them.
  const list = useListState({ status__in: "PENDING,REFUSED,UNREACHABLE" });
  const linkages = useLinkages(list.params);
  const [recording, setRecording] = useState<ArtLinkage | null>(null);

  return (
    <>
      <p className="subtitle">
        Every infant here has a positive result and is not yet on treatment,
        including where the caregiver declined or could not be reached. Days
        outstanding counts from the laboratory issue date. A red row is past 14 days.
      </p>
      <div className="toolbar">
        <CodeSearch label="Infant code" onSearch={list.setSearch} />
      </div>
      <Worklist
        label="Infants awaiting treatment"
        query={linkages}
        list={list}
        empty="No infant is awaiting treatment linkage."
        isUrgent={(linkage) => (linkage.days_outstanding ?? 0) > 14}
        columns={[
          { head: "Infant", code: true, cell: (linkage) => linkage.infant },
          { head: "Days outstanding", cell: (linkage) => linkage.days_outstanding ?? "—" },
          { head: "Status", cell: (linkage) => <StatusPill value={linkage.status} /> },
          {
            head: "Record",
            action: true,
            cell: (linkage) => (
              <button className="secondary" onClick={() => setRecording(linkage)}>
                Record outcome
              </button>
            ),
          },
        ]}
      />
      {recording && (
        <LinkageModal linkage={recording} onClose={() => setRecording(null)} />
      )}
    </>
  );
}

function LinkageModal({
  linkage,
  onClose,
}: {
  linkage: ArtLinkage;
  onClose: () => void;
}) {
  const update = useUpdateLinkage();
  const [status, setStatus] = useState("STARTED");
  const [startDate, setStartDate] = useState("");
  const [regimen, setRegimen] = useState("");
  const [barrierNote, setBarrierNote] = useState("");

  const needsDate = status === "STARTED";
  const needsNote = status === "REFUSED" || status === "UNREACHABLE";

  return (
    <Modal title={`Treatment linkage for ${linkage.infant}`} onClose={onClose}>
      <ErrorBanner error={update.error} />
      <div className="field">
        <label htmlFor="linkage-status">What happened</label>
        <select
          id="linkage-status"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="STARTED">Treatment started</option>
          <option value="REFUSED">Caregiver declined</option>
          <option value="UNREACHABLE">Caregiver could not be reached</option>
          <option value="TRANSFERRED">Referred to another facility</option>
          <option value="DECEASED">Infant died before starting</option>
        </select>
        <FieldError error={update.error} field="status" />
      </div>
      {needsDate && (
        <>
          <div className="field">
            <label htmlFor="start-date">Date treatment started</label>
            <input
              id="start-date"
              type="date"
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
            <FieldError error={update.error} field="art_start_date" />
          </div>
          <div className="field">
            <label htmlFor="regimen">Regimen (optional)</label>
            <input
              id="regimen"
              value={regimen}
              onChange={(event) => setRegimen(event.target.value)}
            />
          </div>
        </>
      )}
      {needsNote && (
        <div className="field">
          <label htmlFor="barrier-note">
            Why linkage has not happened. Read at the monthly review.
          </label>
          <textarea
            id="barrier-note"
            rows={3}
            style={{ width: "100%" }}
            value={barrierNote}
            onChange={(event) => setBarrierNote(event.target.value)}
          />
          <FieldError error={update.error} field="barrier_note" />
        </div>
      )}
      <div className="actions">
        <button className="secondary" onClick={onClose}>Cancel</button>
        <button
          disabled={
            update.isPending ||
            (needsDate && !startDate) ||
            (needsNote && !barrierNote.trim())
          }
          onClick={() =>
            update.mutate(
              {
                id: linkage.id,
                status: status as ArtLinkage["status"],
                ...(needsDate ? { art_start_date: startDate, regimen } : {}),
                ...(needsNote ? { barrier_note: barrierNote.trim() } : {}),
              },
              { onSuccess: onClose },
            )
          }
        >
          Save
        </button>
      </div>
    </Modal>
  );
}
