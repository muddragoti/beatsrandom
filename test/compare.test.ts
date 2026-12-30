import { describe, expect, it } from "vitest";
import { PLAIN, render } from "../src/cli/terminal.js";
import {
  analyze,
  parseCsv,
  shareFacts,
  shareSvg,
  toMarkdown,
  versusText,
  type Report,
} from "../src/core/index.js";
import { rng } from "../src/core/math.js";
import { file, normals, type Row } from "./helpers.js";

const TODAY = Date.UTC(2026, 11, 29),
  points = (z: number) => Math.max(1, Math.min(99, Math.round(50 + 16 * z))),
  sig = (x: number) => 1 / (1 + Math.exp(-x)),
  check = (rows: Row[], mapping = {}): Report =>
    analyze(parseCsv(file(rows)), { today: TODAY, resamples: 5, mapping });

describe("two scores in one file", () => {
  const rows = (newKnows: number, seed = 3): Row[] => {
    const r = rng(seed),
      z = normals(seed);
    return [
      ["Lead Score", "New Model", "Outcome"],
      ...Array.from({ length: 1200 }, (): Row => {
        const q = z();
        return [
          points(0.4 * q + z()),
          points(newKnows * q + z()),
          r() < sig(-1.2 + 1.2 * q) ? "Won" : "Lost",
        ];
      }),
    ];
  };
  it("names the better one", () => {
    const r = check(rows(1.5), { versus: 1 });
    expect(r.versus).toMatchObject({ column: "New Model", leads: 1200, better: "other" });
    expect(r.versus!.other.auc - r.versus!.score.auc).toBeCloseTo(r.versus!.difference, 12);
    expect(r.versus!.differenceLow).toBeGreaterThan(0);
    for (const text of [versusText(r), toMarkdown(r), render(r, PLAIN).replace(/\s+/g, " ")]) {
      expect(text).toContain('"New Model" is clearly better on the 1,200 leads that have both');
      expect(text).toContain("only if both are from the day each lead arrived");
    }
  });
  it("does not call a tie, nor two coins", () => {
    expect(check(rows(0.4), { versus: 1 }).versus!.better).toBeNull();
    const r = rng(9),
      coins = check(
        [
          ["Lead Score", "New Model", "Outcome"],
          ...Array.from({ length: 900 }, (): Row => [
            Math.round(r() * 100),
            Math.round(r() * 100),
            r() < 0.3 ? "Won" : "Lost",
          ]),
        ],
        { versus: 1 },
      );
    expect(versusText(coins)).toContain("neither clearly beats a coin");
  });
  it("only counts leads that have both, and says so when they are too few", () => {
    const some = rows(1.5).map((x, i) => (i && i % 2 ? [x[0]!, "", x[2]!] : x));
    expect(check(some, { versus: 1 }).versus!.leads).toBe(600);
    const few = rows(1.5).map((x, i) => (i > 40 ? [x[0]!, "", x[2]!] : x)),
      r = check(few, { versus: 1 });
    expect(r.versus).toBeNull();
    expect(r.warnings.join()).toContain('"New Model" could not be compared');
  });
});

describe("a score that is good for another reason", () => {
  const each = (make: (r: () => number) => Row, head: Row, seeds = 12) =>
    Array.from({ length: seeds }, (_, s) => {
      const r = rng(400 + s);
      return check([head, ...Array.from({ length: 1500 }, () => make(r))]).verdict.kind;
    });
  const count = (kinds: string[], k: string) => kinds.filter((x) => x === k).length;
  it("only tells teams apart", () => {
    const kinds = each(
      (r) => {
        const big = r() < 0.5;
        return [
          Math.round((big ? 40 : 5) + r() * 55),
          big ? "Enterprise" : "SMB",
          r() < (big ? 0.4 : 0.08) ? "Won" : "Lost",
        ];
      },
      ["Lead Score", "Owner Team", "Outcome"],
    );
    expect(count(kinds, "groups-not-leads")).toBeGreaterThanOrEqual(10);
    expect(count(kinds, "useful") + count(kinds, "strong")).toBeLessThanOrEqual(1);
  });
  it("is not doubted when it also works inside each team, nor for a tier made from the score", () => {
    const make =
      (tier: boolean) =>
      (r: () => number): Row => {
        const big = r() < 0.5,
          q = r() + (big ? 0.2 : 0),
          s = Math.round(q * 80);
        return [
          s,
          tier ? (s > 60 ? "A" : s > 30 ? "B" : "C") : big ? "Big" : "Small",
          r() < sig(-4 + 5 * q) ? "Won" : "Lost",
        ];
      };
    expect(count(each(make(false), ["Lead Score", "Owner Team", "Outcome"]), "groups-not-leads")).toBe(0);
    expect(count(each(make(true), ["Lead Score", "Lead Tier", "Outcome"]), "groups-not-leads")).toBe(0);
  });
  it("only knows which scores were cleared when a lead was lost", () => {
    const r = rng(8),
      cleared = check([
        ["Lead Score", "Outcome"],
        ...Array.from({ length: 1500 }, (): Row => {
          const won = r() < 0.25;
          return [!won && r() < 0.5 ? 0 : 1 + Math.round(r() * 98), won ? "Won" : "Lost"];
        }),
      ]);
    expect(cleared.verdict.title).toBe("It only knows who scores 0");
    expect(cleared.result!.auc).toBeLessThan(0.56);
    expect(cleared.next).toContain("Find out when those scores were set");
    expect(cleared.excluded.some((e) => e.reason.startsWith("a score that many lost"))).toBe(true);
    expect(shareFacts(cleared)!.but).toBe("Measured without one very common score");
    // The score itself is a value from the file, so the card does not repeat it.
    expect(shareFacts(cleared)!.title).toBe("It only knows one common score");
    expect(shareSvg(shareFacts(cleared)!)).not.toContain("who scores");
  });
  it("is not doubted when many leads honestly score zero and the rest is sorted well", () => {
    const kinds = each(
      (r) => {
        const none = r() < 0.3,
          q = r();
        return [none ? 0 : 5 + Math.round(q * 90), !none && r() < sig(-3 + 4 * q) ? "Won" : "Lost"];
      },
      ["Lead Score", "Outcome"],
    );
    expect(count(kinds, "fit-not-buyers")).toBe(0);
  });
});

describe("words nobody explained", () => {
  it("shows what they do to the win rates", () => {
    const r = rng(21),
      out = check([
        ["Lead Score", "Lead Status"],
        ...Array.from({ length: 1500 }, (): Row => {
          const q = r(),
            won = r() < 0.1 + 0.4 * q;
          return [Math.round(q * 99), won ? "Won" : r() < 0.4 ? "Parked Q3" : "Lost"];
        }),
      ]),
      parked = out.caveats.find((c) => c.includes("Parked Q3"));
    // Either it is asked about, or the rates with and without stand beside the verdict.
    if (out.verdict.kind !== "unclear")
      expect(parked).toMatch(/If they were lost, \d+% of leads were won, not \d+%/);
  });
  it("counts HubSpot's Bad Timing as lost", () => {
    const r = check([
      ["Lead Score", "Lead Status"],
      ...Array.from({ length: 300 }, (_, i): Row => [(i * 37) % 100, i % 3 ? "Bad Timing" : "Customer"]),
    ]);
    expect(r.counted.lost).toEqual([{ value: "Bad Timing", leads: 200 }]);
  });
  it("tells a HubSpot export without the status what to add", () => {
    expect(() =>
      check([
        ["Contact Score", "Lifecycle Stage"],
        ...Array.from({ length: 300 }, (_, i): Row => [(i * 37) % 100, i % 3 ? "Lead" : "Customer"]),
      ]),
    ).toThrow(/HubSpot keeps that in "Lead Status"/);
  });
});

describe("a score that knew the answer has no pay-off to show", () => {
  const r = check([
    ["Lead Score", "Outcome"],
    ...Array.from({ length: 600 }, (_, i): Row => [i % 3 ? i % 40 : 60 + (i % 37), i % 3 ? "Lost" : "Won"]),
  ]);
  it("in any of the three reports", () => {
    expect(r.verdict.kind).toBe("too-good");
    expect(render(r, PLAIN)).not.toContain("and you reach");
    expect(toMarkdown(r)).not.toContain("Working the best-scored");
    expect(shareSvg(shareFacts(r)!)).not.toContain("best-scored 20%");
  });
});

describe("a chance of winning that is wrong", () => {
  /** Every lead is said to win twice as often as it does. */
  const over = (company: boolean, percent = false) => {
    const r = rng(31);
    return check([
      ["Contact", "Win Probability", ...(company ? ["Company"] : []), "Outcome"],
      ...Array.from({ length: 2000 }, (_, i): Row => {
        const k = company ? Math.floor(i / 10) : i,
          p = 0.1 + 0.8 * ((k * 0.618) % 1);
        return [
          `Person ${i}`, // without a name, colleagues with one answer would be the same row, and be counted once
          percent ? (100 * p).toFixed(1) : p.toFixed(3),
          ...(company ? [`Firm ${k}`] : []),
          (company ? rng(k)() : r()) < p / 2 ? "Won" : "Lost",
        ];
      }),
    ]);
  };
  it("is shown as wrong", () => {
    for (const b of over(false).calibration!) {
      expect(Math.abs(b.observed - b.predicted / 2)).toBeLessThan(0.12);
      expect(b.predicted - b.observed).toBeGreaterThan(0.02);
    }
  });
  it("gets wider ranges where colleagues are won or lost together", () => {
    const width = (r: Report) => r.calibration!.reduce((a, b) => a + b.high - b.low, 0),
      bars = (r: Report) => r.bands.reduce((a, b) => a + b.high - b.low, 0);
    const [firms, strangers] = [over(true), over(false)];
    for (const r of [firms, strangers]) expect(r.bands.reduce((a, b) => a + b.leads, 0)).toBe(2000);
    expect(firms.columns.company).toBe("Company");
    expect(width(firms)).toBeGreaterThan(1.8 * width(strangers));
    expect(bars(firms)).toBeGreaterThan(1.8 * bars(strangers));
    expect(width(over(true, true))).toBeCloseTo(width(firms), 6);
  });
});

it("a date on the day of the win is not after it", () => {
  const rows: Row[] = [
    ["Lead Score", "Outcome", "Create Date", "Close Date", "Demo Date"],
    ...Array.from({ length: 400 }, (_, i): Row => {
      const d = `2026-0${1 + (i % 6)}-1${i % 9}`;
      return [(i * 37) % 100, i % 3 ? "Lost" : "Won", "2025-12-01", d, d];
    }),
  ];
  expect(check(rows).leaks.filter((l) => l.reason.startsWith("Dated after"))).toEqual([]);
});
