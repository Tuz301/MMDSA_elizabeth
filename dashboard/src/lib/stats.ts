/**
 * The statistics behind the analytics page, computed in the browser.
 *
 * stats.test.ts checks every function here against scipy and statsmodels.
 */

// Lanczos approximation, g = 7.
const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

export function logGamma(x: number): number {
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  const z = x - 1;
  let sum = LANCZOS[0];
  for (let i = 1; i < LANCZOS.length; i++) sum += LANCZOS[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

/** Regularised incomplete beta function, by continued fraction. */
export function betaCdf(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaCdf(1 - x, b, a);
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < tiny ? tiny : d);
  let h = d;
  for (let m = 1; m <= 500; m++) {
    const even = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    const odd = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    let change = 1;
    for (const term of [even, odd]) {
      d = 1 + term * d;
      d = 1 / (Math.abs(d) < tiny ? tiny : d);
      c = 1 + term / c;
      if (Math.abs(c) < tiny) c = tiny;
      change = d * c;
      h *= change;
    }
    if (Math.abs(change - 1) < 1e-14) break;
  }
  const front = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  return (front * h) / a;
}

export function betaQuantile(p: number, a: number, b: number): number {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (betaCdf(mid, a, b) < p) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

export function binomialCdf(k: number, n: number, p: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  return betaCdf(1 - p, n - k, k + 1);
}

/**
 * An exact binomial control limit, as a proportion, interpolated between
 * counts so that the funnel is smooth (Spiegelhalter 2005, appendix A.1.1).
 *
 * The upper limit is the lower limit for the opposite outcome. Interpolating
 * it directly puts it up to one count too low, which flags a site with one
 * success out of one.
 */
export function binomialLimit(q: number, n: number, p: number): number {
  if (q > 0.5) return 1 - binomialLimit(1 - q, n, 1 - p);
  let low = 0;
  let high = n;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (binomialCdf(mid, n, p) >= q) high = mid;
    else low = mid + 1;
  }
  const upper = binomialCdf(low, n, p);
  const lower = binomialCdf(low - 1, n, p);
  const share = upper > lower ? (upper - q) / (upper - lower) : 0;
  return Math.min(1, Math.max(0, (low - share) / n));
}

export interface Unit {
  x: number;
  n: number;
}

/**
 * Spiegelhalter's overdispersion factor: the mean squared z-score after the
 * most extreme tenth at each end is pulled in, so that the sites the funnel
 * should flag do not widen the limits that would flag them.
 */
export function overdispersion(units: Unit[], p: number): { phi: number; significant: boolean } {
  const z = units
    .map(({ x, n }) => (x / n - p) / Math.sqrt((p * (1 - p)) / n))
    .sort((a, b) => a - b);
  if (z.length < 2 || p <= 0 || p >= 1) return { phi: 1, significant: false };
  const cut = Math.floor(z.length * 0.1);
  const phi =
    z.reduce((sum, value) => {
      const pulled = Math.min(Math.max(value, z[cut]), z[z.length - 1 - cut]);
      return sum + pulled * pulled;
    }, 0) / z.length;
  return { phi, significant: phi > 1 + 2 * Math.sqrt(2 / z.length) };
}

export interface Prior {
  a: number;
  b: number;
}

/** Beta prior by the method of moments (Kleinman 1973). */
export function betaPrior(units: Unit[]): Prior {
  const total = units.reduce((sum, u) => sum + u.n, 0);
  const p = units.reduce((sum, u) => sum + u.x, 0) / total;
  const k = units.length;
  const spread = p * (1 - p);
  const between = units.reduce((sum, u) => sum + u.n * (u.x / u.n - p) ** 2, 0);
  const squares = units.reduce((sum, u) => sum + u.n * u.n, 0);
  const rho =
    (between - spread * (k - 1)) / (spread * (total - squares / total - (k - 1)));
  // No spread beyond chance: every site takes the overall rate.
  const size = rho > 1e-6 ? Math.max(1 / Math.min(rho, 0.99) - 1, 0.01) : 1e6;
  // A rate of exactly 0 or 1 has no beta distribution.
  const centre = Math.min(Math.max(p, 1e-6), 1 - 1e-6);
  return { a: centre * size, b: (1 - centre) * size };
}

export function shrink({ x, n }: Unit, { a, b }: Prior) {
  return {
    mean: (x + a) / (n + a + b),
    low: betaQuantile(0.025, x + a, n - x + b),
    high: betaQuantile(0.975, x + a, n - x + b),
  };
}

// -- Negative binomial regression -------------------------------------------

function solve(matrix: number[][], columns: number[][]): number[][] {
  const size = matrix.length;
  const m = matrix.map((row, i) => [...row, ...columns[i]]);
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let r = col + 1; r < size; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    }
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < size; r++) {
      if (r === col) continue;
      const factor = m[r][col] / m[col][col];
      for (let c = col; c < m[r].length; c++) m[r][c] -= factor * m[col][c];
    }
  }
  return m.map((row, i) => row.slice(size).map((value) => value / row[i]));
}

function fitGivenAlpha(y: number[], design: number[][], alpha: number) {
  const width = design[0].length;
  let beta: number[] = [];
  let covariance: number[][] = [];
  let mu = y.map((value) => value + 0.5);
  for (let step = 0; step < 50; step++) {
    const information = Array.from({ length: width }, () => new Array<number>(width).fill(0));
    const right = Array.from({ length: width }, () => [0]);
    y.forEach((value, i) => {
      const weight = mu[i] / (1 + alpha * mu[i]);
      const working = Math.log(mu[i]) + (value - mu[i]) / mu[i];
      for (let r = 0; r < width; r++) {
        right[r][0] += weight * design[i][r] * working;
        for (let c = 0; c < width; c++) {
          information[r][c] += weight * design[i][r] * design[i][c];
        }
      }
    });
    const identity = information.map((_, i) => information.map((__, j) => (i === j ? 1 : 0)));
    const solved = solve(information, right.map((row, i) => [...row, ...identity[i]]));
    const next = solved.map((row) => row[0]);
    covariance = solved.map((row) => row.slice(1));
    const moved = beta.length
      ? Math.max(...next.map((value, i) => Math.abs(value - beta[i])))
      : Infinity;
    beta = next;
    mu = design.map((row) => Math.exp(row.reduce((sum, v, i) => sum + v * beta[i], 0)));
    if (moved < 1e-10) break;
  }
  const size = 1 / alpha;
  const logLikelihood = y.reduce(
    (sum, value, i) =>
      sum + logGamma(value + size) - logGamma(size) - logGamma(value + 1) +
      size * Math.log(size / (size + mu[i])) + value * Math.log(mu[i] / (size + mu[i])),
    0,
  );
  return { beta, covariance, mu, logLikelihood };
}

export interface CountFit {
  alpha: number;
  beta: number[];
  covariance: number[][];
  mean: number[];
  low: number[];
  high: number[];
}

/**
 * Negative binomial regression of monthly counts: a trend, plus one annual
 * cycle that joins December to January. Null when there is too little to fit.
 */
export function fitMonthlyCounts(y: number[], monthOfYear: number[]): CountFit | null {
  if (y.length < 18 || y.filter((value) => value > 0).length < 12) return null;
  const middle = (y.length - 1) / 2;
  const design = y.map((_, i) => {
    const angle = (2 * Math.PI * monthOfYear[i]) / 12;
    return [1, (i - middle) / 12, Math.cos(angle), Math.sin(angle)];
  });
  // Golden-section search for the dispersion that maximises the likelihood.
  const ratio = (Math.sqrt(5) - 1) / 2;
  let low = Math.log(1e-5);
  let high = Math.log(10);
  const score = (logAlpha: number) => fitGivenAlpha(y, design, Math.exp(logAlpha)).logLikelihood;
  let left = high - ratio * (high - low);
  let right = low + ratio * (high - low);
  let atLeft = score(left);
  let atRight = score(right);
  while (high - low > 1e-5) {
    if (atLeft > atRight) {
      [high, right, atRight] = [right, left, atLeft];
      left = high - ratio * (high - low);
      atLeft = score(left);
    } else {
      [low, left, atLeft] = [left, right, atRight];
      right = low + ratio * (high - low);
      atRight = score(right);
    }
  }
  const alpha = Math.exp((low + high) / 2);
  const { beta, covariance, mu } = fitGivenAlpha(y, design, alpha);
  const error = design.map((row) =>
    Math.sqrt(row.reduce((sum, a, r) => sum + row.reduce((s, b, c) => s + a * b * covariance[r][c], 0), 0)),
  );
  return {
    alpha, beta, covariance, mean: mu,
    low: mu.map((value, i) => value * Math.exp(-1.96 * error[i])),
    high: mu.map((value, i) => value * Math.exp(1.96 * error[i])),
  };
}
