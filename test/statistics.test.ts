import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { auc, aucWithin, compareIndependent, comparePaired, midranks } from "../src/core/auc.js";
import { bands, calibration, capacityAt, capacityCurve } from "../src/core/lift.js";
import { holm, twoSidedP, wilson } from "../src/core/math.js";
import { MIN_LOSSES, MIN_WINS } from "../src/core/verdict.js";
import { normals } from "./helpers.js";

interface Case {
  name: string;
  score: number[];
  other: number[];
  won: number[];
  auc_sklearn: number;
  se: number;
  low: number;
  high: number;
  difference: number;
  difference_se: number;
  p: number;
}
const ref = JSON.parse(readFileSync(new URL("./fixtures/reference.json", import.meta.url), "utf8")) as {
  cases: Case[];
  normal: [number, number][];
  wilson: [number, number, number, number][];
  independent: { neighbours: number[]; flawless: number };
  grouped: Record<"company" | "month" | "by_company" | "by_month" | "by_both" | "paired", number[]>[];
};

describe("against scikit-learn and scipy", () => {
  it.each(ref.cases)("$name: AUC, interval and paired test", (c) => {
    const r = auc(c.score, c.won);
    expect(r.auc).toBeCloseTo(c.auc_sklearn, 12);
    expect(r.se).toBeCloseTo(c.se, 12);
    expect(r.low).toBeCloseTo(c.low, 12);
    expect(r.high).toBeCloseTo(c.high, 12);
    const p = comparePaired(c.score, c.other, c.won);
    expect(p.difference).toBeCloseTo(c.difference, 12);
    expect((p.high - p.low) / 2 / 1.959963984540054).toBeCloseTo(c.difference_se, 12);
    expect(p.pValue).toBeCloseTo(c.p, 10);
  });
  it("leads of one company, and leads of the same month, pair by pair", () => {
    ref.grouped.forEach((g, i) => {
      const c = ref.cases[i]!,
        [score, won] = [Float64Array.from(c.score), Uint8Array.from(c.won)];
      const same = (x: { auc: number; se: number }, y: number[]) => {
        expect(x.auc).toBeCloseTo(y[0]!, 12);
        expect(x.se).toBeCloseTo(y[1]!, 12);
      };
      same(auc(score, won, g.company), g.by_company);
      same(aucWithin(score, won, g.month)!.result, g.by_month);
      const p = comparePaired(score, c.other, won, g.company);
      expect(p.difference).toBeCloseTo(g.paired[0]!, 12);
      expect((p.high - p.low) / 2 / 1.959963984540054).toBeCloseTo(g.paired[1]!, 12);
      same(aucWithin(score, won, g.month, g.company)!.result, g.by_both);
    });
  });
  it("two separate groups, compared on the logit scale", () => {
    const r = ref.cases.map((c) => auc(c.score, c.won)),
      flawless = auc(
        Array.from({ length: 30 }, (_, i) => i),
        Array.from({ length: 30 }, (_, i) => (i >= 18 ? 1 : 0)),
      );
    ref.independent.neighbours.forEach((p, i) => {
      expect(compareIndependent(r[i]!, r[i + 1]!)).toBeCloseTo(p, 10);
      expect(compareIndependent(r[i + 1]!, r[i]!)).toBeCloseTo(p, 10);
    });
    expect(flawless.auc).toBe(1);
    expect(compareIndependent(flawless, r[0]!)).toBeCloseTo(ref.independent.flawless, 10);
  });
  it("normal tail", () => {
    for (const [z, p] of ref.normal) expect(twoSidedP(z) / p).toBeCloseTo(1, 7);
  });
  it("Wilson interval", () => {
    for (const [w, n, lo, hi] of ref.wilson) {
      const r = wilson(w, n);
      expect(r.low).toBeCloseTo(lo, 10);
      expect(r.high).toBeCloseTo(hi, 10);
    }
  });
});

const leads = fc
  .array(fc.tuple(fc.integer({ min: -20, max: 20 }), fc.boolean()), { minLength: 2, maxLength: 150 })
  .filter((a) => a.some((x) => x[1]) && a.some((x) => !x[1]))
  .map((a) => ({ score: a.map((x) => x[0]), won: a.map((x): number => (x[1] ? 1 : 0)) }));

describe("wins found by working the best leads first", () => {
  // Half of 200 wins hold the top score, all else is tied below. At 20% of 1,000 leads the wins found are those at the top plus a share of the rest.
  const won = Array.from({ length: 1000 }, (_, i) => (i < 200 ? 1 : 0)),
    score = won.map((w, i) => (w && i < 100 ? 2 : 1));
  const curve = capacityCurve(score, won, 3, 2000),
    at = curve[10]!;
  it("has a 95% range of the width that theory gives", () => {
    // With T of 200 wins redrawn at the top, 200 leads reach T + (200 - T)^2 / (1000 - T) wins. T is binomial(200, 1/2), so its spread is the root of 50.
    const found = (t: number) => t + ((200 - t) * (200 - t)) / (1000 - t),
      spread = Math.sqrt(50);
    expect(at.found).toBeCloseTo(found(100), 10);
    const width = found(100 + 1.96 * spread) - found(100 - 1.96 * spread);
    expect((at.high - at.low) / width).toBeGreaterThan(0.9);
    expect((at.high - at.low) / width).toBeLessThan(1.1);
  });
  it("compares with a random order that finds wins in step with the leads worked", () => {
    for (const c of curve) expect(c.random).toBeCloseTo(200 * c.share, 10);
  });
});

describe("properties", () => {
  it("AUC equals the literal pair count, ties worth half", () => {
    fc.assert(
      fc.property(leads, ({ score, won }) => {
        let s = 0,
          pairs = 0;
        score.forEach((a, i) => {
          if (won[i])
            score.forEach((b, j) => {
              if (!won[j]) {
                pairs++;
                s += a > b ? 1 : a === b ? 0.5 : 0;
              }
            });
        });
        expect(auc(score, won).auc).toBeCloseTo(s / pairs, 10);
      }),
    );
  });
  it("reversing a score mirrors AUC, and any increasing rescale leaves it alone", () => {
    fc.assert(
      fc.property(leads, ({ score, won }) => {
        const a = auc(score, won).auc;
        expect(
          auc(
            score.map((s) => -s),
            won,
          ).auc,
        ).toBeCloseTo(1 - a, 10);
        expect(
          auc(
            score.map((s) => Math.exp(s / 5) + 3),
            won,
          ).auc,
        ).toBeCloseTo(a, 10);
      }),
    );
  });
  it("the interval contains the estimate and stays inside 0 to 1", () => {
    fc.assert(
      fc.property(leads, ({ score, won }) => {
        const r = auc(score, won);
        expect(r.low).toBeGreaterThanOrEqual(0);
        expect(r.high).toBeLessThanOrEqual(1);
        expect(r.low).toBeLessThanOrEqual(r.auc + 1e-12);
        expect(r.high).toBeGreaterThanOrEqual(r.auc - 1e-12);
      }),
    );
  });
  it("midranks add up", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 1 }), (x) => {
        expect(midranks(x).reduce((a, b) => a + b, 0)).toBeCloseTo((x.length * (x.length + 1)) / 2, 8);
      }),
    );
  });
  it("capacity runs from none to all and never falls; bands keep every lead and win; row order is irrelevant", () => {
    fc.assert(
      fc.property(leads, ({ score, won }) => {
        const wins = won.reduce((a, b) => a + b, 0);
        const c = capacityCurve(score, won, 1, 5);
        expect(c[0]!.found).toBe(0);
        expect(c.at(-1)!.found).toBeCloseTo(wins, 8);
        c.slice(1).forEach((p, i) => expect(p.found).toBeGreaterThanOrEqual(c[i]!.found - 1e-9));
        const b = bands(score, won, String).bands;
        expect(b.reduce((a, x) => a + x.wins, 0)).toBeCloseTo(wins, 8);
        expect(b.reduce((a, x) => a + x.leads, 0)).toBeCloseTo(score.length, 8);
        const back = capacityCurve([...score].reverse(), [...won].reverse(), 1, 5);
        c.forEach((p, i) => expect(back[i]!.found).toBeCloseTo(p.found, 8));
      }),
      { numRuns: 60 },
    );
  });
  it("Holm never lowers a p-value and keeps order", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 12 }),
        (p) => {
          const h = holm(p);
          h.forEach((x, i) => {
            expect(x).toBeGreaterThanOrEqual(p[i]!);
            p.forEach((q, j) => {
              if (p[i]! < q) expect(x).toBeLessThanOrEqual(h[j]!);
            });
          });
        },
      ),
    );
  });
});

describe("edge cases", () => {
  it("one shared score is exactly a coin flip, spread evenly", () => {
    const won = Array.from({ length: 100 }, (_, i) => (i < 30 ? 1 : 0));
    const score = won.map(() => 5);
    expect(auc(score, won).auc).toBe(0.5);
    expect(capacityAt(capacityCurve(score, won), 0.3).found).toBeCloseTo(9, 8);
    expect(bands(score, won, String)).toMatchObject({
      are: "values",
      bands: [{ leads: 100, wins: 30, lift: 1 }],
    });
  });
  it("perfect separation does not claim certainty", () => {
    const r = auc([5, 5, 5, 1, 2, 1, 2], [1, 1, 1, 0, 0, 0, 0]);
    expect(r.auc).toBe(1);
    expect(r.low).toBeLessThan(0.5);
  });
  it("calibration groups cover every lead and never split a tie", () => {
    const p = Array.from({ length: 200 }, (_, i) => Math.floor(i / 30) / 10);
    const bins = calibration(
      p,
      p.map((_, i) => i % 2),
    );
    expect(bins.reduce((a, b) => a + b.leads, 0)).toBe(200);
    expect(new Set(bins.map((b) => b.predicted.toFixed(9))).size).toBe(bins.length);
  });
});

/** Binormal data with a known true AUC. */
function simulate(target: number, wins: number, losses: number, runs: number, seed: number) {
  const g = normals(seed),
    shift = Math.SQRT2 * { 0.5: 0, 0.65: 0.3853204664, 0.8: 0.8416212336 }[target]!;
  const won = Array.from({ length: wins + losses }, (_, i) => (i < wins ? 1 : 0));
  let cover = 0,
    detect = 0;
  for (let i = 0; i < runs; i++) {
    const r = auc(
      won.map((w) => g() + w * shift),
      won,
    );
    if (r.low <= target && target <= r.high) cover++;
    if (r.low > 0.5) detect++;
  }
  return { cover: cover / runs, detect: detect / runs };
}

describe("simulation, 2,000 runs each", () => {
  it.each([
    [0.5, 30, 300],
    [0.65, 30, 300],
    [0.65, 100, 100],
    [0.8, 40, 400],
  ])("covers a true AUC of %f with %i wins and %i losses about 95 times in 100", (t, w, l) => {
    const { cover } = simulate(t, w, l, 2000, 99);
    console.log(`coverage at AUC ${t}, ${w} wins, ${l} losses: ${(cover * 100).toFixed(1)}%`);
    expect(cover).toBeGreaterThan(0.925);
    expect(cover).toBeLessThan(0.975);
  });
  it("backs the minimum: a 0.65 score is usually told apart from a coin at the minimum number of wins", () => {
    const { detect } = simulate(0.65, MIN_WINS, 600, 2000, 5);
    const few = simulate(0.65, 10, 600, 2000, 5).detect;
    const even = simulate(0.65, MIN_WINS, MIN_LOSSES, 2000, 5).detect;
    console.log(
      `power at AUC 0.65 with 600 losses: ${MIN_WINS} wins ${(detect * 100).toFixed(1)}%, 10 wins ${(few * 100).toFixed(1)}%. With ${MIN_LOSSES} losses: ${MIN_WINS} wins ${(even * 100).toFixed(1)}%`,
    );
    expect(detect).toBeGreaterThan(0.7);
    expect(few).toBeLessThan(0.5);
    expect(even).toBeGreaterThan(0.45);
    expect(even).toBeLessThan(0.6);
  });
});
