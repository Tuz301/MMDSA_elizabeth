/** Small text must not come back. Detail belongs in a sheet. */
import { expect, it } from "vitest";

import css from "../styles.css?raw";

it("has no text below 14px", () => {
  const sizes = [...css.matchAll(/font-size:\s*([\d.]+)px/g)].map((match) => Number(match[1]));
  expect(sizes.length).toBeGreaterThan(20);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);
});

function colors(selector: string): Record<string, string> {
  const block = css.slice(css.indexOf(`${selector} {`)).split("}")[0];
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#\w{6})/g)].map((m) => [m[1], m[2]]));
}
const light = colors(":root");
const dark = { ...light, ...colors(':root[data-theme="dark"]') };

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** Text on what is behind it, as the pages use them. */
const PAIRS = `ink/paper ink/card ink/hover ink/accent-soft ink/ok-soft ink/warn-soft ink-soft/paper
  ink-soft/card ink-soft/track ink-soft/quiet ink-soft/urgent-soft accent/card accent/paper
  accent/accent-soft ink-soft/accent-soft on-accent/accent urgent/urgent-soft urgent/card
  warn/warn-soft warn/card warn/paper ok/ok-soft card/ink #ffffff/urgent-fill #ffffff/ok-fill
  #ffffff/ramp`.split(/\s+/);

it.each([["light", light], ["dark", dark]] as const)("can be read in the %s theme", (_, theme) => {
  expect(Object.keys(theme).length).toBeGreaterThan(18);
  const weak = PAIRS.map((pair) => {
    const [text, back] = pair.split("/").map((name) => (name.startsWith("#") ? name : theme[name]));
    return [pair, Number(contrast(text, back).toFixed(2))] as const;
  }).filter(([, ratio]) => ratio < 4.5);
  expect(weak).toEqual([]);
});
