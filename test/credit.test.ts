import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/main.js";
import { analyze, parseCsv, shareFacts, toMarkdown, versusText } from "../src/core/index.js";
import type { Mapping, Report } from "../src/core/index.js";
import { rng } from "../src/core/math.js";
import { companies, tries } from "../src/core/related.js";
import { beatsCoin } from "../src/core/verdict.js";
import { file, normals, type Row } from "./helpers.js";

/** Who gets the credit when something else moves with the score. Each case gave a confident wrong answer until a review found it. */
const DAY = 86_400_000,
  START = Date.UTC(2025, 0, 1),
  TODAY = Date.UTC(2026, 11, 29),
  day = (n: number) => new Date(START + Math.floor(n) * DAY).toISOString().slice(0, 10),
  chance = (x: number) => 1 / (1 + Math.exp(-x)),
  points = (z: number) => Math.max(1, Math.min(99, Math.round(50 + 16 * z))),
  end = (won: boolean) => (won ? "Won" : "Lost"),
  many = (n: number, make: (i: number) => Row): Row[] => Array.from({ length: n }, (_, i) => make(i)),
  check = (rows: Row[], mapping: Partial<Mapping> = {}): Report =>
    analyze(parseCsv(file(rows)), { today: TODAY, resamples: 5, mapping });

describe("groups that follow the score", () => {
  const regions = (seed: number): Row[] => {
    const r = rng(seed);
    return [
      ["Lead Score", "Region", "Outcome"],
      ...many(1000, () => {
        const g = Math.floor(3 * r());
        return [
          6 + 30 * g + Math.floor(28 * r()),
          ["North", "South", "West"][g]!,
          end(r() < [0.05, 0.2, 0.4][g]!),
        ];
      }),
    ];
  };
  it("leave the question open when the score is no help inside any of them", () => {
    for (let s = 1; s <= 8; s++) {
      const r = check(regions(s));
      expect(r.verdict).toMatchObject({ kind: "groups-or-score", title: "The score, or the groups?" });
      expect(r.exceptions).toEqual([]);
      expect(r.next).toContain('If "Region" is decided by the score, check again without it');
      expect(shareFacts(r)!.but).toBe("Groups of leads may explain it");
    }
    expect(beatsCoin(check(regions(1), { segment: -1 }).verdict)).toBe(true);
  });
  it("never cost a good score its credit because some leads were handed to another team", () => {
    for (const moved of [0, 0.03, 0.06, 0.1])
      for (let s = 1; s <= 8; s++) {
        const r = rng(s * 17),
          x = check([
            ["Lead Score", "Owner Team", "Outcome"],
            ...many(1000, () => {
              const q = 2 * r() - 1,
                score = Math.round(50 + 49 * q),
                other = r() < moved ? Math.floor(3 * r()) : null;
              return [
                score,
                ["Junior", "Core", "Senior"][other ?? (score >= 66 ? 2 : score >= 33 ? 1 : 0)]!,
                end(r() < chance(-1.4 + 1.8 * q)),
              ];
            }),
          ]);
        expect(x.verdict.kind).not.toBe("groups-not-leads");
      }
  });
  it("can be left out in the terminal", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "groups-")), "leads.csv");
    writeFileSync(path, file(regions(2)));
    const go = async (...args: string[]) => {
      let text = "";
      const code = await run([path, ...args], {
        out: (s) => {
          text += s;
        },
        err: (s) => {
          text += s;
        },
        env: {},
        color: false,
      });
      return { code, text };
    };
    expect((await go()).text).toContain("The score, or the groups?");
    expect((await go("--segment", "none")).text).toContain("Yes, it beats a coin");
  });
});

describe("two scores where one is flattered", () => {
  /** `make` gets what a lead is worth, two rolls of the dice and whether it was won, and returns both scores. */
  const compare = (
    make: (q: number, a: number, b: number, won: boolean, r: () => number) => [number, number],
    seed: number,
    swap = false,
  ) => {
    const r = rng(seed),
      z = normals(seed + 90);
    return check(
      [
        ["Lead Score", "New Score", "Outcome"],
        ...many(3000, () => {
          const q = z(),
            won = r() < chance(-1.3 + q);
          return [...make(q, z(), z(), won, r), end(won)];
        }),
      ],
      swap ? { score: 1, versus: 0 } : { versus: 1 },
    );
  };
  const lowered = (share: number) => (q: number, a: number, b: number, won: boolean, r: () => number) =>
    [points(0.8 * q + a), !won && r() < share ? 0 : points(0.6 * q + b)] as [number, number];
  it("does not name the one that was partly cleared, and shows the figures without those leads", () => {
    let ahead = 0;
    for (let s = 1; s <= 10; s++) {
      const r = compare(lowered(0.25), s),
        v = r.versus!;
      expect(v.better).not.toBe("other");
      if (v.ahead !== "other") continue;
      ahead++;
      expect(versusText(r)).toMatch(
        /That does not make it better\. A closer look at it says: Without the \d+ leads .* it is \d+ in 100 for "Lead Score"/,
      );
    }
    expect(ahead).toBeGreaterThan(3);
  });
  it("warns although neither is ahead, and counts all leads that have both", () => {
    const useless = (_q: number, a: number, b: number, won: boolean, r: () => number): [number, number] => [
      points(0.9 * _q + a),
      !won && r() < 0.4 ? 0 : points(b),
    ];
    let quiet = 0;
    for (let s = 1; s <= 10; s++) {
      const r = compare(useless, s);
      if (r.versus!.ahead) continue;
      quiet++;
      expect(versusText(r)).toMatch(/There is no clear difference .* Without the \d+ leads/);
    }
    expect(quiet).toBeGreaterThan(0);
    const turned = compare(useless, 1, true);
    expect(turned.verdict.title).toBe("It only knows who scores 0");
    expect(turned.versus!.leads).toBe(3000);
    expect(turned.versus!.better).not.toBe("score");
  });
  it("compares inside a region and inside a month", () => {
    for (const kind of ["Region", "Create Date"]) {
      let ahead = 0;
      for (let s = 1; s <= 6; s++) {
        const r = rng(s),
          z = normals(s + 50),
          x = check(
            [
              ["Lead Score", "New Score", "Outcome", kind],
              ...many(3000, () => {
                const q = z(),
                  g = Math.floor(3 * r()) - 1;
                return [
                  points(0.8 * q + z()),
                  points(0.5 * q + 1.2 * g + 0.8 * z()),
                  end(r() < chance(-1.5 + 0.9 * g + q)),
                  kind === "Region" ? ["North", "South", "West"][g + 1]! : day(30 + 90 * (g + 1) + 25 * r()),
                ];
              }),
            ],
            { versus: 1 },
          );
        expect(x.versus!.better).not.toBe("other");
        if (x.versus?.ahead === "other") ahead++;
      }
      expect(ahead).toBeGreaterThan(2);
    }
  });
  it("still names one that is really better", () => {
    let named = 0;
    for (let s = 1; s <= 10; s++)
      if (compare((q, a, b) => [points(0.5 * q + a), points(1.3 * q + b)], s).versus!.better === "other")
        named++;
    expect(named).toBeGreaterThanOrEqual(9);
  });
  it("asks which score is meant when a third one is in the file", () => {
    const r = rng(4),
      rows: Row[] = [
        ["Fit Score", "Engagement Score", "Behavior Score", "Outcome"],
        ...many(1500, () => {
          const q = r();
          return [
            Math.round(99 * r()),
            Math.round(70 * q + 29 * r()),
            Math.round(50 * q + 49 * r()),
            end(r() < chance(-2.4 + 2.6 * q)),
          ];
        }),
      ];
    expect(check(rows, { versus: 2 }).verdict.title).toBe("Which column is your lead score?");
    const sure = check(rows, { score: 1, versus: 2 });
    expect(beatsCoin(sure.verdict)).toBe(true);
    expect(toMarkdown(sure)).toContain("## Against another score");
  });
});

describe("calls of the first days", () => {
  it("are told from calls of a longer stretch", () => {
    const days = (header: string) => {
      const t = parseCsv(
        file([["Lead Score", header, "Outcome"], ...many(40, (i) => [i, i % 7, end(i % 3 === 0)])]),
      );
      return tries(t, [0, 2])?.firstDays;
    };
    for (const [header, n] of [
      ["Calls in first week", 7],
      ["Calls within 7 days", 7],
      ["Calls in first 2 weeks", 14],
      ["Calls in week 1", 7],
      ["Calls within 48 hours", 2],
      ["Calls within 90 days", null],
      ["Calls in first 90 days", null],
      ["First 30 days calls", null],
      ["Calls in first month", null],
      ["Number of calls", null],
    ] as const)
      expect([header, days(header)]).toEqual([header, n]);
  });
  /** A good score that reps follow. Won leads get two more calls while they are being won. */
  const good = (header: string, more: number, wait: number | null, skill = 1.6): Report => {
    const r = rng(6);
    return check([
      ["Lead Score", header, "Outcome", "Create Date", "Close Date"],
      ...many(1500, () => {
        const q = 2 * r() - 1,
          first = Math.max(1, Math.round(4 + (skill ? 1.5 : 3) * q + 2 * (r() - 0.5))),
          won = r() < (skill ? chance(-1.5 + skill * q) : 0.06 * first),
          at = 300 * r();
        return [
          Math.round(50 + 49 * q),
          first + (won ? more : 0),
          end(won),
          wait === null ? "" : day(at),
          wait === null || !won ? "" : day(at + wait * (0.5 + r())),
        ];
      }),
    ]);
  };
  it("settle nothing when deals are won just as fast, or when nobody knows how fast", () => {
    const fast = good("Calls in first week", 2, 4),
      blank = good("Calls in first week", 2, null),
      long = good("Calls within 90 days", 2, 40);
    for (const r of [fast, blank, long]) expect(r.verdict.kind).toBe("calls-or-score");
    expect(fast.verdict.detail).toContain("deals were won within the days it counts");
    expect(fast.next).toMatch(/^Your deals close too fast .* have reps work some leads in random order/);
    expect(blank.next).toContain("Add the date each lead was created and the date it was won");
    expect(long.next).toContain("Add the number of calls each lead got in its first week");
  });
  it("settle it when deals take longer", () => {
    expect(good("Calls in first week", 0, 40, 0).verdict.title).toBe("Effort explains it, not the score");
    expect(beatsCoin(good("Calls in first week", 0, 40).verdict)).toBe(true);
  });
});

describe("a company with many addresses or many names", () => {
  const largest = (rows: Row[], head: Row = ["Company Name", "Email"]) => {
    const ids = companies(parseCsv(file([head, ...rows])))?.ids ?? new Int32Array(),
      n = new Map<number, number>();
    for (const i of ids) n.set(i, (n.get(i) ?? 0) + 1);
    return Math.max(0, ...n.values());
  };
  it("stays one company", () => {
    const ends = ["com", "de", "fr", "co.uk", "ca", "it", "es", "com.au"],
      lands = ["UK", "Germany", "France", "Canada", "Italy", "Spain", "Japan", "Brazil"];
    expect(largest(many(480, (i) => [`Firm${i % 30}`, `p${i}@firm${i % 30}.${ends[i % 8]!}`]))).toBe(16);
    expect(
      largest(many(480, (i) => [`Firm${i % 30} ${lands[(i >> 1) % 8]!}`, `p${i}@firm${i % 30}.com`])),
    ).toBe(16);
  });
  it("is joined by its initials, but never with others at the same provider", () => {
    const places = ["UK", "Spain", "Japan", "Brazil", "Chile", "Italy"];
    expect(
      largest([
        ...many(60, (i) => [`General Electric ${places[i % 6]!}`, `p${i}@ge.com`]),
        ...many(100, (i) => [`Firm ${i % 50}`, `x${i}@firm${i % 50}.com`]),
      ]),
    ).toBe(60);
    expect(largest(many(400, (i) => [`Shop ${i % 200}`, `p${i}@localisp.example`]))).toBe(2);
  });
  it("is not made up from people who have none", () => {
    for (const word of [
      "Realtor",
      "Sole Proprietor",
      "Not Applicable",
      "Independent Agent",
      "No company",
      "gmail.com",
    ])
      expect([
        word,
        largest(many(400, (i) => [i % 2 ? `Firm ${i % 200}` : word, `p${i}@gmail.com`])),
      ]).toEqual([word, 2]);
  });
});

describe("a short scale where lost leads were set to the lowest value", () => {
  const useless = (seed: number, values: Row, to: (r: () => number) => string | number | null, n = 1500) => {
    const r = rng(seed);
    return check([
      ["Lead Score", "Outcome"],
      ...many(n, () => {
        const won = r() < 0.25;
        return [(won ? null : to(r)) ?? values[Math.floor(values.length * r())]!, end(won)];
      }),
    ]);
  };
  it("is found with four values, and pointed out with three", () => {
    for (let s = 1; s <= 8; s++) {
      expect(useless(s, ["A", "B", "C", "D"], (r) => (r() < 0.4 ? "D" : null)).verdict.title).toBe(
        "It only knows who scores D",
      );
      const three = useless(s, ["Hot", "Warm", "Cold"], (r) => (r() < 0.4 ? "Cold" : null));
      expect(three.caveats.join()).toContain("if your system sets the score to Cold once a lead is lost");
    }
  });
  it("is found when there are two such values", () => {
    const honest = Array.from({ length: 90 }, (_, i) => 10 + i);
    for (let s = 1; s <= 8; s++)
      expect(useless(s, honest, (r) => [0, 5][Math.floor(4 * r())] ?? null).verdict.title).toBe(
        "It only knows who scores 0 or 5",
      );
  });
  it("is not suspected of an honest grade", () => {
    let doubted = 0;
    for (let s = 1; s <= 40; s++) {
      const r = rng(s),
        x = check([
          ["Lead Score", "Outcome"],
          ...many(1500, () => {
            const q = r();
            return ["EDCBA"[Math.floor(5 * q)]!, end(r() < chance(-2.4 + 2.4 * q))];
          }),
        ]);
      if (!beatsCoin(x.verdict)) doubted++;
    }
    expect(doubted).toBeLessThanOrEqual(2);
  });
});
