/**
 * Reference values come from scipy 1.x (binom, beta) and statsmodels
 * (NegativeBinomial for the dispersion, GLM for the coefficients).
 */
import { describe, expect, it } from "vitest";

import {
  betaPrior, betaQuantile, binomialCdf, binomialLimit, fitMonthlyCounts, overdispersion, shrink,
} from "../lib/stats";

describe("exact binomial limits", () => {
  it("match scipy", () => {
    expect(binomialCdf(2, 5, 0.7)).toBeCloseTo(0.16308, 10);
    expect(binomialCdf(34, 40, 0.85)).toBeCloseTo(0.5674997218103754, 10);
    expect(binomialCdf(183, 216, 0.85)).toBeCloseTo(0.48350678132458763, 10);
    const wide = [0.768376203010889, 0.7984416797074819, 0.8982945612269067, 0.922532286013678];
    const small = [0.18739198882333732, 0.3472605589562171, 0.9477997838066543, 1];
    [0.001, 0.025, 0.975, 0.999].forEach((q, i) => {
      expect(binomialLimit(q, 216, 0.85)).toBeCloseTo(wide[i], 9);
      expect(binomialLimit(q, 13, 0.66)).toBeCloseTo(small[i], 9);
    });
  });
});

describe("which sites are flagged", () => {
  it("never flags a perfect score that chance would often produce", () => {
    expect(1 / 1).toBeLessThanOrEqual(binomialLimit(0.999, 1, 0.71));
    expect(3 / 3).toBeLessThanOrEqual(binomialLimit(0.999, 3, 0.71));
  });

  it("agrees with the exact tail probability for every possible count", () => {
    for (const p of [0.15, 0.5, 0.71, 0.85, 0.96]) {
      for (const n of [1, 2, 3, 5, 13, 41, 120]) {
        for (let x = 0; x <= n; x++) {
          expect(x / n < binomialLimit(0.001, n, p) - 1e-12).toBe(binomialCdf(x, n, p) < 0.001);
          expect(x / n > binomialLimit(0.999, n, p) + 1e-12).toBe(1 - binomialCdf(x - 1, n, p) < 0.001);
        }
      }
    }
  });
});

describe("overdispersion and shrinkage", () => {
  const x = [40, 55, 12, 80, 33, 60, 18, 95, 20, 70, 31, 44];
  const n = [50, 60, 20, 90, 50, 66, 20, 100, 40, 80, 33, 52];
  const units = x.map((value, i) => ({ x: value, n: n[i] }));

  it("phi matches numpy", () => {
    expect(overdispersion(units, 558 / 661).phi).toBeCloseTo(3.933095270404444, 9);
  });

  it("beta quantiles match scipy", () => {
    expect(betaQuantile(0.025, 8.5, 3.2)).toBeCloseTo(0.4516960821550105, 9);
    expect(betaQuantile(0.975, 180.4, 30.1)).toBeCloseTo(0.9008481607080865, 9);
    expect(betaQuantile(0.5, 0.7, 0.4)).toBeCloseTo(0.7324400716750135, 9);
  });

  it("pulls a small site further than a large one with the same rate", () => {
    const prior = betaPrior(units);
    const small = shrink({ x: 2, n: 4 }, prior).mean;
    const large = shrink({ x: 200, n: 400 }, prior).mean;
    expect(small).toBeGreaterThan(large);
    expect(large).toBeGreaterThan(0.5);
  });

  it("survives a rate of exactly 100 percent and identical sites", () => {
    const perfect = Array.from({ length: 6 }, () => ({ x: 10, n: 10 }));
    const adjusted = shrink(perfect[0], betaPrior(perfect));
    expect(adjusted.mean).toBeGreaterThan(0.99);
    expect(adjusted.mean).toBeLessThanOrEqual(1);
  });
});

describe("negative binomial fit", () => {
  const months = Array.from({ length: 24 }, (_, i) => ((i + 11) % 12) + 1);

  it("matches statsmodels on strongly overdispersed counts", () => {
    const y = [12, 30, 7, 45, 22, 9, 60, 15, 33, 8, 27, 51, 14, 38, 10, 48, 25, 11, 66, 17, 36, 9, 29, 57];
    const fit = fitMonthlyCounts(y, months)!;
    expect(fit.alpha).toBeCloseTo(0.3651029777465135, 4);
    [3.3323790598656124, 0.2641301633639263, -0.036589254764312185, 0.07614191378144192]
      .forEach((value, i) => expect(fit.beta[i]).toBeCloseTo(value, 4));
    [0.12929212100104504, 0.24402600808992436, 0.1840131405808694, 0.19785461177166971]
      .forEach((value, i) => expect(Math.sqrt(fit.covariance[i][i])).toBeCloseTo(value, 4));
  });

  it("matches statsmodels on mildly overdispersed counts", () => {
    const y = [101, 155, 154, 166, 142, 130, 158, 172, 141, 134, 176, 187, 174, 174, 127, 156, 143, 102, 127, 175, 177, 141, 156, 159];
    const fit = fitMonthlyCounts(y, months)!;
    expect(fit.alpha).toBeCloseTo(0.014677991121454726, 5);
    [5.0169633739715795, 0.01355965454989383, 0.044751480923482925, -0.046668758996817855]
      .forEach((value, i) => expect(fit.beta[i]).toBeCloseTo(value, 5));
    fit.mean.forEach((value, i) => {
      expect(fit.low[i]).toBeLessThan(value);
      expect(fit.high[i]).toBeGreaterThan(value);
    });
  });

  it("declines to fit too little data", () => {
    expect(fitMonthlyCounts(months.map(() => 0), months)).toBeNull();
  });
});
