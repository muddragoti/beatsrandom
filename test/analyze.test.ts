import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  analyze,
  compareIndependent,
  parseCsv,
  picks,
  shareFacts,
  shareSvg,
  toMarkdown,
  trendText,
  type Report,
} from "../src/core/index.js";
import { challenge } from "../src/core/challenger.js";
import { readField } from "../src/core/fields.js";
import { rng } from "../src/core/math.js";
import { demo, normals } from "./helpers.js";

const csv = (rows: (string | number)[][]) => parseCsv(rows.map((r) => r.join(",")).join("\n"));
const report = (name: string) => analyze(parseCsv(demo(name)), { resamples: 100 });

describe("the four demo stories", () => {
  it.each([
    ["working-score", "useful"],
    ["coin-flip-score", "no-better"],
    ["backwards-score", "backwards"],
    ["leaky-score", "too-good"],
  ])("%s is %s", (n, k) => {
    expect(report(n).verdict.kind).toBe(k);
  });
  it("finds both planted leaks and nothing else", () => {
    expect(
      report("leaky-score")
        .leaks.map((l) => [l.column, l.level])
        .sort(),
    ).toEqual([
      ["contract_value", "leak"],
      ["onboarding_call", "leak"],
    ]);
    for (const n of ["working-score", "coin-flip-score", "backwards-score"])
      expect(report(n).leaks).toEqual([]);
  });
  it("beats a useless score with a table that never uses a leak", () => {
    expect(report("coin-flip-score").challenger).toMatchObject({ split: "time", verdict: "challenger-wins" });
    expect(report("leaky-score").challenger!.rules.map((r) => r.column)).not.toContain("contract_value");
  });
  it("counts every row once, and gives the same answer twice", () => {
    const a = report("working-score");
    expect(a.leads + a.excluded.reduce((s, e) => s + e.count, 0)).toBe(a.rowsRead);
    expect(report("working-score")).toEqual(a);
  });
});

describe("the points table is tested on leads it never saw", () => {
  const next = rng(5),
    n = 1000,
    a: string[] = [],
    b: string[] = [],
    won = new Uint8Array(n),
    created = Float64Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < n; i++) {
    a.push(next() < 0.5 ? "x" : "y");
    b.push(next() < 0.5 ? "p" : "q");
    won[i] = next() < (a[i] === "x" ? 0.5 : 0.2) + (b[i] === "p" ? 0.15 : 0) ? 1 : 0;
  }
  const fields = [readField("a", a), readField("b", b)],
    score = Float64Array.from({ length: n }, () => next());
  const table = (w: Uint8Array) => {
    const c = challenge(fields, score, w, created);
    if (typeof c === "string") throw new Error(c);
    return c;
  };
  it("gives the same table whatever happened to the test leads", () => {
    const was = table(won),
      other = table(won.map((w, i) => (i < 700 ? w : 1 - w)));
    expect(was.trainLeads).toBe(700);
    expect(was.rules.length).toBeGreaterThan(0);
    expect(other.rules).toEqual(was.rules);
    expect(other.challenger.auc).toBeCloseTo(1 - was.challenger.auc, 10);
  });
  it("does learn from the older leads", () => {
    expect(table(won.map((w, i) => (i < 700 && i % 3 === 0 ? 1 - w : w))).rules).not.toEqual(
      table(won).rules,
    );
  });
});

describe("results over time", () => {
  // Ten weeks of leads. The score works in the first half and is noise in the second.
  const g = normals(3),
    next = rng(4),
    start = Date.UTC(2025, 0, 1);
  const r = analyze(
    csv([
      ["lead_score", "outcome", "created_date"],
      ...Array.from({ length: 1400 }, (_, i) => {
        const w = next() < 0.4;
        return [
          Math.round(50 + 15 * g() + (w && i < 700 ? 20 : 0)),
          w ? "won" : "lost",
          new Date(start + Math.round((i * 70) / 1399) * 864e5).toISOString().slice(0, 10),
        ];
      }),
    ]),
    { resamples: 5 },
  );
  it("notices a score that stopped working", () => {
    const t = r.cohortTrend!;
    expect(t.pValue).toBe(compareIndependent(t.early, t.late));
    expect(t.pValue).toBeLessThan(0.001);
    expect(trendText(r)).toContain("unlikely to be luck alone");
    expect(r.verdict).toMatchObject({ kind: "unclear", title: "The score changed over time" });
    expect(r.verdict.detail).toContain("Choose the day the score last changed");
    expect(r.cohorts.length).toBeGreaterThan(1);
  });
  it("counts weeks as weeks", () => {
    expect(r.weeks).toBeCloseTo(10, 10);
  });
});

describe("honesty rules", () => {
  it("refuses a verdict below 30 wins, even for a perfect score", () => {
    const r = analyze(
      csv([["score", "won"], ...Array.from({ length: 400 }, (_, i) => [i, i >= 371 ? "yes" : "no"])]),
    );
    expect(r.verdict.kind).toBe("not-enough-data");
    expect(r.verdict.detail).toContain("1 more win");
    expect(shareFacts(r)).toBeNull();
    expect(toMarkdown(r)).not.toContain("times in 100");
  });
  it("says too close to call when the range is wide", () => {
    const g = normals(3);
    const r = analyze(
      csv([
        ["score", "won"],
        ...Array.from({ length: 70 }, (_, i) => [(g() + (i % 2) * 0.2).toFixed(4), i % 2 ? "yes" : "no"]),
      ]),
      { resamples: 50 },
    );
    expect(["cannot-tell"]).toContain(r.verdict.kind);
  });
  it("tests the points table only on later leads", () => {
    // The field is perfect early and reversed late. A leaky split would hide that.
    const next = rng(4);
    const rows = Array.from({ length: 1000 }, (_, i) => {
      const w = next() < 0.4,
        late = i >= 700;
      return [
        Math.round(next() * 100),
        w ? "yes" : "no",
        new Date(Date.UTC(2025, 0, 1) + i * 864e5).toISOString().slice(0, 10),
        next() < 0.75 ? (w !== late ? "red" : "blue") : next() < 0.5 ? "red" : "blue",
      ];
    });
    const c = analyze(csv([["score", "won", "created", "colour"], ...rows]), { resamples: 20 }).challenger!;
    expect(c.split).toBe("time");
    expect(c.trainLeads).toBe(700);
    expect(c.challenger.auc).toBeLessThan(0.3);
  });
  it("ignores pure noise columns in most files", () => {
    let flagged = 0;
    for (let s = 0; s < 40; s++) {
      const n = rng(s + 100);
      const r = analyze(
        csv([
          ["score", "won", "a", "b", "c"],
          ...Array.from({ length: 300 }, () => [
            Math.round(n() * 1e4),
            n() < 0.3 ? "yes" : "no",
            Math.round(n() * 1e4),
            Math.floor(n() * 8),
            n() < 0.5 ? "x" : "",
          ]),
        ]),
        { resamples: 5 },
      );
      flagged += r.leaks.length;
    }
    expect(flagged).toBe(0);
  });
  it("rarely calls a segment different when none is", () => {
    let wrong = 0;
    const runs = 300;
    for (let s = 0; s < runs; s++) {
      const g = normals(s + 500),
        n = rng(s + 900);
      const r = analyze(
        csv([
          ["score", "won", "region"],
          ...Array.from({ length: 600 }, (_, i) => [
            (g() + (i % 3 === 0 ? 0.6 : 0)).toFixed(4),
            i % 3 === 0 ? "yes" : "no",
            "ABCDE"[Math.floor(n() * 5)]!,
          ]),
        ]),
        { resamples: 1 },
      );
      expect(r.segments).toHaveLength(5);
      if (r.segments.some((x) => x.flagged)) wrong++;
    }
    console.log(
      `false alarms across five identical segments: ${((wrong / runs) * 100).toFixed(1)}% of ${runs} files`,
    );
    expect(wrong / runs).toBeLessThan(0.09);
  });
  it("warns about leads too young to have been won", () => {
    const m = report("working-score").maturity!;
    expect(m.immatureLeads).toBeGreaterThan(50);
    expect(m.p90Days).toBeGreaterThan(m.medianDays);
  });
  it("checks calibration only when the score claims to be a chance", () => {
    expect(report("working-score").calibration).toBeNull();
    const n = rng(8);
    const rows = Array.from({ length: 2000 }, () => {
      const p = n();
      return [p.toFixed(4), n() < p ? "yes" : "no"];
    });
    const bins = analyze(csv([["win_probability", "won"], ...rows]), { resamples: 5 }).calibration!;
    for (const b of bins) expect(Math.abs(b.predicted - b.observed)).toBeLessThan(0.09);
  });
});

describe("errors say what to do", () => {
  it.each([
    [
      [
        ["colour", "won"],
        ["red", "yes"],
        ["blue", "no"],
      ],
      "No score column",
    ],
    [
      [
        ["score", "note"],
        [1, "hello"],
        [2, "there"],
      ],
      "No outcome column",
    ],
  ])("%#", (rows, m) => {
    expect(() => analyze(csv(rows))).toThrow(m);
  });
});

describe("the share card", () => {
  // Every text cell in this file is a unique secret. None may reach the card.
  const secret = (i: number, k: string) => `zq${k}${i}xsecret`;
  const rows = Array.from({ length: 400 }, (_, i) => [
    secret(i, "name"),
    secret(i, "mail"),
    i % 97,
    i % 5 === 0 ? "won" : "lost",
    secret(i % 4, "region"),
  ]);
  const r: Report = analyze(
    csv([["Secretcompany", "Secretemail", "Secretscore", "status", "Secretregion"], ...rows]),
    {
      mapping: {
        score: 2,
        outcome: 3,
        segment: 4,
        created: -1,
        outcomeDate: -1,
        won: ["won"],
        lost: ["lost"],
        filledMeansWon: false,
      },
      resamples: 20,
    },
  );
  it("holds only aggregate numbers", () => {
    expect(r.segments.length).toBe(4);
    const f = shareFacts(r)!;
    expect(Object.keys(f).sort()).toEqual([
      "but",
      "dayOne",
      "kind",
      "leads",
      "money",
      "picks",
      "range",
      "title",
      "topFifth",
      "wins",
    ]);
    expect(shareSvg(f).toLowerCase()).not.toContain("secret");
    expect(f.picks).toBe(picks(r.result!.auc));
  });
  it("draws one filled coin per right pick", () => {
    const f = shareFacts(r)!;
    expect(shareSvg(f).match(/<circle [^>]*fill="#2447d6"\/>/g)).toHaveLength(f.picks);
  });
  it("the full report never repeats names or emails", () => {
    const all = JSON.stringify(r) + toMarkdown(r);
    expect(all).not.toContain("zqname");
    expect(all).not.toContain("zqmail");
  });
});

it("the core stays free of dependencies and browser code", () => {
  for (const f of [
    "analyze",
    "auc",
    "challenger",
    "columns",
    "csv",
    "fields",
    "leaks",
    "lift",
    "math",
    "share",
    "values",
    "verdict",
  ]) {
    const s = readFileSync(new URL(`../src/core/${f}.ts`, import.meta.url), "utf8");
    for (const m of s.matchAll(/from "([^"]+)"/g)) expect(m[1]).toMatch(/^\.\//);
    expect(s).not.toMatch(/\b(document|window|process|fetch)\b[.(]/);
  }
});
