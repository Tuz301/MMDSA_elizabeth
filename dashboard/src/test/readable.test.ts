/** Small text must not come back. Detail belongs in a sheet. */
import { expect, it } from "vitest";

import css from "../styles.css?raw";

it("has no text below 14px", () => {
  const sizes = [...css.matchAll(/font-size:\s*([\d.]+)px/g)].map((match) => Number(match[1]));
  expect(sizes.length).toBeGreaterThan(20);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);
});
