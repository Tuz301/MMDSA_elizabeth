import type { Visit } from "./types";
import { lagosDate } from "./visits";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Today", "Yesterday", "Friday 2 January", "17 May 2024". Some phones lack the date library. */
export function day(value: string, now = new Date()): string {
  const today = lagosDate(now);
  if (value === today) return "Today";
  const date = new Date(`${value}T00:00:00Z`);
  const apart = Math.round((date.getTime() - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (apart === -1) return "Yesterday";
  if (apart === 1) return "Tomorrow";
  const words = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  return Math.abs(apart) < 180 ? `${DAYS[date.getUTCDay()]} ${words}` : `${words} ${date.getUTCFullYear()}`;
}

/** "Today 14:05", in Lagos. */
export function moment(iso: string, now = new Date()): string {
  const lagos = new Date(Date.parse(iso) + 3_600_000).toISOString();
  return `${day(lagos.slice(0, 10), now)} ${lagos.slice(11, 16)}`;
}

export function visits(n: number) {
  return `${n} ${n === 1 ? "visit" : "visits"}`;
}

const PLACES: Record<string, string> = {
  VERIFIED: "Place confirmed",
  OUT_OF_RANGE: "Your supervisor will check the place",
  LOW_ACCURACY: "Weak location signal",
  NO_FIX: "No location",
  NO_REFERENCE: "No house point saved",
};
export function placeWords(visit: Visit) {
  return visit.place ? PLACES[visit.place] : undefined;
}
