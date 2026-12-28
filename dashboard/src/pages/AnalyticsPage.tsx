/**
 * Analytics: which sites differ by more than chance.
 *
 * Two filters, with different reach on purpose. The month range recomputes
 * everything, the comparison rate included. Choosing sites only highlights
 * them in the comparison panels: a rate computed from the chosen sites would
 * compare them with themselves.
 *
 * No panel ranks sites on a raw percentage. Amber marks a site outside its
 * limits; red stays reserved for the worklists.
 */

import {
  createContext, useContext, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode,
} from "react";

import { useFacilityMonths } from "../api/hooks";
import type { FacilityMonths } from "../api/types";
import { Empty, FilterChips, Loading, LoadProblem } from "../components/ui";
import hexes from "../data/lgaHexes.json";
import {
  betaPrior, binomialLimit, fitMonthlyCounts, overdispersion, shrink,
} from "../lib/stats";

type Counts = "samples" | "due" | "attended" | "positives" | "linked" | "visits" | "verified";

const COUNTS: Counts[] = ["samples", "due", "attended", "positives", "linked", "visits", "verified"];

const INDICATORS = {
  verified: { label: "Home visits location-verified", top: "verified", bottom: "visits", unit: "visits" },
  attended: { label: "Infant tests attended", top: "attended", bottom: "due", unit: "tests due" },
  linked: { label: "Infants on treatment within 14 days", top: "linked", bottom: "positives", unit: "positive infants" },
} as const satisfies Record<string, { label: string; top: Counts; bottom: Counts; unit: string }>;

type Indicator = keyof typeof INDICATORS;
const CHOICES = [
  ["verified", "Visits verified"],
  ["attended", "Tests attended"],
  ["linked", "On treatment"],
] as const satisfies readonly (readonly [Indicator, string])[];

/** Fewer sites than this and a comparison between them says nothing. */
const MIN_SITES = 5;

const percent = (value: number, digits = 0) => `${(value * 100).toFixed(digits)}%`;
const monthLabel = (month: string) =>
  new Date(`${month}-15`).toLocaleDateString("en-NG", { month: "short", year: "numeric" });
const zero = () => Object.fromEntries(COUNTS.map((name) => [name, 0])) as Record<Counts, number>;

export function AnalyticsPage() {
  const query = useFacilityMonths();
  return (
    <>
      <h1>Analytics</h1>
      <LoadProblem query={query} />
      {query.data ? <Analysis data={query.data} /> : !query.error && <Loading what="analytics" />}
    </>
  );
}

function Analysis({ data }: { data: FacilityMonths }) {
  const [indicator, setIndicator] = useState<Indicator>("verified");
  const [range, setRange] = useState<[number, number]>([0, data.months.length - 1]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [widen, setWiden] = useState(false);

  const { top, bottom, unit, label } = INDICATORS[indicator];
  const wholePeriod = range[0] === 0 && range[1] === data.months.length - 1;

  /** Click adds, a second click removes. A group toggles as one. */
  function toggle(codes: string[]) {
    const next = new Set(chosen);
    const remove = codes.every((code) => next.has(code));
    codes.forEach((code) => (remove ? next.delete(code) : next.add(code)));
    setChosen(next);
  }

  const totals = useMemo(() => {
    const months = new Set(data.months.slice(range[0], range[1] + 1));
    const byCode = new Map(data.facilities.map((f) => [f.code, zero()]));
    for (const cell of data.cells) {
      if (!months.has(cell.month)) continue;
      const total = byCode.get(cell.facility)!;
      COUNTS.forEach((name) => (total[name] += cell[name] ?? 0));
    }
    return byCode;
  }, [data, range]);

  const model = useMemo(() => {
    const all = data.facilities.map((f) => ({
      ...f, x: totals.get(f.code)![top], n: totals.get(f.code)![bottom],
    }));
    const measured = all.filter((site) => site.n > 0);
    const n = measured.reduce((sum, site) => sum + site.n, 0);
    const x = measured.reduce((sum, site) => sum + site.x, 0);
    const rate = n ? x / n : 0;
    const comparable = measured.length >= MIN_SITES && rate > 0 && rate < 1;
    if (!comparable) return { sites: [], unmeasured: all.length - measured.length, rate, n, comparable, phi: 1, significant: false, limit: () => 0, prior: null };

    const { phi, significant } = overdispersion(measured, rate);
    const stretch = widen ? Math.sqrt(Math.max(1, phi)) : 1;
    const limit = (q: number, size: number) =>
      Math.min(1, Math.max(0, rate + (binomialLimit(q, size, rate) - rate) * stretch));
    const prior = betaPrior(measured);
    const sites = measured.map((site) => {
      const raw = site.x / site.n;
      const outside: Site["outside"] = raw < limit(0.001, site.n) ? "below" : raw > limit(0.999, site.n) ? "above" : null;
      return { ...site, raw, outside, ...shrink(site, prior) };
    });
    return { sites, unmeasured: all.length - measured.length, rate, n, comparable, phi, significant, limit, prior };
  }, [data, totals, top, bottom, widen]);

  const focus = useMemo(() => {
    const sum = zero();
    totals.forEach((counts, code) => {
      if (chosen.size === 0 || chosen.has(code)) COUNTS.forEach((name) => (sum[name] += counts[name]));
    });
    return sum;
  }, [totals, chosen]);

  const monthly = useMemo(() => {
    const y = new Map(data.months.map((month) => [month, 0]));
    for (const cell of data.cells) {
      if (chosen.size === 0 || chosen.has(cell.facility)) {
        y.set(cell.month, y.get(cell.month)! + (cell.samples ?? 0));
      }
    }
    return [...y.values()];
  }, [data, chosen]);

  const scopeWords = chosen.size === 0
    ? data.facilities.length === 1 ? data.facilities[0].name : `all ${data.facilities.length} sites`
    : `${chosen.size} chosen site${chosen.size === 1 ? "" : "s"}`;
  const flagged = model.sites.filter((site) => site.outside).length;
  const verifiedShare = focus.visits ? focus.verified / focus.visits : null;
  const target = data.location_target_pct / 100;
  const names = new Map(data.facilities.map((f) => [f.code, f.name]));
  const chips = [...chosen];

  return (
    <div className="analytics">
      <FilterChips label="Compare sites on" options={CHOICES} value={indicator} onChange={setIndicator} />
      <div className="toolbar">
        {(["From", "To"] as const).map((name, end) => (
          <div key={name}>
            <label htmlFor={`month-${end}`}>{name}</label>
            <select
              id={`month-${end}`}
              value={range[end]}
              onChange={(e) => {
                const value = Number(e.target.value);
                setRange(end === 0 ? [value, Math.max(value, range[1])] : [Math.min(value, range[0]), value]);
              }}
            >
              {data.months.map((month, i) => <option key={month} value={i}>{monthLabel(month)}</option>)}
            </select>
          </div>
        ))}
      </div>

      <div className="chips" aria-live="polite">
        {!wholePeriod && (
          <Chip onRemove={() => setRange([0, data.months.length - 1])}>
            {monthLabel(data.months[range[0]])} to {monthLabel(data.months[range[1]])}
          </Chip>
        )}
        {chips.slice(0, 8).map((code) => (
          <Chip key={code} onRemove={() => toggle([code])}>{names.get(code)}</Chip>
        ))}
        {chips.length > 8 && <span className="subtle-text">and {chips.length - 8} more</span>}
        {chips.length > 0 || !wholePeriod ? (
          <button className="subtle" onClick={() => { setChosen(new Set()); setRange([0, data.months.length - 1]); }}>
            Clear all
          </button>
        ) : (
          <span className="subtle-text">Tap a site or an area to focus on it. Drag across the monthly chart to choose months.</span>
        )}
      </div>

      <div className="stat-row">
        <Figure label="Samples collected" value={String(focus.samples)} note={scopeWords} />
        <Figure label="Tests attended" value={share(focus.attended, focus.due)} note={`${focus.attended} of ${focus.due} due`} />
        <Figure label={`On treatment within ${data.linkage_target_days} days`} value={share(focus.linked, focus.positives)} note={`${focus.linked} of ${focus.positives} positive infants`} />
        <Figure
          label="Visits location-verified" value={share(focus.verified, focus.visits)}
          note={`${focus.verified} of ${focus.visits}. Target ${data.location_target_pct}%${verifiedShare !== null && verifiedShare < target ? ": below" : ""}`}
          warn={verifiedShare !== null && verifiedShare < target}
        />
        {model.comparable && (
          <Figure label="Sites outside the 99.8% limits" value={String(flagged)} note={`of ${model.sites.length} compared`} warn={flagged > 0} />
        )}
      </div>

      <Panel
        title={`Samples collected each month, ${scopeWords}`}
        how="Dots are counts. The line is the expected count and the shaded band is where that expected count plausibly lies (95%), not where single months should fall."
        technique="Negative binomial regression with a trend and one annual cycle that joins December to January. It is fitted in your browser and refitted when you choose sites. It costs 24 months of history, and one cycle cannot follow a sudden local event."
      >
        <MonthlyChart months={data.months} counts={monthly} range={range} onRange={setRange} />
      </Panel>

      {!model.comparable ? (
        <Empty>
          {data.facilities.length < MIN_SITES
            ? `Your role covers ${data.facilities.length} site${data.facilities.length === 1 ? "" : "s"}. The comparison panels need at least ${MIN_SITES}.`
            : "Too few sites have records in these months to compare. Choose a longer period."}
        </Empty>
      ) : (
        <>
          <Panel
            title={`${label}: which sites differ by more than chance`}
            how={`Each dot is a site. Further right means more ${unit}, so a firmer percentage. Amber diamonds fall outside the outer limits, where a site matching the overall rate would land about 2 times in 1,000. Ask why before you judge.`}
            technique={`Exact binomial limits around the overall rate of ${percent(model.rate, 1)}. Spread between sites is ${model.phi.toFixed(1)} times what chance alone gives (phi), ${model.significant ? "more than chance explains, so the wider limits are the fairer test" : "within what chance explains"}. Phi is estimated after pulling in the most extreme tenth at each end.`}
            control={
              <label className="check">
                <input type="checkbox" checked={widen} onChange={(e) => setWiden(e.target.checked)} />
                Widen limits for overdispersion (phi {model.phi.toFixed(1)})
              </label>
            }
          >
            <Funnel sites={model.sites} rate={model.rate} limit={model.limit} unit={unit} chosen={chosen} onToggle={toggle} />
          </Panel>

          <Panel
            title={`${label}, by local government area`}
            how="Every area is the same size, so a large rural area cannot dominate. A stronger blue means a higher adjusted rate. Tap an area to choose its sites, or a state name to choose the state. Dashed areas have no site."
            technique="Equal-area hexagons placed by hand to echo the map, so positions are approximate. Rates are adjusted towards the overall rate as in the next panel."
          >
            <Cartogram sites={model.sites} prior={model.prior!} chosen={chosen} onToggle={toggle} />
          </Panel>

          <Panel
            title={`${label}: raw and adjusted rate`}
            how="The hollow dot is the raw percentage and the solid dot is the adjusted one, with its 95% interval. Small sites move most. Sites are in code order, not ranked."
            technique="Empirical Bayes with a beta prior fitted to these sites by the method of moments. It costs some truth at a small site that really is different: its adjusted rate is held back until it has more records."
          >
            <Shrinkage sites={model.sites} rate={model.rate} unit={unit} chosen={chosen} onToggle={toggle} />
          </Panel>

          <Panel
            title="Exact values"
            how={`Counts for the months chosen, in code order.${model.unmeasured ? ` ${model.unmeasured} site${model.unmeasured === 1 ? " has" : "s have"} no ${unit} in this period and cannot be compared.` : ""}`}
          >
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Site</th><th>Area</th><th>Count</th><th>Raw</th><th>Adjusted (95% interval)</th><th>Against limits</th></tr>
                </thead>
                <tbody>
                  {model.sites.map((site) => (
                    <tr key={site.code} style={{ opacity: faded(chosen, site.code) ? 0.4 : 1 }}>
                      <td>
                        <label className="check">
                          <input type="checkbox" checked={chosen.has(site.code)} onChange={() => toggle([site.code])} />
                          <span>{site.name} <span className="code">{site.code}</span></span>
                        </label>
                      </td>
                      <td>{site.lga_name}</td>
                      <td>{site.x} of {site.n}</td>
                      <td>{percent(site.raw, 1)}</td>
                      <td>{percent(site.mean, 1)} ({percent(site.low)} to {percent(site.high)})</td>
                      <td>{site.outside ? <span className="pill warn">Outside, {site.outside}</span> : "Within"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}

// -- Pieces -----------------------------------------------------------------

const share = (x: number, n: number) => (n ? percent(x / n) : "—");
const faded = (chosen: ReadonlySet<string>, code: string) => chosen.size > 0 && !chosen.has(code);

function Chip({ children, onRemove }: { children: ReactNode; onRemove: () => void }) {
  return (
    <button className="chip" onClick={onRemove}>
      {children} <span aria-hidden="true">×</span><span className="sr-only">, remove</span>
    </button>
  );
}

function Figure({ label, value, note, warn }: { label: string; value: string; note: string; warn?: boolean }) {
  return (
    <div className={`stat ${warn ? "warn" : ""}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-note">{note}</div>
    </div>
  );
}

function Panel({ title, how, technique, control, children }: {
  title: string; how: string; technique?: string; control?: ReactNode; children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(860);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <section className="panel">
      <h2>{title}</h2>
      <p className="how">{how}</p>
      {control}
      <div className="chart" ref={box}>
        <ChartWidth.Provider value={width}>{children}</ChartWidth.Provider>
      </div>
      {technique && (
        <details><summary>How this is worked out</summary><p>{technique}</p></details>
      )}
    </section>
  );
}

/** Makes an SVG mark reachable and operable by keyboard. */
const operable = (label: string, pressed: boolean, act: () => void) => ({
  role: "button", tabIndex: 0, "aria-label": label, "aria-pressed": pressed, onClick: act,
  onKeyDown: (event: { key: string; preventDefault: () => void }) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); act(); }
  },
});

/** One chart unit is one pixel, so text keeps its size on every screen. */
const ChartWidth = createContext(860);
/** Below this width a chart uses its phone layout. */
const NARROW = 560;
const LEFT = 56;
const span = (low: number, high: number, from: number, to: number) => (value: number) =>
  from + ((value - low) / (high - low || 1)) * (to - from);

function niceMax(value: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return ([1, 2, 4, 6, 8, 10].find((step) => step * power >= value) ?? 10) * power;
}

function MonthlyChart({ months, counts, range, onRange }: {
  months: string[]; counts: number[]; range: [number, number]; onRange: (range: [number, number]) => void;
}) {
  const W = useContext(ChartWidth);
  const RIGHT = W - 22;
  const H = 280;
  const fit = useMemo(
    () => fitMonthlyCounts(counts, months.map((month) => Number(month.slice(5)))),
    [counts, months],
  );
  const max = niceMax(Math.max(...counts, ...(fit?.high ?? [1])));
  const x = span(0, months.length - 1, LEFT + 12, RIGHT - 12);
  const y = span(0, max, H - 28, 12);
  const start = useRef<number | null>(null);
  const line = (values: number[]) => values.map((v, i) => `${x(i)},${y(v)}`);

  function monthAt(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * W;
    const step = x(1) - x(0);
    return Math.min(months.length - 1, Math.max(0, Math.round((at - x(0)) / step)));
  }

  const growth = fit ? Math.exp(fit.beta[1]) - 1 : 0;
  const error = fit ? 1.96 * Math.sqrt(fit.covariance[1][1]) : 0;
  return (
    <>
      <svg
        viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Samples collected each month" style={{ touchAction: "pan-y", cursor: "crosshair" }}
        onPointerDown={(e) => { start.current = monthAt(e); e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => {
          if (start.current === null) return;
          const now = monthAt(e);
          if (now !== start.current) onRange([Math.min(start.current, now), Math.max(start.current, now)]);
        }}
        onPointerUp={() => (start.current = null)}
        onPointerCancel={() => (start.current = null)}
      >
        <rect x={x(range[0]) - 12} width={x(range[1]) - x(range[0]) + 24} y={8} height={H - 36} fill="var(--accent-soft)" opacity={0.5} />
        {[0, max / 2, max].map((tick) => (
          <g key={tick}>
            <line x1={LEFT} x2={RIGHT} y1={y(tick)} y2={y(tick)} stroke="var(--line)" />
            <text x={LEFT - 8} y={y(tick) + 4} textAnchor="end">{tick}</text>
          </g>
        ))}
        {fit && (
          <>
            <polygon points={[...line(fit.high), ...line(fit.low).reverse()].join(" ")} fill="var(--accent)" opacity={0.14} />
            <polyline points={line(fit.mean).join(" ")} fill="none" stroke="var(--accent)" strokeWidth={2} />
          </>
        )}
        {counts.map((count, i) => (
          <circle key={months[i]} cx={x(i)} cy={y(count)} r={4.5} fill="var(--ink)" stroke="var(--card)" strokeWidth={2}
            opacity={i < range[0] || i > range[1] ? 0.3 : 1}>
            <title>{`${monthLabel(months[i])}: ${count} samples${fit ? `, expected ${fit.mean[i].toFixed(0)}` : ""}`}</title>
          </circle>
        ))}
        {months.map((month, i) => i % (W < NARROW ? 12 : 6) === 0 && (
          <text key={month} x={x(i)} y={H - 8} textAnchor="middle">{monthLabel(month)}</text>
        ))}
      </svg>
      <p className="how">
        {fit
          ? `Trend: ${growth >= 0 ? "up" : "down"} ${percent(Math.abs(growth))} a year (95% interval ${percent(Math.exp(fit.beta[1] - error) - 1)} to ${percent(Math.exp(fit.beta[1] + error) - 1)})${Math.abs(fit.beta[1]) < error ? ", which includes no change." : "."}`
          : "There are too few samples here to fit a trend."}
      </p>
    </>
  );
}

interface Site {
  code: string; name: string; lga: string; lga_name: string; state: string; state_name: string;
  x: number; n: number; raw: number; mean: number; low: number; high: number; outside: "above" | "below" | null;
}
interface Comparison {
  chosen: ReadonlySet<string>;
  onToggle: (codes: string[]) => void;
}

const describeSite = (site: Site, unit: string) =>
  `${site.name}: ${site.x} of ${site.n} ${unit}, ${percent(site.raw, 1)}, adjusted ${percent(site.mean, 1)}${site.outside ? `, outside the limits (${site.outside})` : ""}`;

function Funnel({ sites, rate, limit, unit, chosen, onToggle }: Comparison & {
  sites: Site[]; rate: number; limit: (q: number, n: number) => number; unit: string;
}) {
  const W = useContext(ChartWidth);
  const RIGHT = W - 22;
  const H = 360;
  const max = Math.max(...sites.map((site) => site.n)) * 1.05;
  const sizes = Array.from({ length: 80 }, (_, i) => Math.max(1, Math.round(1 + ((max - 1) * i) / 79)));
  const floor = Math.max(0, Math.floor((Math.min(...sites.map((s) => s.raw), rate) - 0.1) * 10) / 10);
  const x = span(0, max, LEFT, RIGHT);
  const y = span(floor, 1, H - 40, 12);
  const curve = (q: number) => sizes.map((n) => `${x(n)},${y(Math.max(floor, limit(q, n)))}`).join(" ");
  const step = niceMax(max / 5);
  const ticks = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
  const levels = Array.from({ length: 6 }, (_, i) => floor + ((1 - floor) * i) / 5);
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Funnel plot of sites">
        {levels.map((level) => (
          <g key={level}>
            <line x1={LEFT} x2={RIGHT} y1={y(level)} y2={y(level)} stroke="var(--line)" />
            <text x={LEFT - 8} y={y(level) + 4} textAnchor="end">{percent(level)}</text>
          </g>
        ))}
        {ticks.map((tick) => <text key={tick} x={x(tick)} y={H - 22} textAnchor="middle">{Math.round(tick)}</text>)}
        <text x={(LEFT + RIGHT) / 2} y={H - 4} textAnchor="middle">Number of {unit}</text>
        {[0.025, 0.975].map((q) => <polyline key={q} points={curve(q)} fill="none" stroke="var(--ink-soft)" strokeWidth={1} opacity={0.6} />)}
        {[0.001, 0.999].map((q) => <polyline key={q} points={curve(q)} fill="none" stroke="var(--ink-soft)" strokeWidth={2} />)}
        <line x1={LEFT} x2={RIGHT} y1={y(rate)} y2={y(rate)} stroke="var(--ink-soft)" strokeWidth={1.5} strokeDasharray="6 4" />
        {sites.map((site) => (
          <path
            key={site.code} className="mark"
            d={site.outside ? "M0,-8 L8,0 L0,8 L-8,0 Z" : "M-5,0 a5,5 0 1,0 10,0 a5,5 0 1,0 -10,0"}
            transform={`translate(${x(site.n)},${y(site.raw)})`}
            fill={site.outside ? "var(--warn)" : "var(--accent)"} stroke="var(--card)" strokeWidth={2}
            opacity={faded(chosen, site.code) ? 0.2 : 1}
            {...operable(describeSite(site, unit), chosen.has(site.code), () => onToggle([site.code]))}
          >
            <title>{describeSite(site, unit)}</title>
          </path>
        ))}
      </svg>
      <ul className="legend">
        <li><svg width="16" height="16"><circle cx="8" cy="8" r="5" fill="var(--accent)" /></svg>Within limits</li>
        <li><svg width="16" height="16"><path d="M8,1 L15,8 L8,15 L1,8 Z" fill="var(--warn)" /></svg>Outside the 99.8% limits</li>
        <li><svg width="22" height="16"><line x1="0" x2="22" y1="8" y2="8" stroke="var(--ink-soft)" strokeWidth="2" /></svg>99.8% limit</li>
        <li><svg width="22" height="16"><line x1="0" x2="22" y1="8" y2="8" stroke="var(--ink-soft)" opacity="0.6" /></svg>95% limit</li>
        <li><svg width="22" height="16"><line x1="0" x2="22" y1="8" y2="8" stroke="var(--ink-soft)" strokeDasharray="6 4" /></svg>Overall rate, {percent(rate, 1)}</li>
      </ul>
    </>
  );
}

/** "Abeokuta North" on two lines. Cut short, two areas would share a name. */
function inTwoLines(name: string): string[] {
  const [, first, second] = /^(.*?[ /])(.+)$/.exec(name) ?? [null, name, ""];
  return [first.trim(), second].filter(Boolean).map((part) => (part.length > 10 ? `${part.slice(0, 9)}…` : part));
}

function Cartogram({ sites, prior, chosen, onToggle }: Comparison & {
  sites: Site[]; prior: { a: number; b: number };
}) {
  const layout = hexes as Record<string, number[]>;
  const areas = new Map<string, { name: string; x: number; n: number; codes: string[] }>();
  for (const site of sites) {
    const area = areas.get(site.lga) ?? { name: site.lga_name, x: 0, n: 0, codes: [] };
    area.x += site.x; area.n += site.n; area.codes.push(site.code);
    areas.set(site.lga, area);
  }
  const rates = new Map([...areas].map(([code, area]) => [code, shrink(area, prior).mean]));
  const low = Math.min(...rates.values());
  const high = Math.max(...rates.values());
  const states = [...new Map(sites.map((site) => [site.state, site.state_name]))].sort();
  const unplaced = [...areas].filter(([code]) => !layout[code]);
  const size = 48;
  const wide = size * Math.sqrt(3);
  const points = Array.from({ length: 6 }, (_, i) => {
    const angle = (Math.PI / 3) * i + Math.PI / 6;
    return `${(size - 1) * Math.cos(angle)},${(size - 1) * Math.sin(angle)}`;
  }).join(" ");
  return (
    <>
      <div className="hex-maps">
        {states.map(([state, name]) => {
          const tiles = Object.entries(layout).filter(([code]) => code.startsWith(`${state}-`));
          const columns = Math.max(...tiles.map(([, [col]]) => col)) + 1.5;
          const rows = Math.max(...tiles.map(([, [, row]]) => row)) + 1;
          return (
            <div key={state} style={{ width: columns * wide }}>
              <button className="subtle" onClick={() => onToggle(sites.filter((s) => s.state === state).map((s) => s.code))}>
                {name}
              </button>
              <svg viewBox={`0 0 ${columns * wide} ${(rows * 1.5 + 0.5) * size}`} role="group" aria-label={`${name} by area`}>
                {tiles.map(([code, [col, row]]) => {
                  const area = areas.get(code);
                  const place = `translate(${(col + 0.5 + (row % 2) / 2) * wide},${(row * 1.5 + 1) * size})`;
                  if (!area) {
                    return <polygon key={code} points={points} transform={place} fill="none" stroke="var(--line)" strokeDasharray="4 3"><title>{code}: no site to show</title></polygon>;
                  }
                  const rate = rates.get(code)!;
                  const depth = 0.12 + 0.88 * (high > low ? (rate - low) / (high - low) : 0.5);
                  const text = `${area.name}: ${area.x} of ${area.n}, adjusted ${percent(rate, 1)}, ${area.codes.length} site${area.codes.length === 1 ? "" : "s"}`;
                  const picked = area.codes.every((c) => chosen.has(c));
                  const some = area.codes.some((c) => chosen.has(c));
                  return (
                    <g key={code} className="mark" transform={place} opacity={chosen.size > 0 && !some ? 0.3 : 1}
                      {...operable(text, picked, () => onToggle(area.codes))}>
                      <title>{text}</title>
                      <polygon points={points} fill={`color-mix(in srgb, var(--ramp) ${Math.round(depth * 100)}%, var(--card))`}
                        stroke={some ? "var(--ink)" : "none"} strokeWidth={3} />
                      {inTwoLines(area.name).map((part, line, parts) => (
                        <text key={line} textAnchor="middle" y={(line - parts.length) * 15 + 13} fill={depth > 0.75 ? "#fff" : "var(--ink)"} style={{ fontSize: 14 }}>
                          {part}
                        </text>
                      ))}
                      <text textAnchor="middle" y={21} fill={depth > 0.75 ? "#fff" : "var(--ink)"} style={{ fontSize: 18, fontWeight: 700 }}>
                        {percent(rate)}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          );
        })}
      </div>
      <div className="ramp"><span>{percent(low)}</span><i /><span>{percent(high)}</span><span className="subtle-text">adjusted rate</span></div>
      {unplaced.length > 0 && <p className="how">Not on the map: {unplaced.map(([, area]) => area.name).join(", ")}.</p>}
    </>
  );
}

function Shrinkage({ sites, rate, unit, chosen, onToggle }: Comparison & {
  sites: Site[]; rate: number; unit: string;
}) {
  const W = useContext(ChartWidth);
  const RIGHT = W - 22;
  // On a phone the name goes above its line, not beside it.
  const narrow = W < NARROW;
  const ROW = narrow ? 56 : 30;
  const left = narrow ? 20 : 300;
  const H = sites.length * ROW + 34;
  const floor = Math.floor(Math.min(...sites.map((site) => Math.min(site.raw, site.low))) * 4) / 4;
  const x = span(floor, 1, left, RIGHT);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Raw and adjusted rate for each site">
      {[0, 1, 2, 3, 4].map((i) => floor + ((1 - floor) * i) / 4).map((tick) => (
        <g key={tick}>
          <line x1={x(tick)} x2={x(tick)} y1={4} y2={H - 26} stroke="var(--line)" />
          <text x={x(tick)} y={H - 8} textAnchor="middle">{percent(tick)}</text>
        </g>
      ))}
      <line x1={x(rate)} x2={x(rate)} y1={4} y2={H - 26} stroke="var(--ink-soft)" strokeWidth={1.5} strokeDasharray="6 4" />
      {sites.map((site, i) => (
        <g key={site.code} className="mark" transform={`translate(0,${i * ROW + (narrow ? 36 : 14)})`} opacity={faded(chosen, site.code) ? 0.25 : 1}
          {...operable(describeSite(site, unit), chosen.has(site.code), () => onToggle([site.code]))}>
          <title>{describeSite(site, unit)}</title>
          <rect x={0} y={narrow ? -36 : -ROW / 2} width={W} height={ROW} fill="transparent" />
          <text x={narrow ? 0 : left - 14} y={narrow ? -14 : 5} textAnchor={narrow ? "start" : "end"}>{site.name.replace("Demo Health Centre ", "")} (n = {site.n})</text>
          <line x1={x(site.low)} x2={x(site.high)} y1={0} y2={0} stroke="var(--accent)" strokeWidth={2} opacity={0.4} />
          <line x1={x(site.raw)} x2={x(site.mean)} y1={0} y2={0} stroke="var(--ink-soft)" />
          <circle cx={x(site.raw)} r={4} fill="var(--card)" stroke="var(--ink-soft)" strokeWidth={1.5} />
          <circle cx={x(site.mean)} r={5} fill="var(--accent)" stroke="var(--card)" strokeWidth={1.5} />
        </g>
      ))}
    </svg>
  );
}
