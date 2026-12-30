import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/main.js";
import { PLAIN, render } from "../src/cli/terminal.js";
import {
  analyze,
  detectMapping,
  parseCsv,
  rebuild,
  shareFacts,
  toMarkdown,
  versusText,
  type Mapping,
  type Report,
} from "../src/core/index.js";
import { rng } from "../src/core/math.js";
import { companies } from "../src/core/related.js";
import { beatsCoin } from "../src/core/verdict.js";
import { file, normals, type Row } from "./helpers.js";

/** Each of these gave a confident wrong answer, or none at all, until a review found it. */
const DAY = 86_400_000,
  START = Date.UTC(2026, 0, 5),
  TODAY = Date.UTC(2026, 11, 29),
  day = (t: number) => new Date(t).toISOString().slice(0, 10),
  time = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " "),
  chance = (x: number) => 1 / (1 + Math.exp(-x)),
  end = (won: boolean) => (won ? "Won" : "Lost"),
  check = (rows: Row[], mapping: Partial<Mapping> = {}): Report =>
    analyze(parseCsv(file(rows)), { today: TODAY, resamples: 5, mapping });
const many = (n: number, make: (i: number) => Row): Row[] => Array.from({ length: n }, (_, i) => make(i));

describe("groups that are the score cut into bands", () => {
  const make = (seed: number, team: (score: number, r: number) => string): Report => {
    const r = rng(seed);
    return check([
      ["Lead Score", "Owner Team", "Outcome"],
      ...many(3000, () => {
        const q = r(),
          s = Math.round(q * 99);
        return [s, team(s, r()), end(r() < chance(-2.6 + 2.4 * q))];
      }),
    ]);
  };
  const byScore = (s: number) => (s >= 66 ? "Senior" : s >= 33 ? "Core" : "Junior");
  it("do not take a good score's credit, nor name a team it fails", () => {
    for (let seed = 1; seed <= 10; seed++) {
      const r = make(seed, byScore);
      expect(beatsCoin(r.verdict) || r.verdict.kind === "groups-or-score").toBe(true);
      expect(r.exceptions).toEqual([]);
    }
  });
  it("are told from groups that only lean the same way", () => {
    const r = make(1, (s, x) => (x < 0.5 ? byScore(s) : byScore(99 - s)));
    expect(r.verdict.detail).not.toContain("follows the score almost exactly");
  });
});

describe("a score that was changed for lost leads", () => {
  const useless = (seed: number, honest: (r: () => number) => number): Report => {
    const r = rng(seed);
    return check([
      ["Lead Score", "Outcome"],
      ...many(1500, () => {
        const won = r() < 0.25;
        return [!won && r() < 0.4 ? 0 : honest(r), end(won)];
      }),
    ]);
  };
  it("is found although some leads honestly score zero", () => {
    for (const share of [0.03, 0.1])
      for (let s = 1; s <= 5; s++)
        expect(useless(s, (r) => (r() < share ? 0 : 1 + Math.round(r() * 98))).verdict.title).toBe(
          "It only knows who scores 0",
        );
  });
  it("is found although other scores are lower still", () => {
    for (let s = 1; s <= 5; s++) {
      const r = useless(s, (x) => -20 + Math.round(x() * 119));
      expect(r.verdict.title).toBe("It only knows who scores 0");
      expect(r.verdict.detail).toContain("far more than any other score");
      expect(r.verdict.detail).not.toContain("the lowest score there is");
    }
  });
});

it("a drop too small to matter does not take a yes back", () => {
  // Over all leads just above 60 in 100, inside each region just below it. With this many leads both are certain.
  const r = rng(11);
  const x = check([
    ["Lead Score", "Region", "Outcome"],
    ...many(30000, () => {
      const g = Math.floor(3 * r()),
        q = 2 * r() - 1 + g * 0.25;
      return [Math.round(50 + 20 * q), ["N", "S", "W"][g]!, end(r() < chance(-1.8 + 0.55 * q + 0.15 * g))];
    }),
  ]);
  expect(x.verdict.title).toBe("Yes, it beats a coin");
});

describe("calls that follow the score", () => {
  /** Useful. Reps follow it, and where `more` is set they go on calling the leads that go well. */
  const make = (seed: number, header: string, skill: number, more: number): Report => {
    const r = rng(seed),
      z = normals(seed + 40);
    return check([
      ["Lead Score", header, "Outcome", "Create Date", "Close Date"],
      ...many(1500, (i) => {
        const q = z(),
          first = Math.max(1, Math.round(4 + 1.3 * q + z())),
          won = r() < (skill ? chance(-1.6 + skill * q) : Math.min(0.9, 0.06 * first));
        return [
          Math.max(0, Math.min(100, Math.round(50 + 18 * q))),
          first + (won ? more : 0),
          end(won),
          day(START + (i % 200) * DAY),
          won ? day(START + ((i % 200) + 40) * DAY) : "",
        ];
      }),
    ]);
  };
  it("leave the question open when all calls were counted", () => {
    const r = make(1, "Number of Calls", 0.7, 3);
    expect(r.verdict).toMatchObject({ kind: "calls-or-score", title: "The score, or the extra calls?" });
    expect(r.result!.auc).toBeGreaterThan(0.6);
    expect(r.next).toContain("in its first week");
    expect(shareFacts(r)!.but).toBe("High scores also got more calls");
  });
  it("settle it when only the first week was counted", () => {
    for (const header of ["Calls in first week", "First week calls", "Calls within 7 days"]) {
      expect(beatsCoin(make(1, header, 0.7, 0).verdict)).toBe(true);
      expect(make(1, header, 0, 0).verdict.title).toBe("Effort explains it, not the score");
    }
  });
});

describe("which leads belong to one company", () => {
  const sizes = (rows: Row[]) => {
    const ids = companies(parseCsv(file([["Company Name", "Email"], ...rows])))?.ids ?? new Int32Array(),
      n = new Map<number, number>();
    for (const i of ids) n.set(i, (n.get(i) ?? 0) + 1);
    return [...n.values()].sort((a, b) => b - a);
  };
  const base = (change: (i: number) => [string?, string?]): Row[] =>
    many(400, (i) => {
      const firm = Math.floor(i / 2),
        [name, mail] = change(i);
      return [name ?? `Acme ${firm}`, `p${i}@${mail ?? `acme${firm}.com`}`];
    });
  it("is not chained through internet providers or words such as Consultant", () => {
    expect(sizes(base(() => []))[0]).toBe(2);
    expect(sizes(base((i) => (i % 5 ? [] : [undefined, "comcast.net"])))[0]).toBe(2);
    expect(sizes(base((i) => (i % 5 ? [] : [undefined, "small-provider.example"])))[0]).toBe(2);
    expect(sizes(base((i) => (i % 5 ? [] : ["Consultant"])))[0]).toBe(2);
    expect(sizes(base((i) => (i % 5 ? [] : ["Advisor"])))[0]).toBe(2);
    // Half of the people at a small provider named no company. They have nothing in common.
    expect(sizes(base((i) => (i % 5 ? [] : [i % 10 ? undefined : "", "small-provider.example"])))[0]).toBe(2);
    // Without a company column only the address is left.
    const mails = many(400, (i) => [`x${i}`, `p${i}@${i % 4 ? `acme${Math.floor(i / 2)}.com` : "att.net"}`]),
      ids = companies(parseCsv(file([["Name", "Email"], ...mails])))!.ids;
    expect(ids.filter((x) => x === ids[4]).length).toBe(1);
  });
  it("joins two spellings of one name, and goes by the address where the name is blank", () => {
    const rows = (name: string): Row[] => [
      ["Acme", "a@acme.com"],
      ["Acme", "b@acme.com"],
      [name, "c@acme.com"],
      ...many(40, (i) => [`Firm ${i % 20}`, `x${i}@firm${i % 20}.com`]),
    ];
    for (const name of ["Acme Inc.", "ACME Holding", ""]) expect(sizes(rows(name))[0]).toBe(3);
  });
});

describe("a second score", () => {
  const rows = (make: (q: number, won: boolean, r: () => number) => Row, seed = 5): Row[] => {
    const r = rng(seed);
    return many(1500, () => {
      const q = r(),
        won = r() < chance(-2.4 + 2.2 * q);
      return [...make(q, won, r), end(won)];
    });
  };
  it("that was cleared for lost leads is ahead and still not called better", () => {
    const r = check(
      [
        ["Lead Score", "Model B", "Outcome"],
        ...rows((q, won, x) => [
          Math.round(60 * q + 39 * x()),
          !won && x() < 0.5 ? 0 : Math.round(1 + 98 * x()),
        ]),
      ],
      { versus: 1 },
    );
    expect(r.versus).toMatchObject({ ahead: "other", better: null });
    for (const text of [versusText(r), toMarkdown(r)]) {
      expect(text).toContain('"Model B" is ahead');
      expect(text).toContain("That does not make it better");
      expect(text).toContain("It only knows who scores 0");
      expect(text).not.toContain("clearly better");
    }
  });
  it("where 1 is the best is turned around first, and that is said", () => {
    const r = check(
      [
        ["Lead Score", "Priority", "Outcome"],
        ...rows((q, _, x) => [Math.round(25 * q + 74 * x()), 5 - Math.min(4, Math.floor(q * 5))]),
      ],
      { versus: 1 },
    );
    expect(r.versus).toMatchObject({ better: "other", turned: ["Priority"] });
    expect(r.versus!.other.auc).toBeGreaterThan(0.6);
    expect(versusText(r)).toContain('In "Priority", 1 was taken for the best');
  });
  it("is not called better because companies are ignored", () => {
    // Two coins. One firm's luck is shared by its five people, so a gap between the two is worth less than it looks.
    let named = 0;
    for (let s = 0; s < 60; s++) {
      const r = rng(s * 31 + 7),
        list: Row[] = [];
      for (let f = 0; f < 120; f++) {
        const [a, b, won] = [r(), r(), r() < 0.4];
        for (let k = 0; k < 5; k++)
          list.push([`Firm ${f}`, Math.round(80 * a + 19 * r()), Math.round(80 * b + 19 * r()), end(won)]);
      }
      const x = check([["Company", "Lead Score", "Model B", "Outcome"], ...list], { versus: 2 });
      if (x.versus!.ahead) named++;
    }
    // One in twenty by chance. Without the companies it is about one in four.
    expect(named).toBeLessThanOrEqual(8);
  });
  it("chosen twice is pointed out", () => {
    const r = check([["Lead Score", "Outcome"], ...rows((q) => [Math.round(99 * q)])], {
      score: 0,
      versus: 0,
    });
    expect(r.versus).toBeNull();
    expect(r.warnings.join()).toContain("was chosen twice");
  });
});

describe("scores that were put back", () => {
  interface Lead {
    id: number;
    created: number;
    won: boolean;
    first: number;
  }
  const leads = (n = 600): Lead[] => {
    const r = rng(5);
    return Array.from({ length: n }, (_, i) => ({
      id: 9000 + i,
      created: START + (i % 90) * DAY,
      won: r() < 0.3,
      first: Math.round(r() * 60),
    }));
  };
  const list = (all: Lead[], unit = 1, close = (l: Lead) => day(l.created + 21 * DAY)) =>
    parseCsv(
      file([
        ["Record ID", "Contact Score", "Other Model", "Outcome", "Create Date", "Close Date"],
        ...all.map((l): Row => [
          l.id,
          (l.first + (l.won ? 40 : 0)) * unit,
          (l.won ? 30 : 0) + ((l.id * 37) % 60),
          end(l.won),
          day(l.created),
          close(l),
        ]),
      ]),
    );
  const past = (all: Lead[], unit = 1, blank = false) =>
    parseCsv(
      file([
        ["Record ID", "Value", "Updated", "Value", "Updated", ...(blank ? ["Value", "Updated"] : [])],
        ...all.map((l): Row => {
          const now: Row = l.won ? [(l.first + 40) * unit, time(l.created + 20 * DAY)] : [],
            row = [l.id, ...now, l.first * unit, time(l.created + 0.2 * DAY)];
          if (blank) row.push("", time(l.created + 0.1 * DAY));
          return [...row, ...Array<string>((blank ? 7 : 5) - row.length).fill("")];
        }),
      ]),
    );
  const judge = (t: ReturnType<typeof list>, h: ReturnType<typeof list>, more: Partial<Mapping> = {}) => {
    const map = { ...detectMapping(t), scoreRivals: [], score: 1, ...more },
      put = rebuild(t, h, map);
    return analyze(put.table, { mapping: map, rebuilt: put.rebuilt, today: TODAY, resamples: 5 });
  };
  it("come with a warning when the file does not say when deals were won", () => {
    const sure = judge(list(leads()), past(leads())),
      open = judge(
        list(leads(), 1, () => ""),
        past(leads()),
        { outcomeDate: -1 },
      );
    expect([sure.rebuilt!.certain, shareFacts(sure)!.dayOne]).toEqual([true, true]);
    expect([open.rebuilt!.certain, shareFacts(open)!.dayOne]).toEqual([false, false]);
    expect(open.caveats.join()).toContain("Became a Customer Date");
    expect(sure.caveats.join()).not.toContain("Became a Customer Date");
  });
  it("have no winner beside a score of today", () => {
    const r = judge(list(leads()), past(leads()), { versus: 2 });
    expect(r.versus!.ahead).toBe("other");
    expect(r.versus!.better).toBeNull();
    expect(versusText(r)).toContain("This is not a fair race, so no winner is named");
  });
  it("can run from 0 to 1", () => {
    const x = rebuild(list(leads(), 0.01), past(leads(), 0.01), detectMapping(list(leads(), 0.01)));
    expect(x.rebuilt.changed).toBe(leads().filter((l) => l.won).length);
    const other = leads().map((l) => ({ ...l, first: (l.first * 37) % 61 }));
    expect(() => rebuild(list(leads(), 0.01), past(other, 0.01), detectMapping(list(leads(), 0.01)))).toThrow(
      /history of another score/,
    );
  });
  it("may have started out blank", () => {
    // Every lost lead then ends on a blank in the third pair, so that no column of values there holds a number.
    const all = leads().map((l) => ({ ...l, won: true })),
      x = rebuild(list(all), past(all, 1, true), detectMapping(list(all)));
    expect(x.rebuilt.compared).toBe(600);
  });
  it("are refused when four in ten do not match", () => {
    const mixed = leads().map((l, i) => (i % 5 < 2 ? { ...l, first: (l.first + 7) % 61 } : l));
    expect(() => rebuild(list(leads()), past(mixed), detectMapping(list(leads())))).toThrow(
      /history of another score/,
    );
  });
  it("are refused when most leads are missing from the history", () => {
    const some = past(leads().slice(0, 240));
    expect(() => rebuild(list(leads()), some, detectMapping(list(leads())))).toThrow(/Only 240 of 600/);
  });
});

it("columns that know the answer are named although the score changed over time", () => {
  const r = rng(9),
    x = check([
      ["Lead Score", "Outcome", "Created Date", "Closing Notes Count"],
      ...many(3000, (i) => {
        const won = r() < 0.25,
          s = 50 + 30 * (r() - 0.5) + (won ? (i < 1500 ? 25 : -25) : 0);
        return [
          Math.round(s),
          end(won),
          day(START + i * 0.1 * DAY),
          won ? 20 + Math.round(9 * r()) : Math.round(9 * r()),
        ];
      }),
    ]);
  expect(x.verdict.title).toBe("The score changed over time");
  expect(x.leaks.map((l) => l.column)).toEqual(["Closing Notes Count"]);
  for (const text of [toMarkdown(x), render(x, PLAIN)]) expect(text).toContain("Closing Notes Count");
});

it("a file without a recognised win lists what it found", () => {
  expect(() =>
    check([["Lead Score", "Outcome"], ...many(60, (i) => [i, ["Fulfilled", "Dropped", ""][i % 3]!])], {
      score: 0,
      outcome: 1,
      won: [],
    }),
  ).toThrow(/It holds "\w+", ("\w+"|blanks) and ("\w+"|blanks)\. Choose which of them mean won/);
});

describe("on the command line", () => {
  const dir = mkdtempSync(join(tmpdir(), "beatsrandom-")),
    go = async (...args: string[]) => {
      const out: string[] = [],
        say = (s: string) => out.push(s),
        code = await run(args, { out: say, err: say, env: {}, color: false });
      return { code, text: out.join("\n").replace(/\s+/g, " ") };
    };
  const two = join(dir, "two.csv"),
    r = rng(3);
  writeFileSync(
    two,
    file([
      ["Lead ID", "Old Score", "New Score", "Outcome"],
      ...many(1200, (i) => {
        const q = r();
        return [
          `L${i}`,
          Math.round(25 * q + 74 * r()),
          Math.round(80 * q + 19 * r()),
          end(r() < chance(-2.6 + 2.8 * q)),
        ];
      }),
    ]),
  );
  it("two scores with ordinary names can be compared", async () => {
    for (const args of [
      ["--versus", "New Score"],
      ["--score", "Old Score", "--versus", "New Score"],
    ]) {
      const x = await go(two, ...args);
      expect(x.code).toBe(0);
      expect(x.text).toContain('"New Score" is clearly better');
      expect(x.text).toContain('Read "Old Score" as the score');
    }
    const other = await go(two, "--versus", "Old Score");
    expect(other.text).toContain('Against "Old Score"');
    expect((await go(two, "--score", "New Score", "--versus", "New Score")).text).toContain(
      "the same column",
    );
  });
  it("--score answers the question for good, with a history file as well", async () => {
    const all = Array.from({ length: 600 }, (_, i) => ({ id: 100 + i, won: i % 3 === 0, s: (i * 37) % 90 })),
      leads = join(dir, "leads.csv"),
      past = join(dir, "past.csv");
    writeFileSync(
      leads,
      file([
        ["Record ID", "Fit Score", "Intent Score", "Outcome", "Create Date", "Close Date"],
        ...all.map((l, i): Row => [
          l.id,
          l.s,
          l.won ? 80 : i % 70,
          end(l.won),
          day(START + (i % 90) * DAY),
          day(START + (30 + (i % 90)) * DAY),
        ]),
      ]),
    );
    writeFileSync(
      past,
      file([
        ["Record ID", "Value", "Updated"],
        ...all.map((l, i): Row => [l.id, l.s, time(START + ((i % 90) + 0.3) * DAY)]),
      ]),
    );
    const x = await go(leads, "--score", "Fit Score", "--history", past);
    expect((await go(leads)).text).toContain("Which column is your lead score?");
    expect(x.text).not.toContain("Which column is your lead score?");
    expect(x.text).toContain("the scores each lead had one day after it was created");
  });
});
