/**
 * Settings: who I am here, how the screen looks, which messages I get, and how
 * to leave safely.
 *
 * Role, site and telephone number are shown and not edited. An urgent text goes
 * to that number, so a change made at an unattended screen could send the
 * warning about an infant to the wrong person.
 */

import { useOutletContext } from "react-router-dom";

import { useSwitchMyReminders } from "../api/hooks";
import type { Me, Role } from "../api/types";
import { AUTH_MODE, useAuth } from "../auth/AuthContext";
import { IDLE_MINUTES } from "../auth/useIdleSignOut";
import { Icon, type IconName } from "../components/icons";
import { LEAVE, scopeName } from "../components/Layout";
import { ErrorBanner, Facts, Switch } from "../components/ui";
import { setTheme, useTheme, type ThemeChoice } from "../lib/theme";

const THEMES: [ThemeChoice, string, IconName][] = [
  ["light", "Light", "sun"],
  ["dark", "Dark", "moon"],
  ["device", "Same as device", "device"],
];
/** The roles that get the text about a positive result nobody has seen. */
const GETS_URGENT_TEXTS: Role[] = ["FACILITY_SUPERVISOR", "STATE_MANAGER"];

export function SettingsPage() {
  const me = useOutletContext<Me>();
  const { signOut } = useAuth();
  const { choice } = useTheme();

  return (
    <>
      <h1>Settings</h1>
      <div className="cards">
        <section className="card" aria-label="Your account">
          <div className="who">
            <i><Icon name="person" /></i>
            <div>
              <strong>{me.role_display}</strong>
              <span>{scopeName(me)}</span>
            </div>
          </div>
          <Facts
            items={[
              ["Username", me.username],
              ["Email", me.email],
              ["Staff code", me.mentor_mother_staff_code],
              ["Phone number", me.phone_ending ? `Ends in ${me.phone_ending}` : "None saved"],
            ]}
          />
          <p>Is something wrong here? Ask your state programme manager to correct it.</p>
        </section>

        <section className="card">
          <h2 id="look">Appearance</h2>
          <div className="choices" role="radiogroup" aria-labelledby="look">
            {THEMES.map(([key, name, icon]) => (
              <button key={key} role="radio" aria-checked={choice === key} onClick={() => setTheme(key)}>
                <Icon name={icon} />
                {name}
              </button>
            ))}
          </div>
        </section>

        {me.whatsapp !== null && <MyReminders on={me.whatsapp === "ON"} />}
        {GETS_URGENT_TEXTS.includes(me.role) && (
          <section className="card">
            <h2>Urgent texts</h2>
            <p>
              {me.phone_ending
                ? `You get a text on the number ending ${me.phone_ending} when a positive result waits too long. This cannot be turned off.`
                : "No phone number is saved, so you get no text when a positive result waits too long."}
            </p>
          </section>
        )}

        <section className="card">
          <h2>Security</h2>
          <p>
            {AUTH_MODE === "demo"
              ? `In the real service you are signed out after ${IDLE_MINUTES} minutes without use.`
              : `You are signed out after ${IDLE_MINUTES} minutes without use.`}{" "}
            Each time somebody opens a name or a phone number, MMDSA records who did it.
          </p>
          <button className="secondary" onClick={signOut}>
            <Icon name="leave" /> {LEAVE}
          </button>
        </section>
      </div>
    </>
  );
}

function MyReminders({ on }: { on: boolean }) {
  const change = useSwitchMyReminders();
  return (
    <section className="card">
      <div className="switch-row">
        <h2>WhatsApp reminders</h2>
        <Switch
          label="WhatsApp reminders"
          on={on}
          disabled={change.isPending}
          onChange={(next) => change.mutate(next)}
        />
      </div>
      <ErrorBanner error={change.error} />
      <p>
        On the days when you have tasks, a message says what to do first, for which programme
        code, and by when. It never gives a name.
      </p>
    </section>
  );
}
