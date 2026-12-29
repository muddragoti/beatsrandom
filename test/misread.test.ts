// Each case here once produced a confident wrong answer. The tool must now read it correctly or say that it cannot tell.
import { describe, expect, it } from "vitest";
import { analyze, parseCsv, segmentText, span, toMarkdown, type Report } from "../src/core/index.js";
import { rng } from "../src/core/math.js";
import { render, PLAIN } from "../src/cli/terminal.js";
import { file, normals, type Row } from "./helpers.js";

const read = (rows: Row[], delimiter = ","): Report => analyze(parseCsv(file(rows, delimiter)), { resamples: 20 });
const DAY = 864e5;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const uk = (t: number) => iso(t).split("-").reverse().join("/");
/** Leads whose score is higher by `lift` standard deviations when won. */
function leads(n: number, lift: number, seed = 7, rate = 0.3) {
  const g = normals(seed), r = rng(seed + 1);
  return Array.from({ length: n }, () => { const won = r() < rate; return { won, z: g() + (won ? lift : 0), r }; });
}

describe("number formats", () => {
  const data = leads(600, 1.2).map((x) => ({ s: Math.max(1, Math.round(900 + x.z * 300)), o: x.won ? "Won" : "Lost" }));
  const as = (f: (s: number, i: number) => string, delimiter: string) => read([["lead_score", "outcome"], ...data.map((d, i) => [f(d.s, i), d.o])], delimiter);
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
    expect(r.verdict.kind).toBe("unclear"); expect(r.result).toBeNull();
    expect(r.verdict.detail).toMatch(/could mean/);
  });
  it("reads values that are clear on their own, even when a column mixes formats", () => {
    const r = as((s, i) => (i % 2 ? `${Math.floor(s / 10)},5` : `${Math.floor(s / 10)}.25`), ";");
    expect(r.result!.auc).toBeCloseTo(plain.result!.auc, 2); expect(r.excluded).toEqual([]);
  });
  it("says which reading it used when both lead to the same verdict", () => {
    const r = read([["score", "outcome"], ...data.map((d, i): Row => [i === 0 ? "1.234" : d.s % 90, d.o])]);
    expect(r.verdict.kind).not.toBe("unclear"); expect(r.warnings.join()).toContain("read two ways");
  });
  it("finds a leaking column written with decimal commas", () => {
    const g = rng(4);
    const r = read([["score", "outcome", "amount_paid"], ...data.map((d): Row => [Math.round(g() * 100), d.o, (d.o === "Won" ? 500 + g() * 400 : g() * 300).toFixed(2).replace(".", ",")])], ";");
    expect(r.leaks.map((l) => [l.column, l.level])).toEqual([["amount_paid", "leak"]]);
  });
});

describe("day-first dates", () => {
  const start = Date.UTC(2025, 0, 1);
  const rows = leads(1500, 0.7, 11).map((x, i) => { const c = start + Math.floor(i / 4) * DAY, w = c + (5 + Math.floor(x.r() * 40)) * DAY; return { x, c, w, paid: x.won || x.r() < 0.6 ? w + 5 * DAY : null }; });
  const make = (d: (t: number) => string) => read([["lead_score", "outcome", "plan", "created_date", "close_date", "last_invoice_date"], ...rows.map((r): Row => [Math.round(50 + r.x.z * 15), r.x.won ? "Won" : "Lost", "abc"[r.c / DAY % 3]!, d(r.c), d(r.w), r.paid ? d(r.paid) : ""])]);
  it("unlocks the same checks as ISO dates", () => {
    const a = make(iso), b = make(uk);
    expect(b.cohorts.map((c) => c.leads)).toEqual(a.cohorts.map((c) => c.leads));
    expect(b.cohorts.length).toBeGreaterThan(5);
    expect(b.leaks).toEqual(a.leaks); expect(b.leaks[0]).toMatchObject({ column: "last_invoice_date", level: "leak" });
    expect(b.maturity).toEqual(a.maturity);
  });
});

describe("which column is the outcome", () => {
  const data = leads(600, 1, 3);
  it("prefers won and lost words over a date that is sometimes blank", () => {
    const r = read([["lead_score", "stage", "stage_changed_date"], ...data.map((x, i): Row => { const s = i % 3 === 0 ? "Proposal sent" : x.won ? "Closed Won" : "Closed Lost"; return [Math.round(50 + x.z * 15), s, s === "Proposal sent" ? "" : iso(Date.UTC(2025, 2, 1 + (i % 9)))]; })]);
    expect(r.leads).toBe(400); expect(r.verdict.kind).toBe("strong");
    expect(r.warnings.join()).toContain('"Proposal sent" (200)');
  });
  it("does not take a bare status date for a win", () => {
    expect(() => read([["lead_score", "status_date"], ...data.map((x, i): Row => [Math.round(x.z * 9), i % 2 ? "2025-01-02" : ""])])).toThrow("No outcome column");
  });
  it("asks when two columns could be the outcome and give different answers", () => {
    const r = read([["lead_score", "converted", "customer"], ...data.map((x, i): Row => [Math.round(50 + x.z * 15), x.won ? "yes" : "no", i % 3 ? "no" : "yes"])]);
    expect(r.verdict.kind).toBe("unclear"); expect(r.verdict.detail).toContain('"converted"'); expect(r.verdict.detail).toContain('"customer"');
  });
  it("asks when a status column and a yes or no column disagree", () => {
    const rows = (same: boolean) => data.map((x, i): Row => [Math.round(50 + x.z * 15), x.won ? "Customer" : "Unqualified", same ? (x.won ? "yes" : "no") : i % 3 ? "no" : "yes"]);
    const differ = read([["lead_score", "status", "converted"], ...rows(false)]), agree = read([["lead_score", "status", "converted"], ...rows(true)]);
    expect(differ.verdict.kind).toBe("unclear"); expect(agree.verdict.kind).toBe("strong");
    expect(agree.warnings.join()).toContain("leads to the same verdict");
  });
  it("does not count a customer who later left as a lost lead", () => {
    const r = read([["lead_score", "status"], ...data.map((x, i): Row => [Math.round(50 + x.z * 15), x.won ? (i % 2 ? "Churned" : "Customer") : "Lost"])]);
    expect(r.losses).toBe(data.filter((x) => !x.won).length);
    expect(r.warnings.join()).toContain('"Churned"');
  });
  it("says that blanks were counted as lost", () => {
    const r = read([["lead_score", "won"], ...data.map((x): Row => [Math.round(50 + x.z * 15), x.won ? "yes" : ""])]);
    expect(r.warnings.join()).toMatch(/Blank .* counted as lost/);
  });
});

describe("scores changed after the sale", () => {
  it("does not advise working the list from the bottom when winners were cleared to zero", () => {
    const r = read([["lead_score", "outcome"], ...leads(500, 0).map((x): Row => [x.won ? 0 : 20 + Math.round(x.r() * 70), x.won ? "Won" : "Lost"])]);
    expect(r.verdict.kind).toBe("too-bad"); expect(r.verdict.detail).not.toContain("from the bottom");
  });
});

describe("the points table", () => {
  // Colour predicts wins early and the opposite late. The score never predicts anything.
  const n = rng(12);
  const drift = Array.from({ length: 2000 }, (_, i): Row => { const won = n() < 0.3, late = i >= 1400; return [Math.round(n() * 100), won ? "Won" : "Lost", iso(Date.UTC(2024, 0, 1) + Math.floor(i / 5) * DAY), n() < 0.75 ? (won !== late ? "red" : "blue") : n() < 0.5 ? "red" : "blue"]; });
  const head = ["lead_score", "outcome", "created_date", "colour"];
  it("never says keep it about a score that is no better than a coin", () => {
    const r = read([head, ...drift]), text = render(r, PLAIN);
    expect(r.verdict.kind).toBe("no-better"); expect(r.challenger!.verdict).toBe("score-wins");
    expect(text).not.toContain("Keep it"); expect(text.replace(/\s+/g, " ")).toContain("does not make your score good");
  });
  it("does not crown a score that changed after the sale", () => {
    const g = normals(8), r = read([head, ...Array.from({ length: 1500 }, (_, i): Row => { const won = i % 4 === 0; return [Math.round(50 + g() * 10 + (won ? 40 : 0)), won ? "Won" : "Lost", iso(Date.UTC(2024, 0, 1) + Math.floor(i / 5) * DAY), g() + (won ? 1 : 0) > 0.5 ? "red" : "blue"]; })]), text = render(r, PLAIN).replace(/\s+/g, " ");
    expect(r.verdict.kind).toBe("too-good"); expect(r.challenger).not.toBeNull();
    expect(text).toContain("comparing the two is not fair"); expect(text).not.toContain("Keep it");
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
    expect(render(r, PLAIN).replace(/\s+/g, " ")).toContain("at random"); expect(toMarkdown(r)).toContain("at random");
  });
});

describe("small files", () => {
  it.each([30, 35, 39, 45])("flags a perfect leak with %i wins and as many losses", (n) => {
    const r = read([["score", "outcome", "contract_signed"], ...leads(2 * n, 0).map((x, i): Row => [Math.round(x.r() * 100), i % 2 ? "Won" : "Lost", i % 2 ? "yes" : "no"])]);
    expect(r.leaks).toMatchObject([{ column: "contract_signed", level: "leak" }]);
  });
  it("still ignores noise", () => {
    let flagged = 0;
    for (let s = 0; s < 200; s++) { const n = rng(s + 40); flagged += read([["score", "outcome", "a", "b", "c"], ...Array.from({ length: 60 }, (_, i): Row => [Math.round(n() * 1e4), i % 2 ? "Won" : "Lost", n() < 0.5 ? "x" : "y", "pqrs"[Math.floor(n() * 4)]!, Math.round(n() * 1e4)])]).leaks.length; }
    expect(flagged).toBeLessThanOrEqual(2);
  });
});

describe("groups", () => {
  it("claims nothing about groups too small to compare", () => {
    const g = normals(2);
    const r = read([["lead_score", "outcome", "region"], ...Array.from({ length: 400 }, (_, i): Row => [Math.round(50 + g() * 12 + (i % 8 ? 0 : 10)), i % 8 ? "Lost" : "Won", "ABCDEFGHIJ"[Math.floor(i / 8) % 10]!])]);
    expect(r.segments.every((s) => s.adjustedP === null)).toBe(true);
    expect(segmentText(r)).toMatch(/too few/i); expect(segmentText(r)).not.toContain("luck");
  });
});

describe("broken and repeated rows", () => {
  const data = leads(1000, 0.9, 21);
  const row = (x: (typeof data)[number], name: string) => `${name},${Math.round(50 + x.z * 15)},${x.won ? "Won" : "Lost"}`;
  it.each([["no later quotes", (i: number) => `Acme ${i}`], ["quoted names after it", (i: number) => `"Acme ${i}"`]])("stops at a quote that is never closed: %s", (_, name) => {
    const text = "company,lead_score,outcome\n" + data.map((x, i) => row(x, i === 299 ? '"Bob the builder' : name(i))).join("\n");
    expect(() => parseCsv(text)).toThrow(/line 301/);
  });
  const few = leads(130, 0.9, 30, 0.12).map((x, i) => [`p${i}@x.invalid`, Math.round(50 + x.z * 15), x.won ? "Won" : "Lost"] as Row);
  const head = ["email", "lead_score", "outcome"];
  it("counts exact copies of a row once", () => {
    const once = read([head, ...few]), four = read([head, ...few, ...few, ...few, ...few]);
    expect(once.verdict.kind).toBe("not-enough-data"); expect(four.verdict.kind).toBe("not-enough-data");
    expect(four.leads).toBe(130); expect(four.excluded).toContainEqual({ reason: "an exact copy of another row", count: 390 });
  });
  it("gives no verdict when it rests on the same leads listed again", () => {
    const again = [0, 1, 2, 3].flatMap((k) => few.map((r): Row => [r[0]!, Number(r[1]) + (k % 2), r[2]!]));
    const r = read([head, ...again.map((x, i): Row => [...x, i])].map((x, i) => (i ? x : [...head, "row"])));
    expect(r.verdict.kind).toBe("unclear"); expect(r.verdict.detail).toContain('"email"');
  });
  it("leaves equal rows alone when nothing identifies a lead", () => {
    const r = read([["lead_score", "outcome"], ...data.map((x): Row => [Math.max(1, Math.min(5, Math.round(3 + x.z))), x.won ? "Won" : "Lost"])]);
    expect(r.leads).toBe(1000);
  });
});

describe("leads too new to judge", () => {
  // Scores drift upwards over time, wins take 30 to 90 days, and anything not yet won is marked "No".
  const r = rng(2);
  const rows = Array.from({ length: 3000 }, (): Row => {
    const born = r() * 198, drift = (born / 198) * 40, s = Math.round(20 + drift + r() * 40), wins = r() < 0.1 + 0.5 * ((s - 20 - drift) / 40), at = born + 30 + r() * 60;
    const won = wins && at < 200; return [iso(Date.UTC(2026, 0, 1) + born * DAY), s, won ? "Yes" : "No", won ? iso(Date.UTC(2026, 0, 1) + at * DAY) : ""];
  });
  const report = read([["created_date", "score", "won", "won_date"], ...rows]);
  it("leads with the settled leads and says what was left out", () => {
    expect(report.verdict.kind).toBe("useful"); expect(report.result!.auc).toBeGreaterThan(0.64);
    expect(report.maturity).toMatchObject({ setAside: true });
    expect(report.excluded.find((e) => e.reason.includes("too new"))!.count).toBeGreaterThan(1000);
    expect(report.leads + report.excluded.reduce((a, e) => a + e.count, 0)).toBe(report.rowsRead);
    expect(render(report, PLAIN).replace(/\s+/g, " ")).toMatch(/With them it would have been 50 in 100/);
  });
  it("still explains itself when too few settled leads remain", () => {
    const few = read([["created_date", "score", "won", "won_date"], ...rows.filter((_, i) => i % 30 === 0)]);
    expect(few.verdict.kind).toBe("not-enough-data"); expect(few.maturity!.setAside).toBe(true);
    for (const text of [render(few, PLAIN).replace(/\s+/g, " "), toMarkdown(few)]) { expect(text).toContain("left out of this report"); expect(text).not.toContain("in 100."); }
  });
  it("never tests the points table on them", () => { expect(report.challenger === null || report.challenger.trainLeads + report.challenger.testLeads <= report.leads).toBe(true); });
});

describe("ranges that round to one number", () => {
  it.each([[0.996, 0.999, "99 or more"], [0.001, 0.004, "1 or less"], [0.742, 0.744, "74.2 to 74.4"], [0.74201, 0.74202, "very close to 74.2"], [0.71, 0.77, "71 to 77"], [0.984, 1, "98 to 100"]])("%f to %f reads as %s", (low, high, text) => { expect(span(low, high)).toBe(text); });
  it("never prints the same number twice", () => {
    const r = read([["lead_score", "outcome"], ...leads(3000, 3.4, 9).map((x): Row => [(50 + x.z * 10).toFixed(3), x.won ? "Won" : "Lost"])]);
    for (const t of [render(r, PLAIN), toMarkdown(r)]) for (const m of t.matchAll(/(\d[\d.,]*) to (\d[\d.,]*)/g)) expect(m[1], m[0]).not.toBe(m[2]);
  });
});
