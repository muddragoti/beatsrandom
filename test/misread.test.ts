// Each case here once produced a confident wrong answer. The tool must now read it correctly or say that it cannot tell.
import { describe, expect, it } from "vitest";
import {
  analyze,
  compareIndependent,
  EVERYONE_ELSE,
  parseCsv,
  segmentText,
  span,
  toMarkdown,
  type Report,
} from "../src/core/index.js";
import { rng } from "../src/core/math.js";
import { verdict } from "../src/core/verdict.js";
import { render, PLAIN } from "../src/cli/terminal.js";
import { file, normals, type Row } from "./helpers.js";

const read = (rows: Row[], delimiter = ","): Report =>
  analyze(parseCsv(file(rows, delimiter)), { resamples: 20 });
const DAY = 864e5;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const uk = (t: number) => iso(t).split("-").reverse().join("/");
/** Leads whose score is higher by `lift` standard deviations when won. */
function leads(n: number, lift: number, seed = 7, rate = 0.3) {
  const g = normals(seed),
    r = rng(seed + 1);
  return Array.from({ length: n }, () => {
    const won = r() < rate;
    return { won, z: g() + (won ? lift : 0), r };
  });
}

const NO_DATES =
  "This file has no dates. Where scores and win rates both rose over the years, a useless score looks good. Add the date each lead was created to rule that out.";

describe("number formats", () => {
  const data = leads(600, 1.2).map((x) => ({
    s: Math.max(1, Math.round(900 + x.z * 300)),
    o: x.won ? "Won" : "Lost",
  }));
  const as = (f: (s: number, i: number) => string, delimiter: string) =>
    read([["lead_score", "outcome"], ...data.map((d, i) => [f(d.s, i), d.o])], delimiter);
  const plain = as(String, ",");
  it.each([
    ["US thousands, comma file", (s: number) => s.toLocaleString("en-US"), ","],
    ["US thousands, tab file", (s: number) => s.toLocaleString("en-US"), "\t"],
    ["US thousands, semicolon file", (s: number) => s.toLocaleString("en-US"), ";"],
    ["German thousands, semicolon file", (s: number) => s.toLocaleString("de-DE"), ";"],
  ] as const)("%s ranks the same as plain numbers", (_, f, d) => {
    const r = as(f, d);
    expect(r.result!.auc).toBe(plain.result!.auc);
    expect(r.verdict.kind).toBe("strong");
  });
  it("reads German thousands and decimals in one column", () => {
    const r = as((s, i) => (i % 2 ? s : s + 0.5).toLocaleString("de-DE"), ";");
    expect(r.result!.auc).toBeCloseTo(plain.result!.auc, 2);
    expect(r.verdict.kind).toBe("strong");
  });
  it("gives no verdict when the format is a guess and the answer depends on it", () => {
    const r = as((s) => s.toLocaleString("de-DE"), ",");
    expect(r.verdict.kind).toBe("unclear");
    expect(r.result).toBeNull();
    expect(r.verdict.detail).toMatch(/could mean/);
  });
  it("reads values that are clear on their own, even when a column mixes formats", () => {
    const r = as((s, i) => (i % 2 ? `${Math.floor(s / 10)},5` : `${Math.floor(s / 10)}.25`), ";");
    expect(r.result!.auc).toBeCloseTo(plain.result!.auc, 2);
    expect(r.excluded).toEqual([]);
  });
  it("says which reading it used when both lead to the same verdict", () => {
    const r = read([["score", "outcome"], ...data.map((d, i): Row => [i === 0 ? "1.234" : d.s % 90, d.o])]);
    expect(r.verdict.kind).not.toBe("unclear");
    expect(r.warnings.join()).toContain("read two ways");
  });
  it("finds a leaking column written with decimal commas", () => {
    const g = rng(4);
    const r = read(
      [
        ["score", "outcome", "amount_paid"],
        ...data.map((d): Row => [
          Math.round(g() * 100),
          d.o,
          (d.o === "Won" ? 500 + g() * 400 : g() * 300).toFixed(2).replace(".", ","),
        ]),
      ],
      ";",
    );
    expect(r.leaks.map((l) => [l.column, l.level])).toEqual([["amount_paid", "leak"]]);
  });
});

describe("day-first dates", () => {
  const start = Date.UTC(2025, 0, 1);
  const rows = leads(1500, 0.7, 11).map((x, i) => {
    const c = start + Math.floor(i / 4) * DAY,
      w = c + (5 + Math.floor(x.r() * 40)) * DAY;
    return { x, c, w, paid: x.won || x.r() < 0.6 ? w + 5 * DAY : null };
  });
  const make = (d: (t: number) => string) =>
    read([
      ["lead_score", "outcome", "plan", "created_date", "close_date", "last_invoice_date"],
      ...rows.map((r): Row => [
        Math.round(50 + r.x.z * 15),
        r.x.won ? "Won" : "Lost",
        "abc"[(r.c / DAY) % 3]!,
        d(r.c),
        d(r.w),
        r.paid ? d(r.paid) : "",
      ]),
    ]);
  it("unlocks the same checks as ISO dates", () => {
    const a = make(iso),
      b = make(uk);
    expect(b.cohorts.map((c) => c.leads)).toEqual(a.cohorts.map((c) => c.leads));
    expect(b.cohorts.length).toBeGreaterThan(5);
    expect(b.leaks).toEqual(a.leaks);
    expect(b.leaks[0]).toMatchObject({ column: "last_invoice_date", level: "leak" });
    expect(b.maturity).toEqual(a.maturity);
  });
});

describe("which column is the outcome", () => {
  const data = leads(600, 1, 3);
  it("prefers won and lost words over a date that is sometimes blank", () => {
    const r = read([
      ["lead_score", "stage", "stage_changed_date"],
      ...data.map((x, i): Row => {
        const s = i % 3 === 0 ? "Solution review" : x.won ? "Closed Won" : "Closed Lost";
        return [
          Math.round(50 + x.z * 15),
          s,
          s === "Solution review" ? "" : iso(Date.UTC(2025, 2, 1 + (i % 9))),
        ];
      }),
    ]);
    expect(r.leads).toBe(400);
    expect(r.columns.outcome).toBe("stage");
    expect(r.warnings.join()).toContain('"Solution review" (200)');
  });
  it("does not take a bare status date for a win", () => {
    expect(() =>
      read([
        ["lead_score", "status_date"],
        ...data.map((x, i): Row => [Math.round(x.z * 9), i % 2 ? "2025-01-02" : ""]),
      ]),
    ).toThrow("No outcome column");
  });
  it("asks when two columns could be the outcome and give different answers", () => {
    const r = read([
      ["lead_score", "converted", "customer"],
      ...data.map((x, i): Row => [Math.round(50 + x.z * 15), x.won ? "yes" : "no", i % 3 ? "no" : "yes"]),
    ]);
    expect(r.verdict.kind).toBe("unclear");
    expect(r.verdict.detail).toContain('"converted"');
    expect(r.verdict.detail).toContain('"customer"');
  });
  it("asks when a status column and a yes or no column disagree", () => {
    const rows = (same: boolean) =>
      data.map((x, i): Row => [
        Math.round(50 + x.z * 15),
        x.won ? "Customer" : "Rejected",
        same ? (x.won ? "yes" : "no") : i % 3 ? "no" : "yes",
      ]);
    const differ = read([["lead_score", "status", "converted"], ...rows(false)]),
      agree = read([["lead_score", "status", "converted"], ...rows(true)]);
    expect(differ.verdict.kind).toBe("unclear");
    expect(agree.verdict.kind).toBe("strong");
    expect(agree.warnings.join()).toContain("leads to the same verdict");
  });
  it("does not count a customer who later left as a lost lead", () => {
    const r = read([
      ["lead_score", "status"],
      ...data.map((x, i): Row => [
        Math.round(50 + x.z * 15),
        x.won ? (i % 2 ? "Churned" : "Customer") : "Lost",
      ]),
    ]);
    expect(r.losses).toBe(data.filter((x) => !x.won).length);
    expect(r.warnings.join()).toContain('"Churned"');
  });
  it("says that blanks were counted as lost", () => {
    const r = read([
      ["lead_score", "won"],
      ...data.map((x): Row => [Math.round(50 + x.z * 15), x.won ? "yes" : ""]),
    ]);
    expect(r.caveats.join()).toMatch(/Blank .* counted as lost/);
  });
});

describe("scores changed after the sale", () => {
  it("does not advise working the list from the bottom when winners were cleared to zero", () => {
    const r = read([
      ["lead_score", "outcome"],
      ...leads(500, 0).map((x): Row => [x.won ? 0 : 20 + Math.round(x.r() * 70), x.won ? "Won" : "Lost"]),
    ]);
    expect(r.verdict.kind).toBe("too-bad");
    expect(r.verdict.detail).not.toContain("from the bottom");
  });
});

describe("the points table", () => {
  // Colour predicts wins early and the opposite late. The score never predicts anything.
  const n = rng(12);
  const drift = Array.from({ length: 2000 }, (_, i): Row => {
    const won = n() < 0.3,
      late = i >= 1400;
    return [
      Math.round(n() * 100),
      won ? "Won" : "Lost",
      iso(Date.UTC(2024, 0, 1) + Math.floor(i / 5) * DAY),
      n() < 0.75 ? (won !== late ? "red" : "blue") : n() < 0.5 ? "red" : "blue",
    ];
  });
  const head = ["lead_score", "outcome", "created_date", "colour"];
  it("never says keep it about a score that is no better than a coin", () => {
    const r = read([head, ...drift]),
      text = render(r, PLAIN);
    expect(r.verdict.kind).toBe("no-better");
    expect(r.challenger!.verdict).toBe("score-wins");
    expect(text).not.toContain("Keep it");
    expect(text.replace(/\s+/g, " ")).toContain("does not make your score good");
  });
  it("does not crown a score that changed after the sale", () => {
    const g = normals(8),
      r = read([
        head,
        ...Array.from({ length: 1500 }, (_, i): Row => {
          const won = i % 4 === 0;
          return [
            Math.round(50 + g() * 10 + (won ? 40 : 0)),
            won ? "Won" : "Lost",
            iso(Date.UTC(2024, 0, 1) + Math.floor(i / 5) * DAY),
            g() + (won ? 1 : 0) > 0.5 ? "red" : "blue",
          ];
        }),
      ]),
      text = render(r, PLAIN).replace(/\s+/g, " ");
    expect(r.verdict.kind).toBe("too-good");
    expect(r.challenger).not.toBeNull();
    expect(text).toContain("comparing the two is not fair");
    expect(text).not.toContain("Keep it");
  });
  it("keeps the split by date when one date is blank, and says who was left out", () => {
    const rows = drift.map((r, i) => (i === 700 ? [r[0]!, r[1]!, "", r[3]!] : r));
    const r = read([head, ...rows]);
    expect(r.challenger).toMatchObject({ split: "time", undated: 1 });
    expect(render(r, PLAIN).replace(/\s+/g, " ")).toContain("oldest");
  });
  it("says in the terminal and the report when the split was random", () => {
    const r = read([["lead_score", "outcome", "colour"], ...drift.map((x): Row => [x[0]!, x[1]!, x[3]!])]);
    expect(r.challenger!.split).toBe("random");
    expect(render(r, PLAIN).replace(/\s+/g, " ")).toContain("at random");
    expect(toMarkdown(r)).toContain("at random");
  });
});

describe("small files", () => {
  it.each([30, 35, 39, 45])("flags a perfect leak with %i wins and as many losses", (n) => {
    const r = read([
      ["score", "outcome", "contract_signed"],
      ...leads(2 * n, 0).map((x, i): Row => [
        Math.round(x.r() * 100),
        i % 2 ? "Won" : "Lost",
        i % 2 ? "yes" : "no",
      ]),
    ]);
    expect(r.leaks).toMatchObject([{ column: "contract_signed", level: "leak" }]);
  });
  it("still ignores noise", () => {
    let flagged = 0;
    for (let s = 0; s < 200; s++) {
      const n = rng(s + 40);
      flagged += read([
        ["score", "outcome", "a", "b", "c"],
        ...Array.from({ length: 60 }, (_, i): Row => [
          Math.round(n() * 1e4),
          i % 2 ? "Won" : "Lost",
          n() < 0.5 ? "x" : "y",
          "pqrs"[Math.floor(n() * 4)]!,
          Math.round(n() * 1e4),
        ]),
      ]).leaks.length;
    }
    expect(flagged).toBeLessThanOrEqual(2);
  });
});

describe("groups", () => {
  it("claims nothing about groups too small to compare", () => {
    const g = normals(2);
    const r = read([
      ["lead_score", "outcome", "region"],
      ...Array.from({ length: 400 }, (_, i): Row => [
        Math.round(50 + g() * 12 + (i % 8 ? 0 : 10)),
        i % 8 ? "Lost" : "Won",
        "ABCDEFGHIJ"[Math.floor(i / 8) % 10]!,
      ]),
    ]);
    expect(r.segments.every((s) => s.adjustedP === null)).toBe(true);
    expect(segmentText(r)).toMatch(/too few/i);
    expect(segmentText(r)).not.toContain("luck");
  });
});

describe("broken and repeated rows", () => {
  const data = leads(1000, 0.9, 21);
  const row = (x: (typeof data)[number], name: string) =>
    `${name},${Math.round(50 + x.z * 15)},${x.won ? "Won" : "Lost"}`;
  it.each([
    ["no later quotes", (i: number) => `Acme ${i}`],
    ["quoted names after it", (i: number) => `"Acme ${i}"`],
  ])("stops at a quote that is never closed: %s", (_, name) => {
    const text =
      "company,lead_score,outcome\n" +
      data.map((x, i) => row(x, i === 299 ? '"Bob the builder' : name(i))).join("\n");
    expect(() => parseCsv(text)).toThrow(/line 301/);
  });
  const few = leads(130, 0.9, 30, 0.12).map(
    (x, i) => [`p${i}@x.invalid`, Math.round(50 + x.z * 15), x.won ? "Won" : "Lost"] as Row,
  );
  const head = ["email", "lead_score", "outcome"];
  it("counts exact copies of a row once", () => {
    const once = read([head, ...few]),
      four = read([head, ...few, ...few, ...few, ...few]);
    expect(once.verdict.kind).toBe("not-enough-data");
    expect(four.verdict.kind).toBe("not-enough-data");
    expect(four.leads).toBe(130);
    expect(four.excluded).toContainEqual({ reason: "an exact copy of another row", count: 390 });
  });
  it("gives no verdict when it rests on the same leads listed again", () => {
    const again = [0, 1, 2, 3].flatMap((k) => few.map((r): Row => [r[0]!, Number(r[1]) + (k % 2), r[2]!]));
    const r = read([head, ...again.map((x, i): Row => [...x, i])].map((x, i) => (i ? x : [...head, "row"])));
    expect(r.verdict.kind).toBe("unclear");
    expect(r.verdict.detail).toContain('"email"');
  });
  it("leaves equal rows alone when nothing identifies a lead", () => {
    const r = read([
      ["lead_score", "outcome"],
      ...data.map((x): Row => [Math.max(1, Math.min(5, Math.round(3 + x.z))), x.won ? "Won" : "Lost"]),
    ]);
    expect(r.leads).toBe(1000);
  });
});

describe("leads too new to judge", () => {
  // Scores drift upwards over time, wins take 30 to 90 days, and anything not yet won is marked "No".
  const r = rng(2);
  const rows = Array.from({ length: 3000 }, (): Row => {
    const born = r() * 198,
      drift = (born / 198) * 40,
      s = Math.round(20 + drift + r() * 40),
      wins = r() < 0.1 + 0.5 * ((s - 20 - drift) / 40),
      at = born + 30 + r() * 60;
    const won = wins && at < 200;
    return [
      iso(Date.UTC(2026, 0, 1) + born * DAY),
      s,
      won ? "Yes" : "No",
      won ? iso(Date.UTC(2026, 0, 1) + at * DAY) : "",
    ];
  });
  const report = read([["created_date", "score", "won", "won_date"], ...rows]);
  it("leads with the settled leads and says what was left out", () => {
    expect(report.verdict.kind).toBe("useful");
    expect(report.result!.auc).toBeGreaterThan(0.64);
    expect(report.maturity).toMatchObject({ setAside: true });
    expect(report.excluded.find((e) => e.reason.includes("too new"))!.count).toBeGreaterThan(1000);
    expect(report.leads + report.excluded.reduce((a, e) => a + e.count, 0)).toBe(report.rowsRead);
    expect(render(report, PLAIN).replace(/\s+/g, " ")).toMatch(/With them it would have been 50 in 100/);
  });
  it("still explains itself when too few settled leads remain", () => {
    const few = read([["created_date", "score", "won", "won_date"], ...rows.filter((_, i) => i % 30 === 0)]);
    expect(few.verdict.kind).toBe("not-enough-data");
    expect(few.maturity!.setAside).toBe(true);
    for (const text of [render(few, PLAIN).replace(/\s+/g, " "), toMarkdown(few)]) {
      expect(text).toContain("left out of this report");
      expect(text).not.toContain("in 100.");
    }
  });
  it("never tests the points table on them", () => {
    expect(
      report.challenger === null ||
        report.challenger.trainLeads + report.challenger.testLeads <= report.leads,
    ).toBe(true);
  });
});

describe("ranges that round to one number", () => {
  it.each([
    [0.996, 0.999, "99 or more"],
    [0.001, 0.004, "1 or less"],
    [0.742, 0.744, "74.2 to 74.4"],
    [0.74201, 0.74202, "very close to 74.2"],
    [0.71, 0.77, "71 to 77"],
    [0.984, 1, "98 to 100"],
  ])("%f to %f reads as %s", (low, high, text) => {
    expect(span(low, high)).toBe(text);
  });
  it("never prints the same number twice", () => {
    const r = read([
      ["lead_score", "outcome"],
      ...leads(3000, 3.4, 9).map((x): Row => [(50 + x.z * 10).toFixed(3), x.won ? "Won" : "Lost"]),
    ]);
    for (const t of [render(r, PLAIN), toMarkdown(r)])
      for (const m of t.matchAll(/(\d[\d.,]*) to (\d[\d.,]*)/g)) expect(m[1], m[0]).not.toBe(m[2]);
  });
});

describe("which column is the outcome, in exports from sales systems", () => {
  const data = leads(900, 1.2, 31),
    score = (x: (typeof data)[number]) => Math.round(50 + x.z * 15),
    odd = rng(32);
  const status = data.map((x, i) =>
    i % 5 === 0 ? "Working - Contacted" : x.won ? "Closed - Converted" : "Closed - Not Converted",
  );
  it("reads Salesforce's lead statuses, and never an unrelated yes or no", () => {
    const r = read([
      ["Lead ID", "Lead Score", "Lead Status", "Do Not Call"],
      ...data.map((x, i): Row => [`00Q${i}`, score(x), status[i]!, odd() < 0.25 ? 1 : 0]),
    ]);
    expect(r.columns.outcome).toBe("Lead Status");
    expect(r.verdict.kind).toBe("strong");
    expect(r.leads).toBe(720);
    expect(r.warnings).toEqual([NO_DATES]);
  });
  it.each([
    ["Do Not Call", "1", "0"],
    ["Email Opt Out", "yes", "no"],
    ["Delivery", "success", "failure"],
    ["Invoice", "paid", ""],
  ])("asks when only an unrelated column is left: %s", (name, a, b) => {
    expect(() => read([["Lead Score", name], ...data.map((x, i): Row => [score(x), i % 3 ? a : b])])).toThrow(
      "No outcome column",
    );
  });
  it.each(["Win", "Win?", "Win/Loss", "Sold", "Bought", "Sale"])("takes a yes or no called %s", (name) => {
    const r = read([["Lead Score", name], ...data.map((x): Row => [score(x), x.won ? "Yes" : "No"])]);
    expect(r.columns.outcome).toBe(name);
    expect(r.verdict.kind).toBe("strong");
  });
  it.each([
    "Signed",
    "Booked",
    "Success",
    "Enrolled",
    "Subscribed to Newsletter",
    "Meeting Booked",
    "Demo Booked",
    "Contract Signed",
  ])("asks before it uses a yes or no called %s, and takes yes for an answer", (name) => {
    const text = file([["Lead Score", name], ...data.map((x): Row => [score(x), x.won ? "Yes" : "No"])]),
      r = analyze(parseCsv(text), { resamples: 5 });
    expect(r.verdict).toMatchObject({ kind: "unclear", title: "Which column says who was won?" });
    expect(r.verdict.detail).toContain(name);
    expect(r.result).toBeNull();
    expect(analyze(parseCsv(text), { mapping: { outcome: 1 }, resamples: 5 }).verdict.kind).toBe("strong");
  });
  it("asks about a yes or no called Closed, which can mean won or only finished", () => {
    expect(() =>
      read([["Lead Score", "Closed"], ...data.map((x): Row => [score(x), x.won ? "Yes" : "No"])]),
    ).toThrow("No outcome column");
  });
  it("does not take what a lead was before for how it ended", () => {
    const r = read([
      ["Lead Score", "Existing Customer", "Sold"],
      ...data.map((x): Row => [score(x), odd() < 0.3 ? "Yes" : "No", x.won ? "Yes" : "No"]),
    ]);
    expect(r.columns.outcome).toBe("Sold");
    expect(r.verdict.kind).toBe("strong");
  });
  it("finds the score when the oldest leads have none", () => {
    const r = read([
      ["Credit Rating", "Lead Score", "Outcome"],
      ...Array.from({ length: 2100 }, (_, i): Row => [i % 97, "", i % 3 ? "Lost" : "Won"]),
      ...data.map((x): Row => [Math.round(odd() * 97), score(x), x.won ? "Won" : "Lost"]),
    ]);
    expect(r.columns.score).toBe("Lead Score");
    expect(r.verdict.kind).toBe("strong");
  });
  it("takes a column of won and lost words whatever its name", () => {
    expect(
      read([["Lead Score", "Disposition"], ...data.map((x): Row => [score(x), x.won ? "Won" : "Lost"])])
        .columns.outcome,
    ).toBe("Disposition");
  });
  it("checks every column that could be the outcome, not only the second", () => {
    const r = read([
      ["Lead Score", "Status", "Converted", "Customer"],
      ...data.map((x): Row => [
        score(x),
        x.won ? "Won" : "Lost",
        x.won ? "yes" : "no",
        odd() < 0.3 ? "yes" : "no",
      ]),
    ]);
    expect(r.verdict.kind).toBe("unclear");
    expect(r.verdict.detail).toContain('"Customer"');
  });
  it("asks both questions when the score and the outcome are both in doubt", () => {
    const r = read([
      ["Score", "Credit Rating", "Status", "Customer"],
      ...data.map((x): Row => [
        score(x),
        Math.round(odd() * 500),
        x.won ? "Won" : "Lost",
        odd() < 0.3 ? "yes" : "no",
      ]),
    ]);
    expect(r.verdict.detail).toMatch(/Choose the outcome column.*Choose the score column/);
  });
});

describe("open deals behind a plain no", () => {
  // Open deals score as high as won ones. Counted as lost, they hide how good the score is.
  const g = normals(41),
    n = rng(42);
  const deals = Array.from({ length: 1500 }, () => {
    const open = n() < 0.45,
      won = !open && n() < 0.35;
    return { open, won, s: Math.round(50 + (open || won ? 14 : 0) + g() * 15) };
  });
  const make = (head: string[], cells: (d: (typeof deals)[number]) => Row) =>
    read([["Lead Score", ...head], ...deals.map((d): Row => [d.s, ...cells(d)])]);
  const truth = read([
    ["Lead Score", "Outcome"],
    ...deals.filter((d) => !d.open).map((d): Row => [d.s, d.won ? "Won" : "Lost"]),
  ]);
  const open = deals.filter((d) => d.open).length,
    bit = (x: boolean) => (x ? 1 : 0);
  it.each([
    [
      "Closed and Won",
      ["Closed", "Won"],
      (d: (typeof deals)[number]): Row => [bit(!d.open), bit(d.won)],
      "Closed",
    ],
    [
      "Is Closed, and a blank for not won",
      ["IsClosed", "IsWon"],
      (d: (typeof deals)[number]): Row => [String(!d.open), d.won ? "true" : ""],
      "IsClosed",
    ],
    [
      "Is Closed Lost and Is Closed Won",
      ["Is Closed Lost", "Is Closed Won"],
      (d: (typeof deals)[number]): Row => [String(!d.open && !d.won), String(d.won)],
      "Is Closed Lost",
    ],
    [
      "a status that is only open or closed",
      ["Status", "Won"],
      (d: (typeof deals)[number]): Row => [d.open ? "Open" : "Closed", d.won ? "Yes" : "No"],
      "Status",
    ],
    [
      "a status with no word for won",
      ["Lead Status", "Converted"],
      (d: (typeof deals)[number]): Row => [
        d.open ? "Connected" : d.won ? "Moved to sales" : "Unqualified",
        d.won ? "Yes" : "No",
      ],
      "Lead Status",
    ],
  ])("leaves them out: %s", (_, head, cells, by) => {
    const r = make(head, cells);
    expect(r.excluded).toEqual([{ reason: `still open, going by "${by}"`, count: open }]);
    expect(r.result!.auc).toBe(truth.result!.auc);
    expect(r.warnings.join()).not.toContain("counted as lost");
  });
  it("reads deal stages that carry the name of their pipeline", () => {
    const r = make(["Deal Stage", "Is Closed Won"], (d) => [
      `${d.open ? "Qualified to buy" : d.won ? "Closed won" : "Closed lost"} (Sales Pipeline)`,
      String(d.won),
    ]);
    expect(r.columns.outcome).toBe("Deal Stage");
    expect(r.result!.auc).toBe(truth.result!.auc);
    expect(r.losses).toBe(truth.losses);
  });
  it("still leaves them out when a person picks the yes or no column", () => {
    const text = file([
      ["Lead Score", "Deal Stage", "Is Closed Won"],
      ...deals.map((d): Row => [
        d.s,
        d.open ? "Proposal" : d.won ? "Closed won" : "Closed lost",
        String(d.won),
      ]),
    ]);
    expect(
      analyze(parseCsv(text), {
        mapping: { outcome: 2, won: ["true"], lost: ["false"], filledMeansWon: false },
        resamples: 5,
      }).losses,
    ).toBe(truth.losses);
  });
  it("names a status it does not know instead of quietly calling it open", () => {
    const r = make(["Lead Status", "Converted"], (d) => [
      d.open ? "Working" : d.won ? "Converted" : d.s % 3 ? "Unqualified" : "Ghosted",
      d.won ? "Yes" : "No",
    ]);
    expect(r.columns.outcome).toBe("Lead Status");
    expect(r.warnings.join()).toContain('"Ghosted"');
    const y = make(["Lead Status", "Won"], (d) => [
      d.open ? "Working" : d.won ? "Handed over" : d.s % 3 ? "Unqualified" : "Ghosted",
      d.won ? "Yes" : "No",
    ]);
    expect(y.columns.outcome).toBe("Won");
    expect(y.warnings.join()).toMatch(/Counted as neither won nor lost: .*"Ghosted"/);
  });
  // "Unqualified" is a word for lost, but this column says who was qualified, not how it ended.
  it.each([
    ["qualified or not", (d: (typeof deals)[number]) => (d.s % 4 ? "Qualified" : "Unqualified")],
    ["mostly blank", (d: (typeof deals)[number]) => (d.s % 4 || d.won ? "" : "Unqualified")],
  ])("does not go by a status that wins and losses share: %s", (_, status) => {
    const r = make(["Lead Status", "Won"], (d) => [status(d), d.won ? "Yes" : "No"]);
    expect(r.leads).toBe(1500);
    expect(r.excluded).toEqual([]);
    expect(r.caveats.join()).toContain('Every "No" in "Won" was counted as lost');
  });
  it("goes on to the next status when the first does not say how deals end", () => {
    const text = file([
      ["Lead Score", "Lead Status", "Deal Stage", "Is Closed Won"],
      ...deals.map((d): Row => [
        d.s,
        d.s % 4 ? "Qualified" : "Unqualified",
        d.open ? "Proposal" : d.won ? "Closed won" : "Closed lost",
        String(d.won),
      ]),
    ]);
    const r = analyze(parseCsv(text), {
      mapping: { outcome: 3, won: ["true"], lost: ["false"], filledMeansWon: false },
      resamples: 5,
    });
    expect(r.excluded).toEqual([{ reason: 'still open, going by "Deal Stage"', count: open }]);
    expect(r.losses).toBe(truth.losses);
  });
  it("leaves a no alone when the column has its own word for open", () => {
    const r = make(["Lead Status", "Won"], (d) => [
      d.open ? "Working" : d.won ? "Handed over" : d.s % 4 ? "Unqualified" : "Lost touch",
      d.open ? "Open" : d.won ? "Yes" : "No",
    ]);
    expect(r.losses).toBe(truth.losses);
  });
  it("only takes a Closed column that says yes or no", () => {
    expect(make(["Closed", "Won"], (d) => [d.s % 2 ? "Early" : "Late", d.won ? "Yes" : "No"]).leads).toBe(
      1500,
    );
  });
  it("does not take an unrelated status for the deal's", () => {
    expect(
      make(["Email Status", "Won"], (d) => [d.s % 2 ? "Delivered" : "Rejected", d.won ? "Yes" : "No"]).leads,
    ).toBe(1500);
  });
  it("warns when nothing in the file can tell", () => {
    expect(make(["Won"], (d) => [d.won ? "Yes" : "No"]).caveats.join()).toContain(
      'Every "No" in "Won" was counted as lost. If some of those leads are still open',
    );
    expect(make(["Won"], (d) => [d.open ? "Open" : d.won ? "Yes" : "No"])).toMatchObject({
      warnings: [NO_DATES],
      caveats: [],
    });
  });
});

describe("dates", () => {
  // As in "leads too new to judge": without the check the answer is a coin flip.
  const start = Date.UTC(2025, 0, 1),
    r = rng(2);
  const rows = Array.from({ length: 3000 }, () => {
    const born = r() * 198,
      drift = (born / 198) * 40,
      s = Math.round(20 + drift + r() * 40),
      wins = r() < 0.1 + 0.5 * ((s - 20 - drift) / 40),
      at = born + 30 + r() * 60;
    return { s, born: start + born * DAY, won: wins && at < 200 ? start + at * DAY : null };
  });
  const today = Date.UTC(2025, 6, 20);
  const make = (head: string[], cells: (x: (typeof rows)[number], i: number) => string[], options = {}) =>
    analyze(
      parseCsv(
        file([
          ["Lead Score", "Outcome", ...head],
          ...rows.map((x, i): Row => [x.s, x.won ? "Won" : "Lost", ...cells(x, i)]),
        ]),
      ),
      { resamples: 5, today, ...options },
    );
  const plain = make(["Create Date", "Close Date"], (x) => [iso(x.born), x.won ? iso(x.won) : ""]);
  it("sets the newest leads aside to begin with", () => {
    expect(plain.verdict.kind).toBe("useful");
    expect(plain.maturity!.setAside).toBe(true);
  });
  it.each([
    [
      "every lost deal has an expected close date",
      (x: (typeof rows)[number]) => iso(x.won ?? x.born + 90 * DAY),
    ],
    [
      "one lost deal has a close date years away",
      (x: (typeof rows)[number], i: number) =>
        x.won ? iso(x.won) : i === rows.findIndex((y) => !y.won) ? "2031-12-31" : "",
    ],
  ])("keeps doing so when %s", (_, close) => {
    const y = make(["Create Date", "Close Date"], (x, i) => [iso(x.born), close(x, i)]);
    expect(y.maturity).toEqual(plain.maturity);
    expect(y.result).toEqual(plain.result);
  });
  it("ignores dates after the day it is told, the same way every time", () => {
    const typo = (x: (typeof rows)[number], i: number) => [
      i === 5 ? "2062-01-01" : iso(x.born),
      x.won ? iso(x.won) : "",
    ];
    const y = make(["Create Date", "Close Date"], typo);
    expect(y.maturity!.setAside).toBe(true);
    expect(y.maturity!.p90Days).toBeCloseTo(plain.maturity!.p90Days, 0);
    expect(
      make(["Create Date", "Close Date"], typo, { today: Date.UTC(2070, 0, 1) }).maturity!.immatureLeads,
    ).toBe(1); // by then the date is believed, and only that lead looks new
  });
  it("takes the created and the close date, whatever other dates come first", () => {
    const y = make(
      [
        "Last Activity Date",
        "First Conversion Date",
        "Expected Close Date",
        "Date",
        "Create Date",
        "Converted Date",
        "Close Date",
      ],
      (x) => {
        const close = x.won ? iso(x.won) : "";
        return [
          iso(start + 199 * DAY),
          iso(x.born),
          iso(start + 300 * DAY),
          iso(start),
          iso(x.born),
          close && iso(x.born),
          close,
        ];
      },
    );
    expect(y.columns).toMatchObject({ created: "Create Date", closed: "Close Date" });
    expect(y.result).toEqual(plain.result);
  });
  it.each([
    ["Create Date", "Won/Lost Date"],
    ["Create Date", "Date Won/Lost"],
    ["Submission Date", "Close Date"],
    ["Entry Date", "Close Date"],
    ["Date Opened", "Close Date"],
    ["Became a Lead Date", "Became a Customer Date"],
    ["Enquiry Date", "Date Won"],
    ["Received", "Closed"],
    ["Timestamp", "Date Signed"],
    ["Added On", "Converted Date"],
    ["Registered", "Won"],
  ])("knows %s and %s", (born, won) => {
    const y = make([born, won], (x) => [iso(x.born), x.won ? iso(x.won) : ""]);
    expect(y.columns).toMatchObject({ created: born, closed: won });
    expect(y.result).toEqual(plain.result);
  });
  it.each(["Est. Close Date", "Projected Close Date", "Expected Close Date", "Date Lost"])(
    "does not take %s for the day a deal closed",
    (name) => {
      const y = make(["Create Date", name, "Actual Close Date"], (x) => [
        iso(x.born),
        iso(x.born + 90 * DAY),
        x.won ? iso(x.won) : "",
      ]);
      expect(y.columns.closed).toBe("Actual Close Date");
      expect(y.result).toEqual(plain.result);
      expect(
        make(["Create Date", name], (x) => [iso(x.born), iso(x.born + 90 * DAY)]).columns.closed,
      ).toBeNull();
    },
  );
  it.each(["Payment Received Date", "Proposal Submitted Date", "Added to CRM", "First Conversion Date"])(
    "does not take %s for the day a lead arrived",
    (name) => {
      const y = make([name, "Lead Date", "Close Date"], (x) => [
        iso(x.born + 80 * DAY),
        iso(x.born),
        x.won ? iso(x.won) : "",
      ]);
      expect(y.columns.created).toBe("Lead Date");
      expect(y.result).toEqual(plain.result);
      expect(
        make([name, "Close Date"], (x) => [iso(x.born + 80 * DAY), x.won ? iso(x.won) : ""]).columns.created,
      ).toBeNull();
    },
  );
  it("says so when it knows only one of the two dates", () => {
    expect(make(["Create Date"], (x) => [iso(x.born)]).warnings.join()).toContain(
      "No column was recognised as saying when they were won",
    );
    expect(make(["Close Date"], (x) => [x.won ? iso(x.won) : ""]).warnings.join()).toContain(
      "No column was recognised as saying when leads were created",
    );
    expect(plain.warnings.join()).not.toContain("recognised");
    expect(make([], () => []).warnings.join()).not.toContain("recognised");
  });
  it("does not believe a win dated after today", () => {
    const y = make(["Create Date", "Close Date"], (x, i) => [
      iso(x.born),
      x.won ? (i % 4 ? iso(x.won) : "2062-01-01") : "",
    ]);
    expect(y.maturity!.p90Days).toBeLessThan(120);
    expect(y.maturity!.setAside).toBe(true);
  });
  it("leaves the date out when only an unrelated one is there", () => {
    expect(
      make(["Last Submitted Date", "Expected Close Date"], () => ["2025-01-02", "2025-01-03"]).columns,
    ).toMatchObject({ created: null, closed: null });
  });
  it("names the columns it used in the terminal and the report", () => {
    const said =
      'Read "Lead Score" as the score, "Outcome" as the outcome, "Create Date" as the date created and "Close Date" as the date won or lost.';
    expect(render(plain, PLAIN).replace(/\s+/g, " ")).toContain(said);
    expect(toMarkdown(plain)).toContain(said);
  });
  it("shows results over time in the terminal and the report", () => {
    expect(plain.cohorts.length).toBeGreaterThan(2);
    for (const text of [render(plain, PLAIN), toMarkdown(plain)]) {
      expect(text).toContain("Over time");
      for (const c of plain.cohorts) expect(text).toContain(c.label);
    }
  });
});

describe("two columns that could be the score", () => {
  const data = leads(800, 1.2, 51),
    n = rng(52);
  const make = (
    other: (x: (typeof data)[number]) => number | string,
    options = {},
    name = "Lead Score",
    second = "Credit Rating",
  ) =>
    analyze(
      parseCsv(
        file([
          [second, name, "Outcome"],
          ...data.map((x): Row => [other(x), Math.round(50 + x.z * 15), x.won ? "Won" : "Lost"]),
        ]),
      ),
      { resamples: 5, ...options },
    );
  it.each([
    ["Score", "Credit Rating"],
    ["Lead Score", "Old Lead Score"],
  ])("asks when they give different answers: %s and %s", (name, second) => {
    const r = make(() => Math.round(300 + n() * 500), {}, name, second);
    expect(r.verdict).toMatchObject({ kind: "unclear", title: "Which column is your lead score?" });
    expect(r.result).toBeNull();
    expect(r.verdict.detail).toContain(name);
    expect(r.verdict.detail).toContain(second);
  });
  it("goes by the name when only one is called lead score, and says what the other would do", () => {
    const r = make(() => Math.round(300 + n() * 500));
    expect(r.columns.score).toBe("Lead Score");
    expect(r.verdict.kind).toBe("strong");
    expect(r.warnings.join()).toContain('"Credit Rating" would give a different answer');
  });
  it("is not troubled by a score that few leads have", () => {
    let i = 0;
    const r = make(() => (i++ % 40 ? "" : Math.round(n() * 10)), {}, "Score", "NPS Score");
    expect(r.verdict.kind).toBe("strong");
    expect(r.warnings.join()).not.toContain("NPS");
  });
  it("says so when both lead to the same verdict, and uses the one called lead score", () => {
    const r = make((x) => Math.round(500 + x.z * 90));
    expect(r.columns.score).toBe("Lead Score");
    expect(r.warnings.join()).toContain('could each be the lead score. "Lead Score" was used');
  });
  it("does not ask again once a person has chosen", () => {
    const r = make(() => Math.round(n() * 500), { mapping: { score: 0 } });
    expect(r.columns.score).toBe("Credit Rating");
    expect(r.verdict.kind).not.toBe("unclear");
  });
});

describe("many groups", () => {
  const make = (size: (k: number) => number, lift: (k: number) => number, groups: number) => {
    const g = normals(9),
      n = rng(10),
      rows: Row[] = [];
    for (let k = 0; k < groups; k++)
      for (let i = 0; i < size(k); i++) {
        const won = n() < 0.3;
        rows.push([Math.round(50 + g() * 15 + (won ? lift(k) : 0)), won ? "Won" : "Lost", `Source ${k + 1}`]);
      }
    return read([["Lead Score", "Outcome", "Lead Source"], ...rows]);
  };
  it("compares every group that is large enough, not only the twelve largest", () => {
    const r = make(
      (k) => (k === 15 ? 150 : 200),
      (k) => (k === 15 ? -20 : 15),
      16,
    );
    expect(r.segments).toHaveLength(16);
    expect(r.segmentsLeftOut).toBe(0);
    expect(r.segments.filter((s) => s.flagged).map((s) => s.name)).toEqual(["Source 16"]);
  });
  it("counts the groups it leaves out", () => {
    const r = make(
      (k) => (k < 14 ? 100 : 5),
      () => 15,
      20,
    );
    expect(r.segments).toHaveLength(14);
    expect(r.segmentsLeftOut).toBe(6);
    for (const text of [segmentText(r), render(r, PLAIN).replace(/\s+/g, " "), toMarkdown(r)])
      expect(text).toContain("6 more groups are neither compared nor listed.");
  });
  it("runs one test, not two, when there are only two groups", () => {
    const r = make(
        () => 400,
        (k) => (k ? 15 : 5),
        2,
      ),
      [a, b] = r.segments;
    expect(a!.adjustedP).toBeCloseTo(b!.adjustedP!, 12);
    expect(a!.adjustedP).toBeCloseTo(compareIndependent(a!.result!, b!.result!), 12);
  });
  it("treats NA as a region, and as a blank among numbers and dates", () => {
    const n = rng(3),
      rows = leads(600, 1, 61).map((x, i): Row => [
        i % 10 ? Math.round(50 + x.z * 15) : "NA",
        x.won ? "Won" : "Lost",
        ["NA", "EMEA", "APAC"][Math.floor(n() * 3)]!,
        i % 4 ? "2025-03-01" : "NA",
        i % 2 ? "NA" : i,
      ]);
    const r = read([["Lead Score", "Outcome", "Region", "Create Date", "Visits"], ...rows]);
    expect(r.segments.map((s) => s.name).sort()).toEqual(["APAC", "EMEA", "NA"]);
    expect(r.excluded).toEqual([{ reason: "no score", count: 60 }]);
    expect(r.columns.created).toBe("Create Date");
  });
});

describe("a quote mark left open", () => {
  const rows = (last: string) =>
    "company,lead_score,outcome\n" +
    leads(500, 0.9, 71)
      .map(
        (x, i) =>
          `${i === 50 ? '"Bob the builder' : i === 400 ? last : `Acme ${i}`},${Math.round(50 + x.z * 15)},${x.won ? "Won" : "Lost"}`,
      )
      .join("\n");
  it.each([['Steel 5" pipe'], ['Monitor 24"'], ['Steel 5"pipe']])(
    "is caught when %s closes it hundreds of rows later",
    (last) => {
      expect(() => parseCsv(rows(last))).toThrow(/line 52/);
    },
  );
  it("leaves real notes with line breaks alone", () => {
    const note = '"Called, no answer\nTry again, Monday\r\nAsked for ""5 seats"", then more\n\nThanks"';
    expect(parseCsv(`note,lead_score,outcome\n${note} ,5,Won\n${note},6,Lost`).rows.map((r) => r[1])).toEqual(
      ["5", "6"],
    );
  });
});

describe("scores that are not percentages", () => {
  const n = rng(81),
    make = (header: string, cell: (k: number) => string | number, of: number) =>
      read([
        [header, "Outcome"],
        ...Array.from({ length: 900 }, (): Row => {
          const k = 1 + Math.floor(n() * of);
          return [cell(k), n() < k / of / 2 ? "Won" : "Lost"];
        }),
      ]).calibration;
  it.each([
    ["words", (k: number) => ["Low", "Medium", "High"][k - 1]!, 3],
    ["1 to 10", (k: number) => k, 10],
    ["grades", (k: number) => ["C", "B", "A", "A+"][k - 1]!, 4],
  ])("does not compare %s with a win rate", (_, cell, of) => {
    expect(make("Likelihood to close", cell, of)).toBeNull();
  });
  it("still does for a chance out of 100, with or without the sign", () => {
    expect(make("Likelihood to close", (k) => k, 100)).not.toBeNull();
    const small = make("score", (k) => `${k / 100}%`, 90)!;
    expect(small.at(-1)!.predicted).toBeLessThan(0.01);
  });
});

it("reads a narrow space as a thousands mark", () => {
  const data = leads(600, 1, 91).map((x) => ({ s: Math.round(1000 + x.z * 200), o: x.won ? "Won" : "Lost" }));
  const as = (mark: string) =>
    read([
      ["lead_score", "outcome"],
      ...data.map((d): Row => [
        d.s >= 1000 ? `${Math.floor(d.s / 1000)}${mark}${String(d.s % 1000).padStart(3, "0")}` : d.s,
        d.o,
      ]),
    ]).result!.auc;
  for (const mark of ["\u202f", "\u2009", "\u00a0", " "]) expect(as(mark)).toBe(as(""));
});

describe("a yes or no beside the real outcome", () => {
  // The score follows the yes or no closely. It says nothing about who became a customer.
  const g = normals(61),
    n = rng(62);
  const rows = Array.from({ length: 1500 }, (_, i) => {
    const yes = n() < 0.35,
      u = n();
    return {
      i,
      yes,
      s: Math.round(50 + g() * 15 + (yes ? 15 : 0)),
      end: u < 0.2 ? "won" : u < 0.7 ? "lost" : "open",
    };
  });
  const make = (name: string, yes: string, no: string, other: string, end: Record<string, string>) =>
    read([["Lead Score", name, other], ...rows.map((x): Row => [x.s, x.yes ? yes : no, end[x.end]!])]);
  const stages = { won: "Closed Won", lost: "Closed Lost", open: "Negotiation" };
  it.each([
    ["Target Account", "true", "false"],
    ["Subscribed to Newsletter", "Yes", "No"],
    ["Payment Status", "Paid", "Rejected"],
    ["Demo Booked", "1", "0"],
    ["Email Status", "Success", "Rejected"],
    ["Y", "Y", "N"],
  ])("goes by the deal stage, not by %s", (name, yes, no) => {
    const r = make(name, yes, no, "Deal Stage", stages);
    expect(r.columns.outcome).toBe("Deal Stage");
    expect(r.verdict.kind).toBe("no-better");
    expect(r.wins).toBe(rows.filter((x) => x.end === "won").length);
  });
  it.each(["Target Account", "Subscribed to Newsletter", "Meeting Booked"])(
    "asks who was lost when the file only knows customers, whatever %s says",
    (name) => {
      expect(() =>
        make(name, "Yes", "No", "Lifecycle Stage", { won: "Customer", lost: "Lead", open: "Opportunity" }),
      ).toThrow('Nothing in "Lifecycle Stage" is marked as a loss');
    },
  );
  it("asks when Converted and the lifecycle stage name different winners", () => {
    const r = make("Converted", "Yes", "No", "Lifecycle Stage", {
      won: "Customer",
      lost: "Lead",
      open: "Opportunity",
    });
    expect(r.verdict.title).toBe("Which column says who was won?");
    expect(r.verdict.detail).toContain("Lifecycle Stage");
  });
  it("does not ask when they name the same winners", () => {
    const r = read([
      ["Lead Score", "Converted", "Lifecycle Stage"],
      ...rows.map((x): Row => [x.s, x.yes ? "Yes" : "No", x.yes ? "Customer" : "Lead"]),
    ]);
    expect(r.verdict.kind).toBe("strong");
  });
});

describe("losses under other words, or in another column", () => {
  // Leads that were turned down early scored low. The other losses scored as high as the wins.
  const g = normals(71),
    n = rng(72);
  const rows = Array.from({ length: 2000 }, () => {
    const u = n(),
      end = u < 0.15 ? "won" : u < 0.35 ? "poor" : u < 0.75 ? "silent" : "rival";
    return { end, s: Math.round(50 + g() * 15 - (end === "poor" ? 18 : 0)) };
  });
  const make = (head: string[], cells: (x: (typeof rows)[number]) => Row, options = {}) =>
    analyze(parseCsv(file([["Lead Score", ...head], ...rows.map((x): Row => [x.s, ...cells(x)])])), {
      resamples: 5,
      ...options,
    });
  const all = make(["Outcome"], (x) => [x.end === "won" ? "Won" : "Lost"]);
  const status = (won: string, poor: string, silent: string, rival: string) => (x: (typeof rows)[number]) =>
    ({ won, poor, silent, rival })[x.end]!;
  it.each([
    ["Closed Won", "Closed Lost", "Closed Lost - No response", "Closed Lost - Competitor"],
    ["Won (new)", "Lost: price", "Lost to competitor", "lost_timing"],
    ["7 - Closed Won", "8 - Closed Lost", "8 - Closed Lost", "9. Lost, no budget"],
    ["Won \u{1F389}", "Not converted - size", "Rejected (price)", "Lost"],
  ])("reads %s, %s, %s and %s", (...words) => {
    const r = make(["Deal Stage"], (x) => [status(...words)(x)]);
    expect(r.losses).toBe(all.losses);
    expect(r.result!.auc).toBe(all.result!.auc);
    expect(r.warnings).toEqual([NO_DATES]);
  });
  const ghosts = status("Active customer", "Rejected", "Ghosted", "Chose competitor");
  it("asks what unknown words beside a plain no mean, when it matters", () => {
    const r = make(["Status", "Won"], (x) => [ghosts(x), x.end === "won" ? "Yes" : "No"]);
    expect(r.verdict).toMatchObject({ kind: "unclear", title: "Which leads were lost?" });
    expect(r.verdict.detail).toContain('"Ghosted", "Chose competitor"');
    expect(r.verdict.detail).not.toContain("Active customer");
  });
  it("asks the same about unknown words in the outcome itself", () => {
    const r = make(["Status"], (x) => [status("Won", "Disqualified", "Ghosted", "Chose competitor")(x)]);
    expect(r.verdict.title).toBe("Which leads were lost?");
  });
  it("does not ask about a few of them", () => {
    let i = 0;
    const r = make(["Status"], (x) => [x.end === "won" ? "Won" : i++ % 60 ? "Lost" : "Ghosted"]);
    expect(r.verdict.kind).not.toBe("unclear");
    expect(r.warnings.join()).toContain('"Ghosted"');
  });
  it("takes the answer: losses are in another column, or everyone else was lost", () => {
    const base = { outcome: 2, won: ["yes"], filledMeansWon: false, sure: true },
      cells = (x: (typeof rows)[number]): Row => [ghosts(x), x.end === "won" ? "Yes" : "No"];
    const named = make(["Status", "Won"], cells, {
      mapping: { ...base, lostColumn: 1, lost: ["rejected", "ghosted", "chose competitor"] },
    });
    expect(named.result!.auc).toBe(all.result!.auc);
    expect(named.columns.lost).toBe("Status");
    expect(named.verdict).toEqual(all.verdict);
    const rest = make(["Status", "Won"], cells, {
      mapping: { ...base, lostColumn: EVERYONE_ELSE, lost: [] },
    });
    expect(rest.verdict).toEqual(all.verdict);
    expect(rest.caveats.join()).toContain("not won was counted as lost");
    expect(make(["Status", "Won"], cells, { mapping: { ...base, lost: ["no"] } }).verdict.title).toBe(
      "Which leads were lost?",
    ); // pressing the button changes nothing
    const some = make(["Status", "Won"], cells, {
      mapping: { ...base, lostColumn: 1, lost: ["rejected"] },
    });
    expect(some.losses).toBe(rows.filter((x) => x.end === "poor").length);
    expect(some.excluded).toEqual([
      {
        reason: 'neither won, nor marked as lost in "Status"',
        count: rows.filter((x) => x.end === "silent" || x.end === "rival").length,
      },
    ]);
  });
  it("reads a HubSpot export: customers by lifecycle stage, losses by lead status", () => {
    const r = make(["Lifecycle Stage", "Lead Status"], (x) => [
      x.end === "won" ? "Customer" : "Lead",
      { won: "CONNECTED", poor: "UNQUALIFIED", silent: "UNQUALIFIED", rival: "IN_PROGRESS" }[x.end]!,
    ]);
    expect(r.columns).toMatchObject({ outcome: "Lifecycle Stage", lost: "Lead Status" });
    expect(r.verdict.kind).not.toBe("unclear");
    expect([r.wins, r.losses]).toEqual([
      rows.filter((x) => x.end === "won").length,
      rows.filter((x) => x.end === "poor" || x.end === "silent").length,
    ]);
    expect(render(r, PLAIN).replace(/\s+/g, " ")).toContain('"Lead Status" for who was lost');
  });
  it("asks when a date marks the customers and the status shows many of the others as open", () => {
    // Open leads are recent and score high, so counting them as lost hides a good score.
    const h = normals(73),
      k = rng(74);
    const r = read([
      ["HubSpot Score", "Lead Status", "Became a Customer Date"],
      ...Array.from({ length: 1500 }, (): Row => {
        const u = k(),
          end = u < 0.15 ? "won" : u < 0.5 ? "lost" : "open";
        return [
          Math.round(50 + h() * 15 + (end === "lost" ? -14 : 0)),
          end === "lost" ? "" : ["NEW", "CONNECTED", "IN_PROGRESS"][Math.floor(k() * 3)]!,
          end === "won" ? "2026-03-04" : "",
        ];
      }),
    ]);
    expect(r.verdict.title).toBe("Which leads were lost?");
    expect(r.verdict.detail).toMatch(/For \d+ of the others, "Lead Status" says they are still being worked/);
  });
});

describe("small misreadings", () => {
  const data = leads(900, 1.1, 81);
  it("does not call a rank backwards when 1 may be the best", () => {
    const rank = (x: (typeof data)[number], flip: number) =>
      Math.max(1, Math.min(5, Math.round(3 + flip * x.z)));
    const down = read([
        ["Lead Rank", "Outcome"],
        ...data.map((x): Row => [rank(x, -1), x.won ? "Won" : "Lost"]),
      ]),
      up = read([
        ["Lead Tier", "Lead Rank", "Outcome"],
        ...data.map((x): Row => ["", rank(x, 1), x.won ? "Won" : "Lost"]),
      ]);
    expect(down.verdict).toMatchObject({ kind: "backwards", title: "Backwards, unless 1 is your best" });
    expect(down.verdict.detail).toMatch(/turned around, it picks the winner 7\d times/);
    expect(up.warnings.join()).toContain("If 1 is your best, the score is backwards");
  });
  it("takes the lead's own created date, and reads a time zone as one", () => {
    const at = (d: number) => iso(Date.UTC(2025, 0, 1) + d * DAY);
    const r = read([
      ["Account: Created Date", "Lead Score", "Outcome", "Create Date (EST)"],
      ...data.map((x, i): Row => [
        at(i % 90),
        Math.round(50 + x.z * 15),
        x.won ? "Won" : "Lost",
        at(100 + (i % 200)),
      ]),
    ]);
    expect(r.columns.created).toBe("Create Date (EST)");
  });
  it("does not take a satisfaction score for a lead score", () => {
    expect(() =>
      read([["NPS Score", "Outcome"], ...data.map((x, i): Row => [i % 11, x.won ? "Won" : "Lost"])]),
    ).toThrow("No score column");
  });
  it("tells a column that repeats the outcome from a leak, and builds no table from another score", () => {
    const g = normals(82),
      r = read([
        ["Lead Score", "Stage", "Is Won", "Fit Score", "Contract Sent"],
        ...data.map((x): Row => [
          Math.round(50 + x.z * 5),
          x.won ? "Closed Won" : "Closed Lost",
          x.won ? 1 : 0,
          Math.round(50 + x.z * 15 + g()),
          x.won ? "yes" : "",
        ]),
      ]);
    expect(r.leaks).toMatchObject([
      { column: "Contract Sent", level: "leak" },
      { column: "Is Won", level: "same" },
    ]);
    expect(r.challenger?.rules.map((x) => x.column) ?? []).not.toContain("Fit Score");
  });
  it("says that converted may not mean sold", () => {
    expect(
      toMarkdown(
        read([
          ["Lead Score", "Converted"],
          ...data.map((x): Row => [Math.round(50 + x.z * 15), x.won ? "Yes" : "No"]),
        ]),
      ),
    ).toContain('"won" here means converted');
  });
});

describe("a short scale where 1 may be the best", () => {
  it.each(["Lead Score", "Score (1 = best)"])("asks which end is best under %s", (head) => {
    const rows = Array.from({ length: 900 }, (_, i) => {
      const won = i % 4 === 0;
      return [won ? 1 + ((i / 4) % 4) : 1 + (i % 5), won ? "Won" : "Lost"];
    });
    const r = analyze(parseCsv(file([[head, "Outcome"], ...rows])), { resamples: 5 });
    expect(r.verdict.title).toBe("Backwards, unless 1 is your best");
  });
});
it("puts a condition on an answer that is hard to believe", () => {
  expect(
    verdict({ auc: 0.88, low: 0.86, high: 0.9, se: 0.01, wins: 300, losses: 900 }, 300, 900),
  ).toMatchObject({
    kind: "strong",
    title: "Yes, if it is the day-one score",
  });
});
