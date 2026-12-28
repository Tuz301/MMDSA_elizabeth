/**
 * The frame: who may see the screen, which screen it is, and when to send.
 *
 * The lock lies over the open page and does not close it. A phone that goes to
 * sleep in the middle of a visit must not lose the visit.
 */

import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState as Phone, BackHandler, Pressable, useColorScheme, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { Offline, Refused, SessionEnded } from "./api";
import { DEMO } from "./config";
import { account, api, syncNow } from "./core";
import { hideScreen, onConnected, openStore, secrets, startBackground } from "./native";
import { clearPin, hasPin } from "./pin";
import { ChoosePin, Locked, SignIn } from "./screens/Enter";
import { Families, FamilyPage } from "./screens/Families";
import { Home } from "./screens/Home";
import { Me } from "./screens/Me";
import { VisitForm } from "./screens/VisitForm";
import { Visits } from "./screens/Visits";
import { StateContext, type AppState, type Screen, type SyncProblem } from "./state";
import { forgetServerData, unsent, type SyncState } from "./sync";
import { ThemeContext, themes, useColors, type ThemeChoice } from "./theme";
import type { Caseload, Store, Visit } from "./types";
import { Icon, Notice, Page, T, Toast, type IconName } from "./ui";

const LOCK_AFTER_MS = 60_000;
type Gate = "loading" | "out" | "choose-pin" | "in" | "broken";

export function App() {
  return (
    <SafeAreaProvider>
      <Themed />
    </SafeAreaProvider>
  );
}

function Themed() {
  const device = useColorScheme();
  const [look, setLook] = useState<ThemeChoice>("device");
  const colors = themes[look === "device" ? (device === "dark" ? "dark" : "light") : look];

  useEffect(() => {
    void secrets.get("mmdsa.look").then((kept) => kept && setLook(kept as ThemeChoice), () => undefined);
  }, []);
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.paper);
  }, [colors]);

  return (
    <ThemeContext.Provider value={colors}>
      <StatusBar style={colors.dark ? "light" : "dark"} />
      <Frame
        look={look}
        onLook={(choice) => {
          setLook(choice);
          void secrets.set("mmdsa.look", choice);
        }}
      />
    </ThemeContext.Provider>
  );
}

const TABS = [["Home", "home"], ["Families", "people"], ["Visits", "pin"], ["Me", "person"]] as const;

function Frame({ look, onLook }: { look: ThemeChoice; onLook: (choice: ThemeChoice) => void }) {
  const c = useColors();
  const edge = useSafeAreaInsets();
  const [gate, setGate] = useState<Gate>("loading");
  const [locked, setLocked] = useState(true);
  const [why, setWhy] = useState<string | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [caseload, setCaseload] = useState<Caseload | null>(null);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [synced, setSynced] = useState<SyncState | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [problem, setProblem] = useState<SyncProblem>(null);
  const [tab, setTab] = useState(0);
  const [stack, setStack] = useState<Screen[]>([]);
  const [toast, setToast] = useState("");

  const load = useCallback(async (from: Store) => {
    setCaseload(await from.get<Caseload>("caseload"));
    setVisits(await from.list<Visit>("visit:"));
    setSynced(await from.get<SyncState>("synced"));
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        if (!DEMO) await hideScreen();
        const opened = await openStore();
        setStore(opened);
        await load(opened);
        if (!(await account.signedIn())) return setGate("out");
        setGate((await hasPin(secrets)) ? "in" : "choose-pin");
      } catch {
        setGate("broken");
      }
    })();
  }, [load]);

  const refresh = useCallback(async () => {
    if (!store) return;
    setSyncing(true);
    try {
      await syncNow();
      setProblem(null);
    } catch (error) {
      setProblem(
        error instanceof Offline ? "offline"
          : error instanceof SessionEnded ? "ended"
          : error instanceof Refused && error.status === 403 ? "stopped" : "fault",
      );
    }
    await load(store);
    setSyncing(false);
  }, [store, load]);

  // Send when she opens the app, comes back to it, or gets a network.
  const open = gate === "in" && !locked;
  useEffect(() => {
    if (!open) return;
    void refresh();
    void startBackground();
    return onConnected(() => void refresh());
  }, [open, refresh]);

  const left = useRef<number | null>(null);
  useEffect(() => {
    const listener = Phone.addEventListener("change", (state) => {
      if (state === "active") {
        if (left.current && Date.now() - left.current >= LOCK_AFTER_MS) setLocked(true);
        else if (left.current && open) void refresh();
        left.current = null;
      } else left.current ??= Date.now();
    });
    return () => listener.remove();
  }, [open, refresh]);

  const back = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      if (gate !== "in" || locked) return false;
      if (stack.length) back();
      else if (tab !== 0) setTab(0);
      else return false;
      return true;
    });
    return () => listener.remove();
  }, [gate, locked, stack.length, tab, back]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  /** Another woman may not send, or lose, the visits that wait on this phone. */
  async function signedIn() {
    if (!store) return;
    let hers: Caseload;
    try {
      hers = await api<Caseload>("GET", "/visits/sync/caseload/");
    } catch (error) {
      await account.leave();
      throw error;
    }
    const owner = await store.get<string>("owner");
    if (owner && owner !== hers.staff_code) {
      if ((await unsent(store)) > 0) {
        await account.leave();
        throw new Error(`This phone holds visits of ${owner} that are not sent. She must sign in and send them first.`);
      }
      await forgetServerData(store);
    }
    await store.put({ owner: hers.staff_code, caseload: hers });
    await load(store);
    setWhy(null);
    setTab(0);
    setStack([]);
    setGate((await hasPin(secrets)) ? "in" : "choose-pin");
  }

  async function signOut(reason: string | null = null) {
    await account.leave();
    await clearPin(secrets);
    if (store) {
      await forgetServerData(store);
      await load(store);
    }
    setStack([]);
    setProblem(null);
    setWhy(reason);
    setLocked(true);
    setGate("out");
  }

  const state = useMemo<AppState | null>(
    () =>
      store && {
        store, caseload, visits, synced, syncing, problem, locked, refresh, back,
        reload: () => load(store),
        say: setToast,
        open: (screen) => setStack((s) => [...s, screen]),
        signOut: () => signOut(),
        changePin: () => setGate("choose-pin"),
      },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, caseload, visits, synced, syncing, problem, locked, refresh, back, load],
  );

  const outside = (page: React.ReactNode) => (
    <View style={{ flex: 1, backgroundColor: c.paper, paddingTop: edge.top }}>{page}</View>
  );
  if (gate === "loading") return <View style={{ flex: 1, backgroundColor: c.paper }} />;
  if (gate === "broken" || !state) {
    return outside(
      <Page title="MMDSA">
        <Notice>MMDSA cannot open its records on this phone. Do not remove the app: visits can still be in it. Call your supervisor.</Notice>
      </Page>,
    );
  }
  if (gate === "out") return outside(<SignIn key={why ?? ""} why={why} onIn={signedIn} />);
  if (gate === "choose-pin") return <ChoosePin onDone={() => { setLocked(false); setGate("in"); }} />;

  const top = stack[stack.length - 1];
  return (
    <StateContext.Provider value={state}>
      <View
        style={{ flex: 1, backgroundColor: c.paper }}
        importantForAccessibility={locked ? "no-hide-descendants" : "auto"}
        aria-hidden={locked}
      >
        {DEMO && !top && (
          <View style={{ backgroundColor: c.warnSoft, paddingTop: edge.top + 6, paddingBottom: 6, alignItems: "center" }}>
            <T kind="small">Demonstration. Made-up families.</T>
          </View>
        )}
        <View style={{ flex: 1, paddingTop: DEMO || top ? 0 : edge.top }}>
          {top?.name === "family" ? <FamilyPage key={top.code} code={top.code} />
            : top?.name === "visit" ? <VisitForm {...top} />
            : tab === 0 ? <Home /> : tab === 1 ? <Families /> : tab === 2 ? <Visits />
            : <Me look={look} onLook={onLook} />}
        </View>
        {!top && <Bar tab={tab} onTab={setTab} bottom={edge.bottom} attention={visits.some((v) => v.state === "refused")} />}
        <Toast text={toast} />
      </View>
      {locked && (
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
          <Locked
            onOpen={() => setLocked(false)}
            onForgot={() => void signOut("Sign in again to choose new numbers. Your visits are safe.")}
          />
        </View>
      )}
    </StateContext.Provider>
  );
}

function Bar({ tab, onTab, bottom, attention }: { tab: number; onTab: (i: number) => void; bottom: number; attention: boolean }) {
  const c = useColors();
  return (
    <View role="tablist" style={{ flexDirection: "row", backgroundColor: c.card, borderTopWidth: 1, borderTopColor: c.line, paddingBottom: bottom }}>
      {TABS.map(([name, icon], i) => {
        const on = i === tab;
        return (
          <Pressable
            key={name}
            accessibilityRole="tab"
            accessibilityLabel={name}
            accessibilityState={{ selected: on }}
            onPress={() => onTab(i)}
            style={{ flex: 1, minHeight: 68, alignItems: "center", justifyContent: "center", gap: 3 }}
          >
            <View style={{ paddingHorizontal: 16, paddingVertical: 3, borderRadius: 16, backgroundColor: on ? c.accentSoft : "transparent" }}>
              <Icon name={icon as IconName} color={on ? c.accent : c.soft} />
              {name === "Visits" && attention && (
                <View style={{ position: "absolute", right: 8, top: 0, width: 12, height: 12, borderRadius: 6, backgroundColor: c.urgentFill }} />
              )}
            </View>
            <T kind="small" color={on ? c.accent : c.soft} style={{ fontWeight: on ? "700" : "500" }}>{name}</T>
          </Pressable>
        );
      })}
    </View>
  );
}
