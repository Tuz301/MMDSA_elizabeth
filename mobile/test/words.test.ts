import { expect, it } from "vitest";
import { day, moment, visits } from "../src/words";

const now = new Date("2026-12-28T23:30:00Z"); // Already the 29th in Lagos.
it("says a day the way a person does", () => {
  expect(["2026-12-29", "2026-12-28", "2026-12-30", "2027-01-02", "2024-05-17"].map((d) => day(d, now))).toEqual([
    "Today", "Yesterday", "Tomorrow", "Saturday 2 January", "17 May 2024",
  ]);
  expect(moment("2026-12-28T23:05:00Z", now)).toBe("Today 00:05");
  expect([visits(1), visits(3)]).toEqual(["1 visit", "3 visits"]);
});
