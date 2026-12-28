/** Every visit, and whether the office has it. */

import { View } from "react-native";

import { useApp } from "../state";
import { useColors } from "../theme";
import { PURPOSES, RESULTS, type Visit } from "../types";
import { Button, Card, Page, Pill, T } from "../ui";
import { inOrder } from "../visits";
import { day, placeWords } from "../words";
import { SyncLine } from "./Home";

export function VisitCard({ visit }: { visit: Visit }) {
  const c = useColors();
  const { open } = useApp();
  const [tone, state] = ({ waiting: ["warn", "On this phone"], sent: ["ok", "Sent"], refused: ["urgent", "Correct this"] } as const)[visit.state];
  const place = placeWords(visit);
  return (
    <Card>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <T kind="strong">{day(visit.visit_date)}</T>
        <Pill tone={tone}>{state}</Pill>
      </View>
      <T kind="code">{visit.client}</T>
      <T color={c.soft}>{`${PURPOSES[visit.purpose] ?? "Visit"}. ${RESULTS[visit.result] ?? ""}`}</T>
      {place && <T color={c.soft}>{place}</T>}
      {visit.state === "refused" && (
        <>
          <T kind="strong" color={c.warn}>{visit.problem}</T>
          <Button kind="quiet" label="Correct this visit" onPress={() => open({ name: "visit", earlier: visit })} style={{ marginTop: 8 }} />
        </>
      )}
    </Card>
  );
}

export function Visits() {
  const { visits } = useApp();
  return (
    <Page title="Visits">
      <SyncLine />
      {visits.length === 0 && <T>You have not recorded a visit yet.</T>}
      {inOrder(visits).slice(0, 100).map((v) => <VisitCard key={v.id} visit={v} />)}
    </Page>
  );
}
