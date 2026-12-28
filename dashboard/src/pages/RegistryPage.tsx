/**
 * The registry: clients and infants, with enrolment.
 *
 * Names render through displayName, which falls back to the programme code
 * when the server has pruned the identifier for this role — so the code-only
 * view an LGA coordinator sees is a designed state of the same screen.
 *
 * Enrolment enforces what the server enforces, stated up front: no consent,
 * no digital record. Registering an infant creates the full testing schedule
 * in the same request, and the form says so.
 */

import { useState, type FormEvent } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";

import {
  useClients,
  useEnrolClient,
  useFacilities,
  useInfants,
  useMentorMothers,
  useRegisterInfant,
} from "../api/hooks";
import type { Client, Infant, Me } from "../api/types";
import { Icon } from "../components/icons";
import {
  CodeSearch,
  ErrorBanner,
  Facts,
  FieldError,
  FilterChips,
  LoadProblem,
  Modal,
  Sheet,
  StatusPill,
  Tabs,
  useListState,
  useShown,
  useTab,
  Worklist,
} from "../components/ui";
import { displayName, formatDate, words } from "../lib/format";

const TABS = [
  ["clients", "Mothers"],
  ["infants", "Infants"],
] as const;

export function RegistryPage() {
  const me = useOutletContext<Me>();
  const [tab, setTab] = useTab(TABS);
  const [params, setParams] = useSearchParams();
  const enrolling = params.has("new");

  return (
    <>
      <h1>Registry</h1>
      <Tabs label="Registry" tabs={TABS} value={tab} onChange={setTab}>
        {tab === "clients" ? <ClientsTab me={me} /> : <InfantsTab />}
      </Tabs>
      <button className="float" onClick={() => setParams({ new: "1" })}>
        <Icon name="plus" /> Enrol client
      </button>
      {enrolling && <EnrolClientModal me={me} onClose={() => setParams({}, { replace: true })} />}
    </>
  );
}

function ClientsTab({ me }: { me: Me }) {
  const list = useListState({ status: "ACTIVE", ordering: "-date_enrolled" });
  const clients = useClients(list.params);
  const [open, setOpen] = useState<Client | null>(null);
  const [registering, setRegistering] = useState<Client | null>(null);

  return (
    <>
      <CodeSearch label="Search client code" onSearch={list.setSearch} />
      <Worklist
        label="Active clients"
        query={clients}
        list={list}
        empty="No active clients yet."
        row={(client) => ({
          title: displayName(client, client.client_code),
          sub: `${words(client.pregnancy_stage)}, enrolled ${formatDate(client.date_enrolled)}`,
        })}
        onOpen={setOpen}
      />
      {open && (
        <Sheet title={displayName(open, open.client_code)} onClose={() => setOpen(null)}>
          <Facts
            items={[
              ["Code", <span className="code">{open.client_code}</span>],
              ["Stage", words(open.pregnancy_stage)],
              ["Expected delivery", formatDate(open.expected_delivery_date)],
              ["Enrolled", formatDate(open.date_enrolled)],
              ["Agreed to SMS", open.sms_contact_permitted ? "Yes" : "No"],
            ]}
          />
          {me.may_read_identifiers && (
            <p className="lead-in">Every time a name is read, the audit trail records it.</p>
          )}
          <div className="sheet-actions">
            {open.phone_number && (
              <a className="button secondary" href={`tel:${open.phone_number}`}>
                <Icon name="phone" /> Call
              </a>
            )}
            <button
              onClick={() => {
                setRegistering(open);
                setOpen(null);
              }}
            >
              Register infant
            </button>
          </div>
        </Sheet>
      )}
      {registering && (
        <RegisterInfantModal mother={registering} onClose={() => setRegistering(null)} />
      )}
    </>
  );
}

const INFANT_VIEWS = [
  ["all", "All"],
  ["awaiting", "Waiting for treatment"],
] as const;

function InfantsTab() {
  const [view, setView] = useShown(INFANT_VIEWS);
  const list = useListState({
    ordering: "-date_of_birth",
    ...(view === "awaiting" && { awaiting_art_linkage: "true" }),
  });
  const infants = useInfants(list.params);
  const [open, setOpen] = useState<Infant | null>(null);

  // No red rows here: awaiting treatment from day zero is work in progress,
  // not a breached deadline. The treatment list turns an infant red only past
  // the target window.
  return (
    <>
      <CodeSearch label="Search infant or mother code" onSearch={list.setSearch} />
      <FilterChips
        label="Show"
        options={INFANT_VIEWS}
        value={view}
        onChange={(key) => {
          list.setPage(0);
          setView(key);
        }}
      />
      <Worklist
        label="Infants"
        query={infants}
        list={list}
        empty={view === "awaiting" ? "No infant is waiting for treatment." : "No infants yet."}
        row={(infant) => ({
          title: <span className="code">{infant.baby_code}</span>,
          sub: `${infant.age_in_weeks} weeks old`,
          tag: infant.outcome === "IN_FOLLOW_UP" ? undefined : <StatusPill value={infant.outcome} />,
        })}
        onOpen={setOpen}
      />
      {open && (
        <Sheet title={<span className="code">{open.baby_code}</span>} onClose={() => setOpen(null)}>
          <Facts
            items={[
              ["Outcome", words(open.outcome)],
              ["Born", formatDate(open.date_of_birth)],
              ["Age", `${open.age_in_weeks} weeks`],
              ["Sex", open.sex === "F" ? "Female" : "Male"],
              ["Mother", <span className="code">{open.mother}</span>],
            ]}
          />
        </Sheet>
      )}
    </>
  );
}

function EnrolClientModal({ me, onClose }: { me: Me; onClose: () => void }) {
  const enrol = useEnrolClient();
  const mentorMothers = useMentorMothers();
  // A supervisor enrols at their own facility. A coordinator or state
  // manager has no home facility, so they pick one from their scope.
  const facilities = useFacilities();
  const canEnterIdentifiers = me.may_read_identifiers;
  const [form, setForm] = useState({
    facility: me.facility?.id ?? "",
    client_code: "",
    full_name: "",
    phone_number: "",
    mentor_mother: "",
    pregnancy_stage: "ANC",
    expected_delivery_date: "",
    consent_date: "",
    consent_form_reference: "",
    sms_contact_permitted: false,
  });

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    enrol.mutate(
      {
        facility: form.facility,
        client_code: form.client_code.trim(),
        // Identifier fields are pruned from this role's input by the
        // server; sending them would be silently ignored, so the form does
        // not collect them either.
        ...(canEnterIdentifiers
          ? {
              full_name: form.full_name.trim(),
              phone_number: form.phone_number.trim() || undefined,
            }
          : {}),
        mentor_mother: form.mentor_mother || null,
        pregnancy_stage: form.pregnancy_stage,
        expected_delivery_date: form.expected_delivery_date || null,
        consent_given_at: form.consent_date
          ? new Date(`${form.consent_date}T12:00:00`).toISOString()
          : null,
        consent_form_reference: form.consent_form_reference.trim(),
        sms_contact_permitted: form.sms_contact_permitted,
      },
      { onSuccess: onClose },
    );
  }

  return (
    <Modal title="Enrol a client" onClose={onClose}>
      <p>The signed consent form comes first.</p>
      <ErrorBanner error={enrol.error} />
      <LoadProblem query={mentorMothers} />
      {!me.facility && <LoadProblem query={facilities} />}
      <form onSubmit={submit}>
        <div className="form-grid">
          {!me.facility && (
            <div className="field">
              <label htmlFor="enrol-facility">Facility</label>
              <select
                id="enrol-facility"
                required
                value={form.facility}
                onChange={(event) => set("facility", event.target.value)}
              >
                <option value="">Choose a facility…</option>
                {(facilities.data?.results ?? []).map((facility) => (
                  <option key={facility.id} value={facility.id}>
                    {facility.name} ({facility.code})
                  </option>
                ))}
              </select>
              <FieldError error={enrol.error} field="facility" />
            </div>
          )}
          <div className="field">
            <label htmlFor="client-code">Client code</label>
            <input
              id="client-code"
              required
              value={form.client_code}
              onChange={(event) => set("client_code", event.target.value)}
            />
            <FieldError error={enrol.error} field="client_code" />
          </div>
          {canEnterIdentifiers && (
            <>
              <div className="field">
                <label htmlFor="full-name">Full name</label>
                <input
                  id="full-name"
                  required
                  value={form.full_name}
                  onChange={(event) => set("full_name", event.target.value)}
                />
                <FieldError error={enrol.error} field="full_name" />
              </div>
              <div className="field">
                <label htmlFor="phone">Telephone (optional), +234</label>
                <input
                  id="phone"
                  value={form.phone_number}
                  onChange={(event) => set("phone_number", event.target.value)}
                />
                <FieldError error={enrol.error} field="phone_number" />
              </div>
            </>
          )}
          <div className="field">
            <label htmlFor="mentor-mother">Mentor mother</label>
            <select
              id="mentor-mother"
              value={form.mentor_mother}
              onChange={(event) => set("mentor_mother", event.target.value)}
            >
              <option value="">Not assigned yet</option>
              {(mentorMothers.data?.results ?? []).map((mm) => (
                <option key={mm.id} value={mm.id}>
                  {displayName(mm, mm.staff_code)} ({mm.staff_code})
                </option>
              ))}
            </select>
            <FieldError error={enrol.error} field="mentor_mother" />
          </div>
          <div className="field">
            <label htmlFor="stage">Pregnancy stage</label>
            <select
              id="stage"
              value={form.pregnancy_stage}
              onChange={(event) => set("pregnancy_stage", event.target.value)}
            >
              <option value="ANC">Antenatal</option>
              <option value="LABOUR">In labour or delivery</option>
              <option value="PNC">Postnatal</option>
              <option value="NONE">Not currently pregnant</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="edd">Expected delivery (optional)</label>
            <input
              id="edd"
              type="date"
              value={form.expected_delivery_date}
              onChange={(event) => set("expected_delivery_date", event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="consent-date">Consent form signed on</label>
            <input
              id="consent-date"
              type="date"
              required
              value={form.consent_date}
              onChange={(event) => set("consent_date", event.target.value)}
            />
            <FieldError error={enrol.error} field="consent_given_at" />
          </div>
          <div className="field">
            <label htmlFor="consent-ref">Consent form reference</label>
            <input
              id="consent-ref"
              required
              value={form.consent_form_reference}
              onChange={(event) => set("consent_form_reference", event.target.value)}
            />
            <FieldError error={enrol.error} field="consent_form_reference" />
          </div>
        </div>
        <div className="field">
          <label className="check">
            <input
              type="checkbox"
              checked={form.sms_contact_permitted}
              onChange={(event) => set("sms_contact_permitted", event.target.checked)}
            />
            She agreed to receive SMS. This is separate from consent to enrol.
          </label>
        </div>
        <div className="sheet-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button disabled={enrol.isPending}>Enrol</button>
        </div>
      </form>
    </Modal>
  );
}

function RegisterInfantModal({
  mother,
  onClose,
}: {
  mother: Client;
  onClose: () => void;
}) {
  const register = useRegisterInfant();
  // One id for this form. If the reply is lost and Register is pressed again,
  // the server recognises the id and returns the infant it already made.
  const [id] = useState(() => crypto.randomUUID());
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [sex, setSex] = useState("F");
  const [givenName, setGivenName] = useState("");

  return (
    <Modal
      title={`Register an infant of ${displayName(mother, mother.client_code)}`}
      onClose={onClose}
    >
      <p>This also creates the test schedule: birth, 6 weeks, 9 months and 18 months.</p>
      <ErrorBanner error={register.error} />
      <div className="field">
        <label htmlFor="dob">Date of birth</label>
        <input
          id="dob"
          type="date"
          value={dateOfBirth}
          onChange={(event) => setDateOfBirth(event.target.value)}
        />
        <FieldError error={register.error} field="date_of_birth" />
      </div>
      <div className="field">
        <label htmlFor="sex">Sex</label>
        <select id="sex" value={sex} onChange={(event) => setSex(event.target.value)}>
          <option value="F">Female</option>
          <option value="M">Male</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="given-name">Given name (optional)</label>
        <input
          id="given-name"
          value={givenName}
          onChange={(event) => setGivenName(event.target.value)}
        />
      </div>
      <div className="sheet-actions">
        <button className="secondary" onClick={onClose}>Cancel</button>
        <button
          disabled={!dateOfBirth || register.isPending}
          onClick={() =>
            register.mutate(
              {
                id,
                mother: mother.client_code,
                // Always the mother's facility: the server refuses a
                // mismatch, and an infant is registered where the mother is
                // in care.
                facility: mother.facility,
                date_of_birth: dateOfBirth,
                sex,
                given_name: givenName.trim() || undefined,
              },
              { onSuccess: onClose },
            )
          }
        >
          Register
        </button>
      </div>
    </Modal>
  );
}
