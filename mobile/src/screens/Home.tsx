/** What to do today, and whether her work has reached the office. */

import { RefreshControl, View } from "react-native";

import { useApp } from "../state";
import { useColors } from "../theme";
import type { Task } from "../types";
import { Button, Card, Icon, Notice, Page, Pill, T } from "../ui";
import { lagosDate } from "../visits";
import { moment, visits as visitWords } from "../words";

function greeting() {
  const hour = (new Date().getUTCHours() + 1) % 24;
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/** The server puts the code at the start, for messages. Here it is the title. */
function body(task: Task) {
  const text = task.infant ? task.text.replace(`${task.infant}: `, "") : task.text;
  return text.replace(/^URGENT\. /, "").replace(/^./, (first) => first.toUpperCase());
}

const OLD_MS = 3 * 86_400_000;

export function SyncLine() {
  const c = useColors();
  const { visits, synced, syncing, problem, refresh } = useApp();
  const waiting = visits.filter((v) => v.state === "waiting").length;
  const all = waiting === 0;
  const text = syncing
    ? "Sending…"
    : waiting > 0
      ? `${visitWords(waiting)} saved on this phone. ${problem === "offline" ? "They go when you have a network." : "Tap to send."}`
      : synced ? `All sent. ${moment(synced.at)}` : "Tap to connect";
  return (
    <Card onPress={() => void refresh()} label={text}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Icon name={all ? "check" : "clock"} color={all ? c.ok : c.warn} />
        <T kind="strong" style={{ flex: 1 }}>{text}</T>
      </View>
    </Card>
  );
}

export function Home() {
  const c = useColors();
  const { caseload, visits, synced, syncing, problem, refresh, open } = useApp();
  const tasks = caseload?.tasks ?? [];
  const urgent = tasks.filter((t) => t.urgent).length;
  const today = lagosDate(new Date());
  const seen = new Set(visits.filter((v) => v.visit_date === today).map((v) => v.client));
  const refused = visits.filter((v) => v.state === "refused").length;
  const old = synced !== null && Date.now() - Date.parse(synced.at) > OLD_MS;

  return (
    <Page title={greeting()} refresh={<RefreshControl refreshing={syncing} onRefresh={() => void refresh()} />}>
      {problem === "stopped" && <Notice>Your account is not active. Call your supervisor.</Notice>}
      {problem === "ended" && <Notice>You must sign in again to send your visits. Go to Me, then Sign out.</Notice>}
      {synced?.clockWrong && <Notice icon="clock">The date or time on your phone is wrong. Correct it in the phone settings.</Notice>}
      {old && <Notice icon="clock">This list is old. Find a network and pull down to renew it.</Notice>}
      {refused > 0 && <Notice>{`${visitWords(refused)} need a correction. Look under Visits.`}</Notice>}

      {caseload && (
        <View style={{ borderRadius: 26, padding: 22, backgroundColor: urgent ? c.urgentFill : c.okFill, flexDirection: "row", alignItems: "center", gap: 18 }}>
          {urgent > 0 ? (
            <T color="#ffffff" style={{ fontSize: 60, lineHeight: 66, fontWeight: "800" }}>{urgent}</T>
          ) : (
            <Icon name="check" size={48} color="#ffffff" />
          )}
          <T kind="heading" color="#ffffff" style={{ flex: 1 }}>
            {urgent > 0 ? `urgent ${urgent === 1 ? "task" : "tasks"} for today` : tasks.length ? "Nothing urgent today" : "You have no open tasks"}
          </T>
        </View>
      )}
      <SyncLine />
      <Button label="Record a visit" icon="plus" onPress={() => open({ name: "visit" })} />

      {tasks.length > 0 && <T kind="heading" style={{ marginTop: 8 }}>Your tasks</T>}
      {tasks.map((task, i) => (
        <Card
          key={i}
          tone={task.urgent ? "urgent" : undefined}
          label={`${task.infant ?? "Task"}. ${body(task)}`}
          onPress={task.client ? () => open({ name: "family", code: task.client! }) : undefined}
        >
          {task.infant && (
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <T kind="code">{task.infant}</T>
              {task.client && seen.has(task.client) ? <Pill tone="ok">Visited today</Pill> : task.urgent && <Pill tone="urgent">Urgent</Pill>}
            </View>
          )}
          <T>{body(task)}</T>
        </Card>
      ))}
    </Page>
  );
}
