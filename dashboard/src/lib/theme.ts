/**
 * Light, dark, or whatever the device uses.
 *
 * The choice belongs to the screen and not to the account, so it stays in this
 * browser. It says nothing about anybody.
 */

import { useSyncExternalStore } from "react";

export type ThemeChoice = "light" | "dark" | "device";
const KEY = "mmdsa.theme";
const device = window.matchMedia?.("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();
let choice: ThemeChoice = read();

function read(): ThemeChoice {
  try {
    const kept = localStorage.getItem(KEY);
    return kept === "light" || kept === "dark" ? kept : "device";
  } catch {
    return "device";
  }
}

function isDark() {
  return choice === "device" ? Boolean(device?.matches) : choice === "dark";
}

function apply() {
  document.documentElement.dataset.theme = isDark() ? "dark" : "light";
  listeners.forEach((listener) => listener());
}
device?.addEventListener("change", apply);

export function setTheme(next: ThemeChoice) {
  choice = next;
  try {
    if (next === "device") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // Storage can be blocked. The choice then lasts until the page closes.
  }
  apply();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useTheme() {
  return {
    choice: useSyncExternalStore(subscribe, () => choice),
    dark: useSyncExternalStore(subscribe, isDark),
  };
}
