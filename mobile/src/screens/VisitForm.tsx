/**
 * Record a visit, at the door, with or without a network.
 *
 * The phone starts to look for its place when the page opens, because the
 * first readings are poor. She can always save, also with no place: a missing
 * place is a question for later, and a missing visit is lost work.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { DEMO } from "../config";
import { findPlace, uuid, type Place } from "../native";
import { useApp } from "../state";
import { useColors } from "../theme";
import { PURPOSES, RESULTS, type Purpose, type Result, type Visit } from "../types";
import { Button, Card, Choices, Field, Icon, Page, T } from "../ui";
import { makeVisit, MAX_NOTES, missing, WEAK_METRES, type VisitForm as Form } from "../visits";
import { FamilySearch } from "./Families";

const PURPOSE_OPTIONS = Object.entries(PURPOSES) as [Purpose, string][];
const RESULT_OPTIONS = Object.entries(RESULTS) as [Result, string][];

function PlaceCard({ place, onAgain }: { place: Place | null; onAgain: () => void }) {
  const c = useColors();
  const metres = place?.kind === "found" ? place.position.location_accuracy_metres : null;
  const good = metres !== null && metres <= WEAK_METRES;
  const text = !place
    ? "Looking for your location. You can fill in the rest."
    : place.kind === "found"
      ? good ? `Location found, within ${metres} metres` : "The signal is weak. Stand outside the house and try again."
      : {
          denied: "MMDSA may not use your location. Allow it in the phone settings.",
          off: "Location is off. Turn it on, then try again.",
          none: "No location found. Stand outside the house and try again.",
          mocked: "Another app gives your phone a false location. Close that app, then try again.",
        }[place.kind];
  return (
    <Card>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <Icon name={good ? "check" : "pin"} color={good ? c.ok : place ? c.warn : c.soft} />
        <T kind="strong" style={{ flex: 1 }}>{text}</T>
      </View>
      {place && !good && <Button kind="quiet" label="Try again" onPress={onAgain} style={{ marginTop: 10 }} />}
    </Card>
  );
}

export function VisitForm({ client, infant = null, earlier }: { client?: string; infant?: string | null; earlier?: Visit }) {
  const c = useColors();
  const { caseload, store, reload, refresh, say, back } = useApp();
  const [form, setForm] = useState<Form>({
    client: earlier?.client ?? client ?? "",
    infant: earlier?.infant ?? infant,
    purpose: earlier?.purpose ?? null,
    result: earlier?.result ?? null,
    notes: earlier?.notes ?? "",
  });
  const [place, setPlace] = useState<Place | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const change = (part: Partial<Form>) => {
    setProblem(null);
    setForm((f) => ({ ...f, ...part }));
  };
  const family = caseload?.clients.find((f) => f.code === form.client);

  const mounted = useRef(true);
  const look = useCallback(async () => {
    setPlace(null);
    const found = await findPlace();
    if (mounted.current) setPlace(found);
  }, []);
  useEffect(() => {
    mounted.current = true;
    if (!earlier) void look();
    return () => {
      mounted.current = false;
    };
  }, [earlier, look]);

  async function save() {
    const wrong = missing(form);
    if (wrong) return setProblem(wrong);
    setBusy(true);
    let position = place?.kind === "found" ? place.position : null;
    // A tester's real place never leaves the phone. The server puts in its own.
    if (DEMO && position) position = { ...position, latitude: "9.000000", longitude: "7.000000" };
    const visit = makeVisit(form, position, uuid(), new Date(), earlier);
    try {
      await store.put({ [`visit:${visit.id}`]: visit });
    } catch {
      setBusy(false);
      return setProblem("The phone could not save the visit. Free some space, then try again.");
    }
    await reload();
    say("Visit saved");
    back();
    void refresh();
  }

  const touched = form.purpose !== null || form.result !== null || form.notes !== "";
  const leave = () => (touched && !leaving ? setLeaving(true) : back());

  return (
    <Page
      title={earlier ? "Correct a visit" : "Record a visit"}
      onBack={leave}
      footer={
        leaving ? (
          <>
            <T kind="strong" style={{ textAlign: "center" }}>Leave without saving?</T>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button label="Stay" onPress={() => setLeaving(false)} style={{ flex: 1 }} />
              <Button label="Leave" kind="quiet" onPress={back} style={{ flex: 1 }} />
            </View>
          </>
        ) : form.client ? (
          <>
            {problem && <T role="alert" kind="strong" color={c.warn} style={{ textAlign: "center" }}>{problem}</T>}
            <Button label="Save visit" busy={busy} onPress={() => void save()} />
          </>
        ) : undefined
      }
    >
      {!form.client ? (
        <>
          <T kind="heading">Which family?</T>
          <FamilySearch onPick={(f) => change({ client: f.code, infant: f.infants.length === 1 ? f.infants[0].code : null })} />
        </>
      ) : (
        <>
          <Card>
            <T kind="code">{form.client}</T>
            {!client && !earlier && <Button kind="quiet" label="Choose another family" onPress={() => change({ client: "", infant: null })} style={{ marginTop: 8 }} />}
          </Card>
          {!earlier && <PlaceCard place={place} onAgain={() => void look()} />}
          {family && family.infants.length > 0 && (
            <Choices
              label="Which child?"
              options={[...family.infants.map((i) => [i.code, i.code] as const), ["", "No child"] as const]}
              value={form.infant ?? ""}
              onChange={(code) => change({ infant: code || null })}
            />
          )}
          <Choices label="Why did you go?" options={PURPOSE_OPTIONS} value={form.purpose} onChange={(purpose) => change({ purpose })} />
          <Choices label="What happened?" options={RESULT_OPTIONS} value={form.result} onChange={(result) => change({ result })} />
          <Field
            label="Notes, if you need them"
            placeholder="Do not write names or results"
            value={form.notes}
            onChangeText={(notes) => change({ notes })}
            multiline
            maxLength={MAX_NOTES}
            style={{ minHeight: 110, textAlignVertical: "top" }}
          />
        </>
      )}
    </Page>
  );
}
