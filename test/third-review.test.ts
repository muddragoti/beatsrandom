import { describe, expect, it } from "vitest";
import { analyze, parseCsv, shareFacts } from "../src/core/index.js";
import { companies } from "../src/core/related.js";
import { aucWithin, aucWithinOthers, withinIfGood } from "../src/core/auc.js";
import { isOrigin } from "../src/core/select.js";
import { challengerText, payoff } from "../src/core/share.js";
import { beatsCoin } from "../src/core/verdict.js";
import { rng } from "../src/core/math.js";
import type { Mapping, Report } from "../src/core/types.js";

type Row = (string | number)[];
const TODAY = Date.UTC(2026, 11, 1),
  DAY = 864e5,
  chance = (x: number) => 1 / (1 + Math.exp(-x)),
  scale = (x: number) => Math.max(0, Math.min(100, Math.round(x))),
  end = (won: boolean) => (won ? "Won" : "Lost"),
  day = (x: number) => new Date(Date.UTC(2025, 0, 1) + Math.floor(x) * DAY).toISOString().slice(0, 10),
  check = (head: string[], n: number, make: (i: number) => Row, mapping: Partial<Mapping> = {}): Report =>
    analyze(
      parseCsv([head, ...Array.from({ length: n }, (_, i) => make(i))].map((r) => r.join(",")).join("\n")),
      {
        today: TODAY,
        resamples: 5,
        mapping,
      },
    );
const SOURCES = [
  ["Demo request", 40, 0.3],
  ["Webinar", 25, 0.17],
  ["Content download", 10, 0.09],
  ["Cold list", 0, 0.05],
] as const;

describe("a score that counts where a lead came from", () => {
  /** Points for the source, and points for behaviour that matters a little inside each source. */
  const lead = (r: () => number): Row => {
    const [name, points, rate] = SOURCES[Math.floor(4 * r())]!,
      b = r();
    return [
      scale(points + 30 * b),
      end(r() < chance(Math.log(rate / (1 - rate)) + (b - 0.5))),
      name,
      Math.floor(100 * r()),
    ];
  };
  it("is a good score, and the report says what most of it comes from", () => {
    for (let s = 1; s <= 10; s++) {
      const r = rng(s),
        x = check(["Lead Score", "Status", "Lead Source", "Pages"], 1500, () => lead(r));
      expect(beatsCoin(x.verdict)).toBe(true);
      expect(x.exceptions).toEqual([]);
      if (x.caveats.join().includes("Most of this"))
        expect(x.caveats.join()).toMatch(/Most of this comes from "Lead Source"\. .* two of the same kind/);
    }
  });
  it("is named the better one of two, for knowing the source", () => {
    const r = rng(77),
      x = check(
        ["Lead Score", "New Score", "Status", "Lead Source"],
        1500,
        () => {
          const [score, won, source] = lead(r);
          return [scale(100 * r()), score!, won!, source!];
        },
        { score: 0, versus: 1 },
      );
    expect(x.versus!.better).toBe("other");
  });
  it("gets a question, not a refusal, where the column could be anything", () => {
    let asked = 0,
      refused = 0;
    for (let s = 1; s <= 20; s++) {
      const r = rng(s),
        x = check(["Lead Score", "Status", "Region", "Pages"], 1500, () => lead(r));
      if (x.verdict.kind === "groups-not-leads") refused++;
      if (x.verdict.kind === "groups-or-score") {
        asked++;
        expect(x.verdict.detail).toContain("even a good score has little to show");
        expect(x.next).toContain('If "Region" is one of the things your score counts');
      }
    }
    expect(asked).toBeGreaterThan(9);
    expect(refused).toBeLessThanOrEqual(5);
  });
});

describe("a yes is not given for the lead source alone", () => {
  it("when the score is the wrong way round inside every source", () => {
    const r = rng(21),
      x = check(["Lead Score", "Status", "Lead Source", "Pages"], 3000, () => {
        const [name, points, rate] = SOURCES[Math.floor(4 * r())]!,
          b = r();
        return [
          scale(1.4 * points + 25 * b),
          end(r() < chance(Math.log(rate / (1 - rate)) - 2 * (b - 0.5))),
          name,
          Math.floor(9 * r()),
        ];
      });
    expect(beatsCoin(x.verdict)).toBe(false);
  });
  it.each(["Channel Manager", "Campaign Owner", "Source Region", "Channel Partner", "Lead Source Country"])(
    "when the column is %s",
    (head) => {
      const r = rng(4),
        x = check(
          ["Lead Score", "Status", head, "Pages"],
          3000,
          () => {
            const g = Math.floor(3 * r());
            return [scale(70 * r() + 14 * g), end(r() < [0.05, 0.2, 0.4][g]!), `G${g}`, Math.floor(9 * r())];
          },
          { segment: 2 },
        );
      expect(beatsCoin(x.verdict)).toBe(false);
    },
  );
  it.each([
    "Lead Source",
    "leadSource",
    "UTMSource",
    "Original Source Type",
    "utm_medium",
    "Channel",
    "Referral Source",
    "Original Source Drill-Down 1",
    "First Touch Channel",
    "Lead Source (Original)",
    "Account Source",
  ])("but %s is one", (h) => expect(isOrigin(h)).toBe(true));
});

describe("a score with a sudden jump in the win rate", () => {
  it("keeps its credit when teams are made from it and some leads are moved", () => {
    let refused = 0;
    for (let s = 1; s <= 20; s++) {
      const r = rng(700 + s),
        x = check(["Lead Score", "Status", "Owner Team", "Pages"], 1500, () => {
          const score = Math.floor(100 * r()),
            team = r() < 0.25 ? Math.floor(3 * r()) : Math.floor(score / 33.4);
          return [score, end(r() < (score >= 67 ? 0.4 : 0.08)), `Team ${team}`, Math.floor(9 * r())];
        });
      if (x.verdict.kind === "groups-not-leads") refused++;
    }
    expect(refused).toBeLessThanOrEqual(2);
  });
});

describe("a score that only tells regions apart", () => {
  const r = rng(5),
    x = check(["Lead Score", "Status", "Region", "Employees"], 3000, () => {
      const g = Math.floor(3 * r());
      return [
        scale(100 * r() * 0.7 + 14 * g),
        end(r() < [0.05, 0.2, 0.4][g]!),
        ["N", "S", "W"][g]!,
        5 + g * 9,
      ];
    });
  it("is still refused, and is compared with the points table by what it really scores", () => {
    expect(x.verdict.kind).toBe("groups-not-leads");
    expect(x.result!.auc).toBeLessThan(0.55);
    expect(x.challenger!.score.auc).toBeGreaterThan(0.58);
  });
  it("says that both are measured over all leads, whichever does better", () => {
    expect(challengerText(x)).toMatch(/^Here both are measured over all leads\. /);
    const worse = { ...x, challenger: { ...x.challenger!, verdict: "score-wins" as const } };
    expect(challengerText(worse)).toBe(
      "Here both are measured over all leads. The points table did worse. That does not change the verdict on your score.",
    );
  });
  it("shows no pay-off", () => {
    expect(payoff(x)).toBe(false);
    expect(shareFacts(x)!.kind).toBe("groups-not-leads");
  });
});

describe("calls that were planned by the score", () => {
  const plan = (seed: number, leads: number, levels: number, effect: boolean): Report => {
    const r = rng(seed);
    return check(
      ["Lead Score", "Status", "Calls in first week", "Create Date", "Closed Won Date"],
      leads,
      () => {
        const s = 2 * r() - 1,
          score = scale(50 + 50 * s),
          calls = 1 + Math.min(levels - 1, Math.floor(score / (100.0001 / levels))),
          won = r() < (effect ? 0.045 * calls : chance(-1.5 + 1.6 * s)),
          d = 300 * r();
        return [score, end(won), calls, day(d), won ? day(d + 20 + 60 * r()) : ""];
      },
    );
  };
  it("do not take the credit from a good score", () => {
    let asked = 0,
      wrong = 0;
    for (let s = 1; s <= 20; s++) {
      const x = plan(s, 1500, 10, false);
      if (x.verdict.kind === "called-not-buyers") wrong++;
      if (x.verdict.kind === "calls-or-score") {
        asked++;
        expect(x.verdict.detail).toContain("hardly differ in score");
        expect(x.next).toMatch(/^To settle this, have reps work some leads in random order/);
      }
    }
    expect(wrong).toBeLessThanOrEqual(2);
    expect(asked).toBeGreaterThan(8);
  });
  it("still leave no clear yes for a useless score", () => {
    for (let s = 1; s <= 10; s++) expect(beatsCoin(plan(s, 1500, 10, true).verdict)).toBe(false);
  });
});

describe("what a good score can show inside groups", () => {
  const r = rng(3),
    n = 4000,
    score = Float64Array.from({ length: n }, () => Math.floor(100 * r())),
    won = Uint8Array.from(score, (s) => (r() < chance(-3 + 0.04 * s) ? 1 : 0));
  const within = (group: number[]) => withinIfGood(score, won, group);
  it("is all of it when the groups have nothing to do with the score", () => {
    const whole = within(Array.from(score, () => 0));
    expect(whole).toBeGreaterThan(0.7);
    expect(within(Array.from(score, (_, i) => i % 4))).toBeCloseTo(whole, 2);
  });
  it("is little when each group holds a tenth of the scores, and nothing when it holds one score", () => {
    expect(within(Array.from(score, (s) => Math.floor(s / 10)))).toBeGreaterThan(0.505);
    expect(within(Array.from(score, (s) => Math.floor(s / 10)))).toBeLessThan(0.55);
    expect(within([...score])).toBeCloseTo(0.5, 10);
  });
});

describe("the column that says which leads belong together", () => {
  const people = (head: string[], cells: (firm: number, person: number) => Row) =>
    parseCsv(
      [head, ...Array.from({ length: 200 }, (_, i) => cells(Math.floor(i / 5), i))]
        .map((r) => r.join(","))
        .join("\n"),
    );
  it.each([
    ["Owner Email", "Email", (f: number, p: number): Row => [`rep${f % 6}@us.com`, `p${p}@firm${f}.com`]],
    [
      "Personal Email",
      "Work Email",
      (f: number, p: number): Row => [`p${p}@gmail.com`, `p${p}@firm${f}.com`],
    ],
    [
      "Sales Rep Email",
      "Email Address",
      (f: number, p: number): Row => [`r${p}@us${p % 30}.com`, `p${p}@firm${f}.com`],
    ],
  ])("is not %s when there is %s", (a, b, cells) => {
    const c = companies(people([a, b], cells))!;
    expect(c.name).toBe(b);
    expect(new Set(c.ids).size).toBe(40);
  });
  it("prefers the lead's own address to that of somebody in between", () => {
    const t = people(["Partner Email", "Email"], (f, p) => [
      `x${p}@partner${p % 12}.com`,
      p % 5 < 3 ? `p${p}@gmail.com` : `p${p}@firm${f}.com`,
    ]);
    expect(companies(t)!.name).toBe("Email");
    const other = people(["Backup Email", "Work Email"], (f, p) => [
      `x${p}@backup${p % 12}.com`,
      p % 5 < 3 ? "" : `p${p}@firm${f}.com`,
    ]);
    expect(companies(other)!.name).toBe("Work Email");
  });
  it("is not a work address that hardly anybody has", () => {
    const t = people(["Work Email", "User Email"], (f, p) => [
      p % 50 ? "" : `p${p}@firm${f}.com`,
      `q${p}@firm${f}.com`,
    ]);
    // 4 of 200 leads have one, on fewer companies than it takes. With more of them it still has to give way.
    expect(companies(t)!.name).toBe("User Email");
    const more = people(["Work Email", "User Email"], (f, p) => [
      p % 10 ? "" : `p${p}@firm${f}.com`,
      `q${p}@firm${f}.com`,
    ]);
    expect(companies(more)!.name).toBe("User Email");
  });
  it("can be the address of a broker or a partner when there is no other", () => {
    const t = people(["Broker Email", "Pages"], (f, p) => [`p${p}@firm${f}.com`, p]);
    expect(companies(t)!.name).toBe("Broker Email");
    const named = people(["Company", "Broker Email"], (f, p) => [`Firm ${f}`, `p${p}@broker${p % 12}.com`]);
    expect(new Set(companies(named)!.ids).size).toBe(40);
  });
  it("is a chosen address although few leads have one", () => {
    const t = people(["Work Email", "Email"], (f, p) => [
        p % 5 ? "" : `p${p}@firm${f % 8}.com`,
        `x${p}@y.com`,
      ]),
      c = companies(t, 0)!;
    expect(c.name).toBe("Work Email");
    expect(new Set(c.ids).size).toBe(160 + 8);
  });
  it("is read by what it holds when somebody chooses it", () => {
    const t = people(["Contact Mail (checked)", "Email"], (f, p) => [
        `p${p}@firm${f % 8}.com`,
        `p${p}@x${p}.com`,
      ]),
      c = companies(t, 0)!;
    expect([c.name, new Set(c.ids).size]).toEqual(["Contact Mail (checked)", 8]);
  });
  it("is said to do nothing when it does nothing, and named when it has few values", () => {
    const r = rng(2),
      lead = (i: number): Row => [Math.floor(100 * r()), end(r() < 0.3), `n${i}`, `Firm ${i % 8}`];
    const x = check(["Lead Score", "Status", "Ref", "Organization"], 600, lead);
    expect(x.warnings.join()).toContain('"Organization" holds only 8 different values');
    expect(
      check(["Lead Score", "Status", "Ref", "Organization"], 600, lead, { company: 2 }).warnings.join(),
    ).toContain('"Ref" was chosen as the company of each lead, but it does not show');
  });
  it("is not a handful of your own entities, and can be named or ruled out", () => {
    const r = rng(9),
      lead = (): Row => {
        const s = 2 * r() - 1;
        return [
          scale(50 + 50 * s),
          end(r() < chance(-1.5 + 1.6 * s)),
          ["US", "EU", "APAC"][Math.floor(3 * r())]!,
        ];
      };
    expect(beatsCoin(check(["Lead Score", "Status", "Organization"], 1500, lead).verdict)).toBe(true);
    const x = check(["Lead Score", "Status", "Company"], 1500, lead);
    expect(x.verdict.title).toBe("Not enough companies yet");
    expect(x.warnings.join()).toContain('"Company" was read as the company of each lead');
    expect(beatsCoin(check(["Lead Score", "Status", "Company"], 1500, lead, { company: -1 }).verdict)).toBe(
      true,
    );
    const named = companies(
      people(["Parent", "Email"], (f, p) => [`Firm ${f % 20}`, `p${p}@x${p}.com`]),
      0,
    )!;
    expect([named.name, new Set(named.ids).size]).toEqual(["Parent", 20]);
  });
});

describe("groups that follow a score which is wrong inside each of them", () => {
  it("are not told as a score that works", () => {
    const r = rng(3),
      x = check(["Lead Score", "Status", "Region", "Pages"], 3000, () => {
        const g = Math.floor(4 * r()),
          a = r(),
          rate = [0.04, 0.09, 0.2, 0.4][g]!;
        return [
          Math.round(30 * g + 28 * a),
          end(r() < chance(Math.log(rate / (1 - rate)) - 2 * (a - 0.5))),
          `R${g}`,
          Math.floor(9 * r()),
        ];
      });
    expect(x.verdict.kind).toBe("groups-not-leads");
    expect(x.verdict.detail).toContain("worse than a coin");
    expect(x.verdict.detail).not.toContain("the score works");
  });
  it("and no open question comes with the advice to keep the score", () => {
    for (const kind of ["groups-or-score", "calls-or-score", "groups-not-leads"] as const) {
      const good = { auc: 0.7, low: 0.65, high: 0.75 },
        text = challengerText({
          verdict: { kind, title: "", detail: "" },
          result: good,
          challenger: { verdict: "score-wins", score: good, challenger: good },
        } as unknown as Report);
      expect(text).toBe(
        "Here both are measured over all leads. The points table did worse. That does not change the verdict on your score.",
      );
    }
  });
});

describe("a group compared with the others", () => {
  it("gets the same answer as when the others are measured on their own", () => {
    const r = rng(8),
      n = 900,
      group = Array.from({ length: n }, () => Math.floor(5 * r())),
      score = Float64Array.from(group, (g) => Math.round(20 * r() + 3 * g)),
      won = Uint8Array.from(score, (s) => Number(r() < s / 60)),
      company = Array.from({ length: n }, () => Math.floor(200 * r()));
    for (const firms of [null, company]) {
      const others = aucWithinOthers(score, won, group, firms);
      for (let g = 0; g < 5; g++) {
        const rest = [...group.keys()].filter((i) => group[i] !== g),
          own = aucWithin(
            Float64Array.from(rest, (i) => score[i]!),
            Uint8Array.from(rest, (i) => won[i]!),
            rest.map((i) => group[i]!),
            firms && rest.map((i) => firms[i]!),
          )!.result,
          quick = others(g)!;
        for (const k of ["auc", "se", "low", "high", "wins", "losses"] as const)
          expect(quick[k]).toBeCloseTo(own[k], 12);
      }
    }
  });
});

describe("a score that stopped working late", () => {
  it("still gets its other columns checked for the answer", () => {
    const r = rng(9),
      x = check(["Lead Score", "Status", "Create Date", "Call Length"], 2400, (i) => {
        const s = 2 * r() - 1,
          won = r() < chance(-1.2 + (i < 2150 ? 1.6 * s : -0.8 * s));
        return [scale(50 + 50 * s), end(won), day(i / 8), Math.round(100 * r() + (won ? 200 : 0))];
      });
    expect(x.verdict.title).toBe("The score changed over time");
    expect(x.cohortTrend).toBeNull(); // not found between the halves, but at a later day
    expect(x.leaks.map((l) => l.column)).toEqual(["Call Length"]);
  });
});
