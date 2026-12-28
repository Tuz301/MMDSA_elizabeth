/** Her families, by code. A name is fetched when she asks, and never kept. */

import { useEffect, useState } from "react";
import { Linking, View } from "react-native";

import { Offline } from "../api";
import { api } from "../core";
import { useApp } from "../state";
import { useColors } from "../theme";
import type { Family } from "../types";
import { Button, Card, Field, Notice, Page, Pill, Row, T } from "../ui";
import { day } from "../words";
import { VisitCard } from "./Visits";

export function matches(family: Family, text: string) {
  const wanted = text.trim().toUpperCase();
  return !wanted || family.code.includes(wanted) || family.infants.some((i) => i.code.includes(wanted));
}

export function FamilyCard({ family, onPress }: { family: Family; onPress: () => void }) {
  const c = useColors();
  const next = family.infants.map((i) => i.next_appointment).filter(Boolean).sort()[0];
  return (
    <Card onPress={onPress} label={`Family ${family.code}`}>
      <T kind="code">{family.code}</T>
      {family.infants.length > 0 && <T color={c.soft}>{`Child ${family.infants.map((i) => i.code).join(", ")}`}</T>}
      <T color={c.soft}>{family.last_visit ? `Last visit: ${day(family.last_visit)}` : "No visit yet"}</T>
      {next && <Pill tone="quiet">{`Appointment: ${day(next)}`}</Pill>}
    </Card>
  );
}

export function FamilySearch({ onPick }: { onPick: (family: Family) => void }) {
  const { caseload } = useApp();
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);
  const found = (caseload?.clients ?? []).filter((f) => matches(f, text));
  const shown = all ? found : found.slice(0, 20);
  return (
    <>
      <Field label="Search a code" value={text} onChangeText={setText} autoCapitalize="characters" autoCorrect={false} autoComplete="off" />
      {shown.map((f) => <FamilyCard key={f.code} family={f} onPress={() => onPick(f)} />)}
      {found.length === 0 && <T>{caseload ? "No family has that code." : "Your families are not on this phone yet. Find a network first."}</T>}
      {found.length > shown.length && <Button kind="quiet" label={`Show all ${found.length}`} onPress={() => setAll(true)} />}
    </>
  );
}

export function Families() {
  const { open } = useApp();
  return (
    <Page title="Families">
      <FamilySearch onPick={(f) => open({ name: "family", code: f.code })} />
    </Page>
  );
}

interface Person {
  client_code: string;
  full_name?: string;
  phone_number?: string;
  household_address?: string;
}

export function FamilyPage({ code }: { code: string }) {
  const { caseload, visits, locked, back, open } = useApp();
  const [person, setPerson] = useState<Person | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const family = caseload?.clients.find((f) => f.code === code);
  const history = visits.filter((v) => v.client === code).slice(0, 10);
  const tasks = (caseload?.tasks ?? []).filter((t) => t.client === code);

  // The phone was put down. The name goes from the screen and from memory.
  useEffect(() => {
    if (locked) setPerson(null);
  }, [locked]);

  async function show() {
    setBusy(true);
    setProblem(null);
    try {
      const { results } = await api<{ results: Person[] }>("GET", `/registry/clients/?search=${encodeURIComponent(code)}`);
      const found = results.find((r) => r.client_code === code);
      if (found) setPerson(found);
      else setProblem("MMDSA did not find this family. Tell your supervisor.");
    } catch (error) {
      setProblem(error instanceof Offline ? "You need a network to see the name and number." : "MMDSA could not show the name.");
    }
    setBusy(false);
  }

  return (
    <Page
      title="Family"
      onBack={back}
      footer={<Button label="Record a visit" icon="plus" onPress={() => open({ name: "visit", client: code, infant: family?.infants.length === 1 ? family.infants[0].code : null })} />}
    >
      <T kind="title">{code}</T>
      {tasks.map((t, i) => <Card key={i} tone={t.urgent ? "urgent" : undefined}><T>{t.text}</T></Card>)}
      <Card>
        {person ? (
          <>
            <Row label="Name" value={person.full_name || "Not saved"} />
            <Row label="House" value={person.household_address || "Not saved"} />
            {person.phone_number ? (
              <Button label="Call her" icon="phone" onPress={() => void Linking.openURL(`tel:${person.phone_number}`)} />
            ) : <Row label="Phone" value="Not saved" />}
          </>
        ) : (
          <>
            <T>The name and phone number are not kept on your phone.</T>
            {problem && <Notice>{problem}</Notice>}
            <Button kind="quiet" label="Show name and number" busy={busy} onPress={() => void show()} style={{ marginTop: 8 }} />
          </>
        )}
      </Card>
      {family?.infants.map((i) => (
        <Card key={i.code}>
          <Row label="Child" value={i.code} />
          <Row label="Next appointment" value={i.next_appointment ? day(i.next_appointment) : "None"} />
        </Card>
      ))}
      {history.length > 0 && <T kind="heading">Visits</T>}
      {history.map((v) => <VisitCard key={v.id} visit={v} />)}
    </Page>
  );
}
