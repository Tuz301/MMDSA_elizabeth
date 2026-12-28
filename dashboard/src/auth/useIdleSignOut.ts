/**
 * Signs out after a quarter of an hour without use.
 *
 * Facilities share computers. A page that somebody walks away from still shows
 * names, and closing the tab is not something people remember to do.
 */

import { useEffect } from "react";

import { useAuth } from "./AuthContext";

export const IDLE_MINUTES = 15;
const SIGNS_OF_USE = ["pointerdown", "keydown", "wheel", "touchmove"] as const;

export function useIdleSignOut(active: boolean) {
  const { endSession } = useAuth();

  useEffect(() => {
    if (!active) return;
    let last = Date.now();
    const used = () => {
      last = Date.now();
    };
    // A timer stops while a computer sleeps, so compare the clock instead.
    const check = () => {
      if (Date.now() - last >= IDLE_MINUTES * 60_000) {
        endSession(`You were signed out after ${IDLE_MINUTES} minutes without use.`);
      }
    };
    const timer = setInterval(check, 15_000);
    SIGNS_OF_USE.forEach((name) => window.addEventListener(name, used, { passive: true }));
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      SIGNS_OF_USE.forEach((name) => window.removeEventListener(name, used));
      document.removeEventListener("visibilitychange", check);
    };
  }, [active, endSession]);
}
