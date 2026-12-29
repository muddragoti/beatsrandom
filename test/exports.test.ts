import { describe, expect, it } from "vitest";
import { analyze, auc, parseCsv, type Report } from "../src/core/index.js";
import { rng } from "../src/core/math.js";
import { beatsCoin, verdict } from "../src/core/verdict.js";
import { file, normals, type Row } from "./helpers.js";

/**
 * Files in the shapes that CRMs and spreadsheets really export, made from leads whose fate is known. Each must be read
 * right, or lead to a question. A confident wrong answer is the one thing this tool may never give.
 *
 * Leads that are still open are the trap. In two of the four worlds their scores differ from those of lost leads, so that
 * counting them as lost turns a coin flip into a good score, or hides a good one.
 */
const DAY = 86_400_000,
  START = Date.UTC(2025, 0, 5),
  TODAY = Date.UTC(2026, 11, 29);
interface Lead {
  i: number;
  end: "won" | "lost" | "open";
  score: number;
  born: number;
  ended: number;
  /** Between 0 and 1, to pick one of several words with. */
  r: number;
}
const world = (seed: number, skill: number, openShift: number): Lead[] => {
  const z = normals(seed),
    r = rng(seed + 1);
  return Array.from({ length: 1500 }, (_, i) => {
    const u = r(),
      end = u < 0.4 ? "open" : u < 0.58 ? "won" : "lost",
      born = START + Math.floor(r() * 640) * DAY;
    return {
      i,
      end,
      score: Math.max(
        0,
        Math.min(100, Math.round(50 + 15 * (z() + (end === "won" ? skill : end === "open" ? openShift : 0)))),
      ),
      born,
      ended: born + (5 + Math.floor(r() * 50)) * DAY,
      r: r(),
    };
  });
};
const WORLDS = {
  "a useful score": world(1, 0.6, 0),
  "a useless score": world(2, 0, 0),
  "a useless score, open leads score low": world(3, 0, -1.2),
  "a useful score, open leads score high": world(4, 0.6, 1.2),
};
const truth = (leads: Lead[]) => {
  const done = leads.filter((x) => x.end !== "open"),
    wins = done.filter((x) => x.end === "won").length;
  const r = auc(
    done.map((x) => x.score),
    done.map((x) => Number(x.end === "won")),
  );
  return { wins, losses: done.length - wins, auc: r.auc, verdict: verdict(r, wins, done.length - wins) };
};
const iso = (t: number) => new Date(t).toISOString().slice(0, 10),
  minutes = (t: number) => `${iso(t)} 14:05`,
  us = (t: number) => {
    const d = new Date(t);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
  },
  words = (t: number) =>
    `${new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })} 3:05 PM`,
  serial = (t: number) => String(t / DAY + 25_569);
const one = (x: Lead, ...of: string[]) => of[Math.floor(x.r * of.length)]!;
const by = (x: Lead, won: string, lost: string, open: string) => ({ won, lost, open })[x.end];

type Shape = [name: string, head: string[], row: (x: Lead) => Row];
const READ: Shape[] = [
  [
    "HubSpot deals",
    ["Record ID", "Deal Stage", "Pipeline", "Lead Score", "Create Date", "Close Date"],
    (x) => [
      x.i,
      by(
        x,
        "Closed Won",
        "Closed Lost",
        one(x, "Appointment Scheduled", "Qualified To Buy", "Contract Sent"),
      ),
      "Sales Pipeline",
      x.score,
      minutes(x.born),
      minutes(x.ended),
    ],
  ],
  [
    "Salesforce opportunities",
    [
      "Opportunity ID",
      "Stage",
      "Probability (%)",
      "Lead Score",
      "Created Date",
      "Close Date",
      "Closed",
      "Won",
    ],
    (x) => [
      `006${x.i}`,
      by(x, "Closed Won", "Closed Lost", one(x, "Prospecting", "Negotiation/Review")),
      by(x, "100", "0", "50"),
      x.score,
      us(x.born),
      us(x.ended),
      x.end === "open" ? "FALSE" : "TRUE",
      x.end === "won" ? "TRUE" : "FALSE",
    ],
  ],
  [
    "Salesforce leads",
    ["Lead ID", "Lead Status", "Converted", "Lead Score", "Create Date", "Converted Date"],
    (x) => [
      `00Q${x.i}`,
      by(
        x,
        "Closed - Converted",
        "Closed - Not Converted",
        one(x, "Open - Not Contacted", "Working - Contacted"),
      ),
      x.end === "won" ? 1 : 0,
      x.score,
      us(x.born),
      x.end === "won" ? us(x.ended) : "",
    ],
  ],
  [
    "Salesforce flags",
    ["Lead Score", "Closed", "Won"],
    (x) => [x.score, x.end === "open" ? 0 : 1, x.end === "won" ? 1 : 0],
  ],
  [
    "Pipedrive",
    [
      "Deal - ID",
      "Deal - Status",
      "Person - Lead score",
      "Deal - Deal created",
      "Deal - Won time",
      "Deal - Lost time",
    ],
    (x) => [
      x.i,
      by(x, "Won", "Lost", "Open"),
      x.score,
      minutes(x.born),
      x.end === "won" ? minutes(x.ended) : "",
      x.end === "lost" ? minutes(x.ended) : "",
    ],
  ],
  [
    "Pipedrive, dates only",
    ["Deal - Won time", "Deal - Lost time", "Lead score", "Deal - Deal created"],
    (x) => [
      x.end === "won" ? minutes(x.ended) : "",
      x.end === "lost" ? minutes(x.ended) : "",
      x.score,
      minutes(x.born),
    ],
  ],
  [
    "a yes or no and a date lost",
    ["Lead Score", "Won", "Date lost"],
    (x) => [x.score, x.end === "won" ? "Yes" : "No", x.end === "lost" ? us(x.ended) : ""],
  ],
  ["ticks", ["Lead Score", "Won", "Lost"], (x) => [x.score, by(x, "x", "", ""), by(x, "", "x", "")]],
  [
    "won't buy",
    ["Score", "Status"],
    (x) => [x.score, by(x, "Won", one(x, "Won't buy", "Lost", "Won’t proceed"), "Open")],
  ],
  [
    "won by a competitor",
    ["Lead Score", "Outcome"],
    (x) => [x.score, by(x, "Won", one(x, "Lost - price", "Won by competitor"), "Open")],
  ],
  [
    "booked is not won",
    ["Lead Score", "Stage"],
    (x) => [x.score, by(x, "Won", "Lost", one(x, "New", "Booked", "Booked"))],
  ],
  [
    "a date won and a status",
    ["Lead Score", "Lead Status", "Became a Customer Date"],
    (x) => [x.score, by(x, "", "Rejected", one(x, "", "New", "In Progress")), by(x, us(x.ended), "", "")],
  ],
  [
    "dates with a time in words",
    ["Lead Score", "Outcome", "Create Date", "Close Date"],
    (x) => [x.score, by(x, "Won", "Lost", "Open"), words(x.born), x.end === "open" ? "" : words(x.ended)],
  ],
  [
    "dates as day numbers",
    ["Lead Score", "Outcome", "Create Date", "Close Date"],
    (x) => [x.score, by(x, "Won", "Lost", "Open"), serial(x.born), x.end === "open" ? "" : serial(x.ended)],
  ],
];
/** Nothing in these settles what became of some leads. */
const MAY_ASK: Shape[] = [
  [
    "a close date that is blank for open deals",
    ["Lead Score", "Won", "Created", "Closed Date"],
    (x) => [x.score, x.end === "won" ? "Yes" : "No", us(x.born), x.end === "open" ? "" : us(x.ended)],
  ],
  [
    "a close date that is still to come",
    ["Lead Score", "Won", "Close Date"],
    (x) => [
      x.score,
      x.end === "won" ? 1 : 0,
      us(x.end === "open" ? TODAY + (x.i % 200) * DAY + DAY : x.ended),
    ],
  ],
  [
    "a lost reason",
    ["Lead Score", "Won?", "Lost reason"],
    (x) => [
      x.score,
      x.end === "won" ? "Y" : "N",
      x.end === "lost" ? one(x, "Price", "Competitor", "Timing") : "",
    ],
  ],
  [
    "a stage in the team's own words",
    ["Lead Score", "Customer", "Stage"],
    (x) => [
      x.score,
      x.end === "won" ? "Yes" : "No",
      by(x, "Onboarded", "No response", one(x, "Call back", "Waiting on legal")),
    ],
  ],
];
const read = (leads: Lead[], [, head, row]: Shape): Report =>
  analyze(parseCsv(file([head, ...leads.map(row)])), { today: TODAY, resamples: 5 });

describe.each(Object.entries(WORLDS))("%s", (_, leads) => {
  const t = truth(leads);
  it.each(READ)("is read right from %s", (...shape) => {
    const r = read(leads, shape);
    expect(r.verdict.kind).toBe(t.verdict.kind);
    expect([r.wins, r.losses]).toEqual([t.wins, t.losses]);
    expect(r.result!.auc).toBeCloseTo(t.auc, 10);
  });
  it.each(MAY_ASK)("is never misjudged from a file with %s", (...shape) => {
    const r = read(leads, shape);
    if (r.verdict.kind === "unclear") expect(r.verdict.title).toBe("Which leads were lost?");
    else {
      expect(beatsCoin(r.verdict)).toBe(beatsCoin(t.verdict));
      expect(r.caveats.join()).toContain("If some of those leads are still open");
    }
  });
});

describe("losses that were never real prospects", () => {
  // The score spots bad fits very well. Among leads that were worked it knows nothing.
  const z = normals(21),
    r = rng(22),
    rows = Array.from({ length: 1500 }, () => {
      const u = r(),
        end = u < 0.2 ? "won" : u < 0.6 ? "worked" : "junk";
      return {
        end,
        s: Math.round(60 + 12 * z() - (end === "junk" ? 25 : 0)),
        better: Math.round(60 + 12 * z() + (end === "won" ? 12 : 0) - (end === "junk" ? 25 : 0)),
      };
    });
  const make = (lost: string, junk: string, pick: "s" | "better" = "s") =>
    analyze(
      parseCsv(
        file([
          ["Lead Score", "Lead Status"],
          ...rows.map((x): Row => [x[pick], x.end === "won" ? "Customer" : x.end === "junk" ? junk : lost]),
        ]),
      ),
      { resamples: 5 },
    );
  it("does not let them make a useless score look good", () => {
    const x = make("Lost", "Unqualified");
    expect(x.verdict.kind).toBe("fit-not-buyers");
    expect(x.verdict.title).toBe("It spots bad fits, not buyers");
    expect(x.result!.low).toBeLessThan(0.5);
    expect(x.verdict.detail).toMatch(
      /It only looks better, with \d\d in 100, when leads marked "Unqualified" count/,
    );
    expect(x.excluded).toContainEqual({
      reason: "marked as a bad fit, so never a real prospect",
      count: rows.filter((y) => y.end === "junk").length,
    });
  });
  it("knows the other words for them, and the ones the HubSpot pull writes", () => {
    for (const w of ["Junk", "Bad fit", "Spam", "Lost - unqualified", "Closed Lost - Not a fit"])
      expect(make("Lost", w).verdict.kind).toBe("fit-not-buyers");
  });
  it("says that buyers are untested when there is no other kind of loss", () => {
    const x = make("Disqualified", "Disqualified");
    expect(x.verdict.kind).toBe("buyers-untested");
    expect(x.verdict.detail).toContain('Every lost lead here is marked "Disqualified"');
    expect(x.verdict.detail).toContain("If your team also uses it for good prospects who said no");
  });
  it("keeps the verdict when it holds without them, and says what the figure would be", () => {
    const x = make("Lost", "Unqualified", "better");
    expect(beatsCoin(x.verdict)).toBe(true);
    expect(x.caveats.join()).toMatch(/Without them the score picks the winner \d\d times in 100/);
  });
  it("does not touch a score that fails either way", () => {
    const x = analyze(
      parseCsv(
        file([
          ["Lead Score", "Lead Status"],
          ...rows.map((y, i): Row => [
            (i * 37) % 101,
            y.end === "won" ? "Won" : y.end === "junk" ? "Junk" : "Lost",
          ]),
        ]),
      ),
      { resamples: 5 },
    );
    expect(x.verdict.kind).toBe("no-better");
  });
});

describe("scores that cannot all be read", () => {
  const r = rng(31);
  const rows = Array.from({ length: 1200 }, () => {
    const g = r(),
      level = g < 0.15 ? 4 : g < 0.4 ? 3 : g < 0.7 ? 2 : 1;
    return { level, won: r() < (level === 4 ? 0.6 : 0.2) };
  });
  const make = (cell: (level: number) => string | number) =>
    analyze(
      parseCsv(
        file([["Lead Score", "Outcome"], ...rows.map((x): Row => [cell(x.level), x.won ? "Won" : "Lost"])]),
      ),
      { resamples: 5 },
    );
  it.each(["Super hot", "Platinum", "Urgent"])('asks what "%s" means when it decides the answer', (top) => {
    const x = make((l) => ["", "Cold", "Warm", "Hot", top][l]!);
    expect(x.verdict).toMatchObject({ kind: "unclear", title: "Some scores could not be read" });
    expect(x.verdict.detail).toContain(`"${top}"`);
  });
  it.each([["90+"], [">90"], ["≥90"], ["> 90"]])("ranks %s above 90", (top) => {
    const x = make((l) => (l === 4 ? top : [0, 30, 60, 90][l]!));
    const plain = make((l) => [0, 30, 60, 90, 91][l]!);
    expect(x.result!.auc).toBe(plain.result!.auc);
  });
  it("reads real minus signs and amounts in brackets as negative", () => {
    const plain = make((l) => [0, -20, -10, 5, 30][l]!);
    expect(make((l) => ["", "−20", "−10", "5", "30"][l]!).result!.auc).toBe(plain.result!.auc);
    expect(make((l) => ["", "(20)", "(10)", "5", "30"][l]!).result!.auc).toBe(plain.result!.auc);
  });
  it("treats Not scored as no score, not as one it cannot read", () => {
    const x = make((l) => (l === 1 ? "Not scored" : l * 10));
    expect(x.excluded).toEqual([{ reason: "no score", count: rows.filter((y) => y.level === 1).length }]);
  });
  it("asks when shares and percentages are mixed and it matters", () => {
    const flat = analyze(
      parseCsv(
        file([
          ["Lead Score", "Outcome"],
          ...rows.map((x): Row => [x.won ? `0.${50 + x.level}` : `${40 + x.level}%`, x.won ? "Won" : "Lost"]),
        ]),
      ),
      { resamples: 5 },
    );
    expect(flat.verdict.title).toBe("The scores can be read two ways");
    expect(flat.verdict.detail).toMatch(/"0\.5\d" could mean 5\d(\.\d+)? or 0\.5\d/);
  });
});

describe("what is said beside the verdict", () => {
  const z = normals(41),
    r = rng(42);
  // The score works, except for one source. It misses the large deals.
  const rows = Array.from({ length: 3000 }, () => {
    const bad = r() < 0.4,
      won = r() < 0.3,
      large = r() < 0.1;
    return {
      won,
      source: bad ? "Paid Social" : r() < 0.5 ? "Referral" : "Event",
      s: Math.round(50 + 15 * (z() + (won && !bad && !large ? 1.4 : 0) - (won && large ? 1 : 0))),
      amount: large ? 90_000 : 1000,
    };
  });
  const x = analyze(
    parseCsv(
      file([
        ["Lead Score", "Deal Stage", "Lead Source", "Amount"],
        ...rows.map((y): Row => [y.s, y.won ? "Closed Won" : "Closed Lost", y.source, y.amount]),
      ]),
    ),
    { resamples: 50 },
  );
  it("puts a group that the score fails into the verdict", () => {
    expect(x.verdict.title).toBe("Yes, but not for every group");
    expect(x.verdict.detail).toMatch(/this "Lead Source": Paid Social \(\d\d in 100, likely \d\d to \d\d\)/);
    expect(x.exceptions).toEqual(["Paid Social"]);
  });
  it("says how much of the money the best-scored leads hold", () => {
    const top = [...rows].sort((a, b) => b.s - a.s).slice(0, 600),
      sum = (y: typeof rows) => y.reduce((n, v) => n + (v.won ? v.amount : 0), 0);
    expect(x.money!.column).toBe("Amount");
    expect(x.money!.share).toBeCloseTo(sum(top) / sum(rows), 1);
    expect(x.money!.low).toBeLessThan(x.money!.share);
    expect(x.money!.high).toBeGreaterThan(x.money!.share);
  });
  it("shows which values counted as won and as lost", () => {
    expect(x.counted.won).toEqual([{ value: "Closed Won", leads: x.wins }]);
    expect(x.counted.lost).toEqual([{ value: "Closed Lost", leads: x.losses }]);
  });
  it.each([
    ["the lead's own size", ["Annual Revenue", (y: (typeof rows)[number]) => y.amount]],
    [
      "more than one currency",
      ["Amount", (y: (typeof rows)[number]) => (y.amount > 1000 ? "€" : "$") + y.amount],
    ],
  ] as const)("does not take %s for money won", (_, [head, cell]) => {
    const other = analyze(
      parseCsv(
        file([
          ["Lead Score", "Outcome", head],
          ...rows.map((y): Row => [y.s, y.won ? "Won" : "Lost", cell(y)]),
        ]),
      ),
      { resamples: 5 },
    );
    expect(other.money).toBeNull();
  });
});
