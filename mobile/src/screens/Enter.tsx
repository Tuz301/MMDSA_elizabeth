/** Getting in: the account one time, the four numbers each time. */

import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Offline } from "../api";
import type { Step } from "../cognito";
import { DEMO } from "../config";
import { account, cognito, demo } from "../core";
import { hash, secrets, uuid } from "../native";
import { checkPin, setPin, tooEasy } from "../pin";
import { useColors } from "../theme";
import { Button, Field, Icon, Notice, Page, T } from "../ui";

const words = (error: unknown) =>
  error instanceof Offline
    ? "There is no connection. The first time, MMDSA needs one."
    : error instanceof Error ? error.message : "Something went wrong.";

export function SignIn({ why, onIn }: { why: string | null; onIn: () => Promise<void> }) {
  const [step, setStep] = useState<Step | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState(why);
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<Step | null>) {
    setBusy(true);
    setProblem(null);
    try {
      const next = await work();
      if (next && next.kind !== "in") {
        setStep(next);
        setPassword("");
      } else {
        if (next) await account.keep(next.tokens);
        await onIn();
      }
    } catch (error) {
      setProblem(words(error));
      setBusy(false);
      return;
    }
    setBusy(false);
  }

  return (
    <Page title="MMDSA">
      {problem && <Notice>{problem}</Notice>}
      {DEMO ? (
        <>
          <T>Try the app with made-up families. Do not type real names. Your real location is not stored.</T>
          <Button label="Start as a mentor mother" busy={busy} onPress={() => void run(async () => { await demo.enter(); return null; })} />
        </>
      ) : step?.kind === "code" ? (
        <>
          <T>{step.by === "sms" ? "We sent a code to your phone in a text message." : "Open your code app and type the code for MMDSA."}</T>
          <Field label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" maxLength={8} autoFocus />
          <Button label="Continue" busy={busy} disabled={code.trim().length < 6} onPress={() => void run(() => cognito.giveCode(step, code))} />
          <Button label="Start again" kind="quiet" onPress={() => { setStep(null); setCode(""); }} />
        </>
      ) : step?.kind === "new-password" ? (
        <>
          <T>Choose your own password. Use 12 or more characters, with a capital letter, a number and a symbol.</T>
          <Field label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" autoCapitalize="none" />
          <Field label="The same password again" value={again} onChangeText={setAgain} secureTextEntry autoCapitalize="none" error={again && again !== password ? "The two are different." : undefined} />
          <Button label="Continue" busy={busy} disabled={password.length < 12 || again !== password} onPress={() => void run(() => cognito.newPassword(step, password))} />
        </>
      ) : (
        <>
          <T>Sign in with the account from your programme.</T>
          <Field label="Username" value={name} onChangeText={setName} autoCapitalize="none" autoCorrect={false} autoComplete="username" />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" />
          <Button label="Sign in" busy={busy} disabled={!name.trim() || !password} onPress={() => void run(() => cognito.signIn(name.trim(), password))} />
        </>
      )}
    </Page>
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "erase"];

function Pad({ title, detail, problem, blocked, onFull }: { title: string; detail?: string; problem: string | null; blocked?: boolean; onFull: (pin: string) => Promise<void> }) {
  const c = useColors();
  const edge = useSafeAreaInsets();
  const [pin, setPin] = useState("");
  const busy = useRef(false);

  async function press(key: string) {
    if (busy.current || blocked) return;
    if (key === "erase") return setPin((p) => p.slice(0, -1));
    const next = pin + key;
    setPin(next);
    if (next.length < 4) return;
    busy.current = true;
    await onFull(next);
    setPin("");
    busy.current = false;
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.paper, alignItems: "center", justifyContent: "center", gap: 22, padding: 20, paddingTop: edge.top + 20, paddingBottom: edge.bottom + 20 }}>
      <T kind="title" style={{ textAlign: "center" }}>{title}</T>
      {detail && <T color={c.soft} style={{ textAlign: "center", maxWidth: 340 }}>{detail}</T>}
      <View accessibilityLabel={`${pin.length} of 4 numbers`} style={{ flexDirection: "row", gap: 18, height: 22 }}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: c.accent, backgroundColor: i < pin.length ? c.accent : "transparent" }} />
        ))}
      </View>
      <T role="alert" kind="strong" color={c.warn} style={{ minHeight: 48, textAlign: "center", maxWidth: 340 }}>{problem ?? ""}</T>
      <View style={{ flexDirection: "row", flexWrap: "wrap", width: 282, gap: 15 }}>
        {KEYS.map((key, i) =>
          key === "" ? <View key={i} style={{ width: 84, height: 68 }} /> : (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={key === "erase" ? "Erase" : key}
              disabled={blocked}
              onPress={() => void press(key)}
              style={({ pressed }) => ({ width: 84, height: 68, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.accentSoft : c.card, opacity: blocked ? 0.4 : 1 })}
            >
              {key === "erase" ? <Icon name="erase" size={28} /> : <T kind="title">{key}</T>}
            </Pressable>
          ),
        )}
      </View>
    </View>
  );
}

export function ChoosePin({ onDone }: { onDone: () => void }) {
  const [first, setFirst] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Pad
      key={first ? "again" : "first"}
      title={first ? "Type them again" : "Choose four numbers"}
      detail={first ? undefined : "You need them each time you open MMDSA. Do not use the numbers that unlock your phone."}
      problem={problem}
      onFull={async (pin) => {
        if (!first) {
          if (tooEasy(pin)) return setProblem("That is too easy to guess. Choose others.");
          setProblem(null);
          return setFirst(pin);
        }
        if (pin !== first) {
          setFirst(null);
          return setProblem("The numbers were different. Start again.");
        }
        await setPin(secrets, hash, uuid(), pin);
        onDone();
      }}
    />
  );
}

export function Locked({ onOpen, onForgot }: { onOpen: () => void; onForgot: () => void }) {
  const c = useColors();
  const [problem, setProblem] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const left = Math.max(0, Math.ceil((until - now) / 1000));

  useEffect(() => {
    if (until <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [until]);

  return (
    <View style={{ flex: 1, backgroundColor: c.paper }}>
      <Pad
        title="Your four numbers"
        problem={left > 0 ? `Wait ${left} seconds, then try again.` : problem}
        blocked={left > 0}
        onFull={async (pin) => {
          const answer = await checkPin(secrets, hash, pin);
          if (answer.ok) return onOpen();
          if (answer.out) return onForgot();
          setProblem(answer.left <= 5 ? `Not right. ${answer.left} tries left.` : "Not right. Try again.");
          if (answer.waitSeconds) {
            setNow(Date.now());
            setUntil(Date.now() + answer.waitSeconds * 1000);
          }
        }}
      />
      <View style={{ paddingHorizontal: 20, paddingBottom: 28, minHeight: 76, alignItems: "center" }}>
        {forgot ? (
          <View style={{ width: "100%", maxWidth: 400, gap: 10 }}>
            <T style={{ textAlign: "center" }}>You need a network to sign in again. Your visits stay on this phone.</T>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button label="Go back" onPress={() => setForgot(false)} style={{ flex: 1 }} />
              <Button label="Sign in again" kind="quiet" onPress={onForgot} style={{ flex: 1 }} />
            </View>
          </View>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setForgot(true)} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 20 }}>
            <T kind="strong" color={c.accent}>I forgot them</T>
          </Pressable>
        )}
      </View>
    </View>
  );
}
