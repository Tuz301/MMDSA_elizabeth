/** What every screen can see and do. */
import { createContext, useContext } from "react";

import type { SyncState } from "./sync";
import type { Caseload, Store, Visit } from "./types";

export type SyncProblem = "offline" | "ended" | "stopped" | "fault" | null;

export interface AppState {
  store: Store;
  caseload: Caseload | null;
  visits: Visit[];
  synced: SyncState | null;
  syncing: boolean;
  problem: SyncProblem;
  locked: boolean;
  refresh: () => Promise<void>;
  reload: () => Promise<void>;
  say: (text: string) => void;
  open: (screen: Screen) => void;
  back: () => void;
  signOut: () => Promise<void>;
  changePin: () => void;
}

export type Screen =
  | { name: "family"; code: string }
  | { name: "visit"; client?: string; infant?: string | null; earlier?: Visit };

export const StateContext = createContext<AppState | null>(null);
export function useApp(): AppState {
  const state = useContext(StateContext);
  if (!state) throw new Error("No state.");
  return state;
}
