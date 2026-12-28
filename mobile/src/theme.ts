import { createContext, useContext } from "react";

const light = {
  ink: "#10222f", soft: "#48596a", line: "#dbe2e9", paper: "#eef2f5", card: "#ffffff",
  accent: "#00608a", accentSoft: "#dceef6", onAccent: "#ffffff",
  urgent: "#b3261e", urgentSoft: "#fdecea", urgentFill: "#b3261e",
  warn: "#8a5a00", warnSoft: "#fdf0cc", ok: "#14673f", okSoft: "#dcf3e6", okFill: "#14673f",
  dark: false,
};
export type Colors = typeof light;
const dark: Colors = {
  ink: "#e9eff4", soft: "#a9b8c5", line: "#2e3e4b", paper: "#0d161d", card: "#18242e",
  accent: "#74c5ec", accentSoft: "#17384a", onAccent: "#05202d",
  urgent: "#ffa59c", urgentSoft: "#45211e", urgentFill: "#bd2f27",
  warn: "#f3c266", warnSoft: "#3c2f13", ok: "#82d9a8", okSoft: "#153a29", okFill: "#17704a",
  dark: true,
};
export const themes = { light, dark };
export type ThemeChoice = "light" | "dark" | "device";

export const ThemeContext = createContext<Colors>(light);
export const useColors = () => useContext(ThemeContext);
