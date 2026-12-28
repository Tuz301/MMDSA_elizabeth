/**
 * Infant tests: samples and results, appointments, treatment linkage.
 *
 * The sheet for a sample follows the path the backend measures, like a
 * delivery. Entry and acknowledgement are separate steps on purpose: the gap
 * between them is the relay delay, the pilot's primary indicator. The server
 * orders samples with the oldest unacknowledged positive first, and this
 * screen trusts that order.
 */

import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import {
  useAcknowledgeSample,
  useAppointmentAction,
  useAppointments,
  useCaregiverInformed,
  useEnterResult,
  useLinkages,
  useRegisterSample,
  useSample,
  useSamples,
  useUpdateLinkage,
} from "../api/hooks";
import type { ArtLinkage, EidAppointment, EidSample } from "../api/types";
import {
  CodeSearch,
  ErrorBanner,
  Facts,
  FieldError,
  FilterChips,
  Loading,
  LoadProblem,
  Modal,
  Sheet,
  StatusPill,
  type Step,
  Tabs,
  Tracker,
  useListState,
  useShown,
  useTab,
  Worklist,
} from "../components/ui";
import { ago, formatDate, formatDateTime, formatHours, lagosToday, words } from "../lib/format";

const TABS = [
  ["samples", "Results"],
  ["appointments", "Appointments"],
  ["linkages", "Treatment"],
] as const;

export function EidPage() {
  const [tab, setTab] = useTab(TABS);

  return (
    <>
      <h1>Infant tests</h1>
      <Tabs label="Infant tests" tabs={TABS} value={tab} onChange={setTab}>
        {tab === "samples" && <SamplesTab />}
        {tab === "appointments" && <AppointmentsTab />}
        {tab === "linkages" && <LinkagesTab />}
      </Tabs>
    </>
  );
}

// -- Samples ----------------------------------------------------------------

const SAMPLE_VIEWS = [
  ["open", "To do"],
  ["pending", "Waiting for result"],
  ["all", "All"],
] as const;
const SAMPLE_FILTERS: Record<(typeof SAMPLE_VIEWS)[number][0], Record<string, string>> = {
  open: { needs_action: "true" },
  pending: { result: "PENDING" },
  all: {},
};

/** What this sample waits for, in a few words. */
function waitsFor(sample: EidSample): string {
  if (sample.result === "PENDING") return `Sample taken ${formatDate(sample.collected_on)}`;
  if (!sample.result_acknowledged_at) return `Result entered ${ago(sample.result_entered_at!)}`;
  if (!sample.caregiver_informed_at) return "Tell the caregiver";
  return "Complete";
}

function SamplesTab() {
  const [view, setView] = useShown(SAMPLE_VIEWS);
  const list = useListState(SAMPLE_FILTERS[view]);
  const samples = useSamples(list.params);
  const [params, setParams] = useSearchParams();
  const open = params.get("open");

  /** The open sample is part of the address, so an alert can link to it. */
  function show(id: string | null) {
    const next = new URLSearchParams(params);
    if (id) next.set("open", id);
    else next.delete("open");
    setParams(next, { replace: id === null });
  }

  return (
    <>
      <CodeSearch label="Search infant or sample code" onSearch={list.setSearch} />
      <FilterChips
        label="Show"
        options={SAMPLE_VIEWS}
        value={view}
        onChange={(key) => {
          list.setPage(0);
          setView(key);
        }}
      />
      <Worklist
        label="Samples"
        query={samples}
        list={list}
        empty={
          {
            open: "All done. Every result has reached the caregiver.",
            pending: "No sample is waiting for a result.",
            all: "No samples yet.",
          }[view]
        }
        row={(sample) => ({
          title: <span className="code">{sample.baby_code}</span>,
          sub: waitsFor(sample),
          tag: <StatusPill value={sample.result} />,
          urgent: sample.is_unacknowledged_positive,
        })}
        onOpen={(sample) => show(sample.id)}
      />
      {open && (
        <SampleSheet
          key={open}
          id={open}
          known={samples.data?.results.find((sample) => sample.id === open)}
          onClose={() => show(null)}
        />
      )}
    </>
  );
}

function stepsOf(sample: EidSample): Step[] {
  const entered = sample.result !== "PENDING";
  const steps: Step[] = [
    { name: "Sample taken", done: formatDate(sample.collected_on) },
    {
      name: "Result entered",
      done: entered ? formatDateTime(sample.result_entered_at) : undefined,
    },
    {
      name: "Acknowledged",
      done: sample.result_acknowledged_at
        ? `After ${formatHours(sample.hours_entry_to_acknowledgement)}`
        : undefined,
    },
    {
      name: "Caregiver told",
      done: sample.caregiver_informed_at ? formatDateTime(sample.caregiver_informed_at) : undefined,
    },
  ];
  // Whether treatment has started is recorded on the Treatment tab.
  if (sample.result === "POSITIVE") steps.push({ name: "Start treatment" });
  return steps;
}

function SampleSheet({
  id,
  known,
  onClose,
}: {
  id: string;
  known?: EidSample;
  onClose: () => void;
}) {
  const query = useSample(id, known);
  const acknowledge = useAcknowledgeSample();
  const caregiverInformed = useCaregiverInformed();
  const [entering, setEntering] = useState(false);
  const sample = query.data;

  if (!sample) {
    return (
      <Sheet title="Sample" onClose={onClose}>
        {query.error ? <LoadProblem query={query} /> : <Loading rows={3} what="the sample" />}
      </Sheet>
    );
  }
  if (entering) {
    return <ResultEntryModal sample={sample} onClose={() => setEntering(false)} />;
  }
  return (
    <Sheet title={<span className="code">{sample.baby_code}</span>} onClose={onClose}>
      <p className="tags"><StatusPill value={sample.result} /></p>
      <Tracker steps={stepsOf(sample)} />
      <Facts
        items={[
          ["Sample", <span className="code">{sample.sample_identifier}</span>],
          ["Laboratory", sample.laboratory_name],
          ["Laboratory date", formatDate(sample.result_issued_on)],
        ]}
      />
      <LoadProblem query={query} />
      <ErrorBanner error={acknowledge.error ?? caregiverInformed.error} />
      {sample.result === "PENDING" ? (
        <div className="sheet-actions">
          <button onClick={() => setEntering(true)}>Enter result</button>
        </div>
      ) : !sample.result_acknowledged_at ? (
        <div className="sheet-actions">
          <p>The time is recorded once and cannot be changed.</p>
          <button disabled={acknowledge.isPending} onClick={() => acknowledge.mutate(id)}>
            I have seen this result
          </button>
        </div>
      ) : !sample.caregiver_informed_at ? (
        <div className="sheet-actions">
          <p>The time is recorded once and cannot be changed.</p>
          <button disabled={caregiverInformed.isPending} onClick={() => caregiverInformed.mutate(id)}>
            The caregiver has been told
          </button>
        </div>
      ) : (
        sample.result === "POSITIVE" && (
          <div className="sheet-actions">
            <Link className="button" to="/eid?tab=linkages">Go to treatment</Link>
          </div>
        )
      )}
    </Sheet>
  );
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
      <div className="sheet-actions">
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

const APPOINTMENT_VIEWS = [
  ["overdue", "Overdue"],
  ["upcoming", "Scheduled"],
  ["missed", "Missed"],
] as const;
const APPOINTMENT_FILTERS: Record<(typeof APPOINTMENT_VIEWS)[number][0], Record<string, string>> = {
  overdue: { overdue: "true" },
  upcoming: { status__in: "SCHEDULED,RESCHEDULED" },
  missed: { status: "MISSED" },
};

const daysOverdue = (days: number) => `${days} day${days === 1 ? "" : "s"} overdue`;

function AppointmentsTab() {
  const [view, setView] = useShown(APPOINTMENT_VIEWS);
  const list = useListState(APPOINTMENT_FILTERS[view]);
  const appointments = useAppointments(list.params);
  const act = useAppointmentAction();
  const [open, setOpen] = useState<EidAppointment | null>(null);
  const [recordingSample, setRecordingSample] = useState<EidAppointment | null>(null);
  const [rescheduling, setRescheduling] = useState<EidAppointment | null>(null);
  const [confirmingMissed, setConfirmingMissed] = useState<EidAppointment | null>(null);

  /** One sheet at a time: the action replaces the details. */
  function start(begin: (appointment: EidAppointment) => void) {
    if (open) begin(open);
    setOpen(null);
  }

  return (
    <>
      <CodeSearch label="Search infant code" onSearch={list.setSearch} />
      <FilterChips
        label="Show"
        options={APPOINTMENT_VIEWS}
        value={view}
        onChange={(key) => {
          list.setPage(0);
          setView(key);
        }}
      />
      <Worklist
        label="Appointments"
        query={appointments}
        list={list}
        empty={view === "overdue" ? "No overdue appointments. That is the goal." : "Nothing here."}
        row={(appointment) => ({
          title: <span className="code">{appointment.infant}</span>,
          sub: `${words(appointment.milestone)} test, ${
            appointment.days_overdue > 0
              ? daysOverdue(appointment.days_overdue)
              : formatDate(appointment.due_date)
          }`,
          urgent: appointment.days_overdue > 0,
        })}
        onOpen={setOpen}
      />

      {open && (
        <Sheet title={<span className="code">{open.infant}</span>} onClose={() => setOpen(null)}>
          <p className="tags"><StatusPill value={open.status} /></p>
          <Facts
            items={[
              ["Test", words(open.milestone)],
              ["Due", formatDate(open.due_date)],
              ["Late", open.days_overdue > 0 ? daysOverdue(open.days_overdue) : null],
            ]}
          />
          <div className="sheet-actions">
            <button className="secondary" onClick={() => start(setRescheduling)}>Reschedule</button>
            {open.status !== "MISSED" && (
              <>
                <button className="secondary" onClick={() => start(setConfirmingMissed)}>Missed</button>
                <button onClick={() => start(setRecordingSample)}>Record sample</button>
              </>
            )}
          </div>
        </Sheet>
      )}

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
          <p>
            Mark the{" "}
            {words(confirmingMissed.milestone).toLowerCase()} test
            for <span className="code">{confirmingMissed.infant}</span> as
            missed? You can reschedule it afterwards.
          </p>
          <ErrorBanner error={act.error} />
          <div className="sheet-actions">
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
      <p>
        This also marks the {words(appointment.milestone).toLowerCase()} appointment attended.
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
      <div className="sheet-actions">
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
      <div className="sheet-actions">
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
      <CodeSearch label="Search infant code" onSearch={list.setSearch} />
      <Worklist
        label="Infants awaiting treatment"
        query={linkages}
        list={list}
        empty="No infant is waiting for treatment."
        row={(linkage) => ({
          title: <span className="code">{linkage.infant}</span>,
          sub:
            linkage.days_outstanding === null
              ? "No laboratory date"
              : `Waiting ${linkage.days_outstanding} days`,
          tag: linkage.status === "PENDING" ? undefined : <StatusPill value={linkage.status} />,
          urgent: (linkage.days_outstanding ?? 0) > 14,
        })}
        onOpen={setRecording}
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
  const [barrierNote, setBarrierNote] = useState(linkage.barrier_note ?? "");

  const needsDate = status === "STARTED";
  const needsNote = status === "REFUSED" || status === "UNREACHABLE";

  return (
    <Modal title={`Treatment for ${linkage.infant}`} onClose={onClose}>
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
            Why has treatment not started?
          </label>
          <textarea
            id="barrier-note"
            rows={3}
           
            value={barrierNote}
            onChange={(event) => setBarrierNote(event.target.value)}
          />
          <FieldError error={update.error} field="barrier_note" />
        </div>
      )}
      <div className="sheet-actions">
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
