/**
 * The automatic WhatsApp reminders to mentor mothers.
 *
 * It answers three questions: do they run, what do they say, and who gets them.
 * A schedule that dies makes no noise, so the last run is on the page.
 */

import { useState } from "react";
import { useOutletContext } from "react-router-dom";

import {
  useMentorMotherList,
  useRecordAgreement,
  useReminders,
  useSwitchReminder,
} from "../api/hooks";
import type { Me, MentorMother, WhatsApp } from "../api/types";
import { AUTH_MODE } from "../auth/AuthContext";
import { Icon } from "../components/icons";
import {
  ErrorBanner,
  Facts,
  Loading,
  LoadProblem,
  Sheet,
  Switch,
  useListState,
  Worklist,
} from "../components/ui";
import { displayName, formatDateTime } from "../lib/format";

const STATE: Record<WhatsApp, [tone: string, name: string]> = {
  ON: ["ok", "On"],
  OFF: ["muted", "Not asked"],
  STOPPED: ["warn", "She stopped"],
};

export function RemindersPage() {
  const me = useOutletContext<Me>();
  const reminders = useReminders();
  const change = useSwitchReminder();
  const { data } = reminders;

  return (
    <>
      <h1>Reminders</h1>
      <LoadProblem query={reminders} />
      {!data && !reminders.error && <Loading rows={2} what="reminders" />}
      {data && (
        <>
          {!data.connected && (
            <p className="notice-card">
              <Icon name="chat" />
              {AUTH_MODE === "demo"
                ? "This demonstration sends no messages. The numbers are made up."
                : "WhatsApp is not connected yet, so no reminder is sent."}
            </p>
          )}
          <div className="cards">
            {data.reminders.map((reminder) => (
              <section className="card" key={reminder.key}>
                <div className="switch-row">
                  <h2>{reminder.name}</h2>
                  {data.may_switch ? (
                    <Switch
                      label={reminder.name}
                      on={reminder.on}
                      disabled={change.isPending}
                      onChange={(on) => change.mutate({ key: reminder.key, on })}
                    />
                  ) : (
                    !reminder.on && <span className="pill warn">Paused</span>
                  )}
                </div>
                <p>Monday to Saturday, {reminder.time}</p>
                <p className="bubble">{reminder.text}</p>
                <p>
                  {reminder.last_run_at
                    ? `Last run ${formatDateTime(reminder.last_run_at)}`
                    : "It has not run yet."}
                </p>
              </section>
            ))}
          </div>
          <ErrorBanner error={change.error} />

          <header className="section">
            <h2>Last 7 days</h2>
          </header>
          <div className="stat-row">
            <div className="stat">
              <div className="stat-value">{data.sent.toLocaleString("en-NG")}</div>
              <div className="stat-label">Sent on WhatsApp</div>
            </div>
            <div className="stat">
              <div className="stat-value">{data.delivered.toLocaleString("en-NG")}</div>
              <div className="stat-label">Arrived</div>
            </div>
            <div className="stat">
              <div className="stat-value">{data.texted_instead.toLocaleString("en-NG")}</div>
              <div className="stat-label">Sent as a text instead</div>
            </div>
          </div>
        </>
      )}
      <header className="section">
        <h2>Mentor mothers</h2>
      </header>
      <People me={me} />
    </>
  );
}

function People({ me }: { me: Me }) {
  const list = useListState({ status: "ACTIVE", ordering: "staff_code" });
  const mentors = useMentorMotherList(list.params);
  const [open, setOpen] = useState<MentorMother | null>(null);

  return (
    <>
      <Worklist
        label="Mentor mothers"
        query={mentors}
        list={list}
        empty="No active mentor mother."
        row={(mentor) => {
          const [tone, name] = STATE[mentor.whatsapp];
          return {
            title: displayName(mentor, mentor.staff_code),
            sub: mentor.has_smartphone ? "Smartphone" : "No smartphone, texts only",
            tag: mentor.has_smartphone && <span className={`pill ${tone}`}>{name}</span>,
          };
        }}
        onOpen={setOpen}
      />
      {open && <Person mentor={open} me={me} onClose={() => setOpen(null)} />}
    </>
  );
}

const MEANING: Record<WhatsApp, string> = {
  ON: "She agreed. On the days when she has tasks, a message says what to do first.",
  OFF: "Ask her first. Tell her that the messages show programme codes and what to do, and that other people may read her phone.",
  STOPPED:
    "She stopped these messages herself. Only she can start them again: she sends START to the MMDSA number, or uses Settings.",
};

function Person({ mentor, me, onClose }: { mentor: MentorMother; me: Me; onClose: () => void }) {
  const record = useRecordAgreement();
  const [saidYes, setSaidYes] = useState(false);
  const { whatsapp } = mentor;

  return (
    <Sheet title={displayName(mentor, mentor.staff_code)} onClose={onClose}>
      <Facts
        items={[
          ["Staff code", <span className="code">{mentor.staff_code}</span>],
          ["WhatsApp reminders", STATE[whatsapp][1]],
        ]}
      />
      <p>
        {mentor.has_smartphone
          ? MEANING[whatsapp]
          : "She has no smartphone. MMDSA sends her texts."}
      </p>
      <ErrorBanner error={record.error} />
      {me.may_enter_clinical_data && mentor.has_smartphone && whatsapp !== "STOPPED" && (
        <>
          {whatsapp === "OFF" && (
            <label className="check">
              <input
                type="checkbox"
                checked={saidYes}
                onChange={(event) => setSaidYes(event.target.checked)}
              />
              I asked her, and she said yes.
            </label>
          )}
          <div className="sheet-actions">
            <button
              className={whatsapp === "ON" ? "secondary" : ""}
              disabled={record.isPending || (whatsapp === "OFF" && !saidYes)}
              onClick={() =>
                record.mutate({ id: mentor.id, agreed: whatsapp === "OFF" }, { onSuccess: onClose })
              }
            >
              {whatsapp === "ON" ? "Turn off" : "Turn on"}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
