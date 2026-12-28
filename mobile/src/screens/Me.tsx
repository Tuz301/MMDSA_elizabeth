/** Her account on this phone. */

import { useEffect, useState } from "react";
import { View } from "react-native";

import { Offline } from "../api";
import { DEMO, VERSION } from "../config";
import { api } from "../core";
import { useApp } from "../state";
import type { ThemeChoice } from "../theme";
import { Button, Card, Choices, Notice, Page, Row, T } from "../ui";
import { moment, visits as visitWords } from "../words";

const LOOKS: [ThemeChoice, string][] = [["light", "Light"], ["dark", "Dark"], ["device", "Same as phone"]];
type Reminders = "ON" | "OFF" | "STOPPED";

export function Me({ look, onLook }: { look: ThemeChoice; onLook: (choice: ThemeChoice) => void }) {
  const { caseload, visits, synced, syncing, refresh, signOut, changePin, say } = useApp();
  const [reminders, setReminders] = useState<Reminders | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const unsent = visits.filter((v) => v.state !== "sent").length;

  useEffect(() => {
    api<{ whatsapp: Reminders | null }>("GET", "/accounts/me/").then((me) => setReminders(me.whatsapp), () => undefined);
  }, []);

  async function change(on: boolean) {
    setProblem(null);
    try {
      await api("PATCH", "/messaging/reminders/mine/", { on });
      setReminders(on ? "ON" : "STOPPED");
      say("Saved");
    } catch (error) {
      setProblem(error instanceof Offline ? "You need a network to change this." : "MMDSA could not change this.");
    }
  }

  return (
    <Page title="Me">
      <Card>
        <Row label="Staff code" value={caseload?.staff_code ?? "Not known yet"} />
        <Row label="Health centre" value={caseload?.facility ?? "Not known yet"} />
        <Row label="Last connection" value={synced ? moment(synced.at) : "Never"} />
        <Button kind="quiet" label="Connect now" busy={syncing} onPress={() => void refresh()} />
      </Card>
      <Card><Choices label="Screen" options={LOOKS} value={look} onChange={onLook} /></Card>
      {reminders && (
        <Card>
          <Choices label="WhatsApp reminders" options={[["ON", "On"], ["OFF", "Off"]]} value={reminders === "ON" ? "ON" : "OFF"} onChange={(v) => void change(v === "ON")} />
          <T style={{ marginTop: 8 }}>A message says what to do first, for which code. It never gives a name.</T>
          {problem && <Notice>{problem}</Notice>}
        </Card>
      )}
      <Card>
        <T kind="heading">Security</T>
        <T>MMDSA locks one minute after you leave it. The records on this phone are encrypted.</T>
        <Button kind="quiet" label="Change my four numbers" onPress={changePin} style={{ marginTop: 8 }} />
      </Card>
      {leaving ? (
        <Card>
          <T kind="heading">Sign out?</T>
          <T>
            {unsent > 0
              ? `${visitWords(unsent)} on this phone did not reach the office. They stay here, locked, until you sign in again.`
              : "Your families are removed from this phone. You need a network to sign in again."}
          </T>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 8 }}>
            <Button label="Stay" onPress={() => setLeaving(false)} style={{ flex: 1 }} />
            <Button kind="quiet" label="Sign out" busy={busy} onPress={() => { setBusy(true); void signOut(); }} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : (
        <Button kind="quiet" label="Sign out" onPress={() => setLeaving(true)} />
      )}
      <T kind="small" style={{ textAlign: "center" }}>{`MMDSA ${VERSION}${DEMO ? ", demonstration" : ""}`}</T>
    </Page>
  );
}
