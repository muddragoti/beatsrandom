import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { InputError, parseCsv } from "../src/core/csv.js";
import { detectMapping, guessOutcome } from "../src/core/columns.js";
import { parseDate, parseGrade, parseNumber, readDates, readScores } from "../src/core/values.js";
import { demo } from "./helpers.js";

describe("CSV", () => {
  it("survives any content when quoted", () => {
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.string(), fc.string()), { minLength: 1, maxLength: 20 }),
        fc.constantFrom(",", ";", "\t"),
        fc.constantFrom("\n", "\r\n"),
        (rows, d, nl) => {
          const t = parseCsv([`name${d}score`, ...rows.map((r) => r.map(q).join(d))].join(nl));
          expect(t.delimiter).toBe(d);
          expect(t.rows).toEqual(rows);
        },
      ),
    );
  });
  it("handles a byte order mark, Excel's sep line, blank lines, short rows and repeated names", () => {
    const t = parseCsv("\ufeffsep=;\r\nscore;score;won\r\n1;2;yes\r\n\r\n3;4\r\n");
    expect(t.headers).toEqual(["score", "score (2)", "won"]);
    expect(t.rows).toEqual([
      ["1", "2", "yes"],
      ["3", "4", ""],
    ]);
    expect(t.warnings[0]).toContain("1 row has");
  });
  it.each([
    ["", "empty"],
    ["PK\u0003\u0004abc", "Excel"],
    ["a\n1", "Only one column"],
    ["a,b\n", "no rows"],
    ["a\u0000b,c\n1,2", "plain text"],
  ])("explains %j", (s, m) => {
    expect(() => parseCsv(s)).toThrow(InputError);
    expect(() => parseCsv(s)).toThrow(m);
  });
});

describe("values", () => {
  it.each([
    ["1,234.5", 1234.5],
    ["$1,200", 1200],
    ["45%", 45],
    ["-3", -3],
    ["1e3", 1000],
    [".5", 0.5],
    ["12abc", NaN],
    ["1,2,3", NaN],
    ["12,5", 12.5],
    ["1.234.567", 1234567],
    ["1.234,5", 1234.5],
    ["-1,234", -1234],
    ["1.2,3,4", NaN],
    [".", NaN],
    ["+7", 7],
    ["12,345%", 12.345],
    ["1.2.3", NaN],
  ])("number %s", (s, n) => {
    expect(parseNumber(s)).toBe(n);
  });
  it("reads European decimals", () => {
    expect(Array.from(readScores(["1.234,5", "0,75"], ";").values)).toEqual([1234.5, 0.75]);
  });
  it("ranks grades, letter first", () => {
    const g = ["A+", "A", "A-", "B+", "B", "D", "F"].map(parseGrade);
    expect([...g].sort((a, b) => b - a)).toEqual(g);
    const h = ["A1", "A2", "A4", "B1", "B4", "D4"].map(parseGrade);
    expect([...h].sort((a, b) => b - a)).toEqual(h);
  });
  it("ranks words", () => {
    const s = readScores(["Hot", "Warm", "cold", ""]);
    expect(s).toMatchObject({ kind: "word" });
    expect(s.values[3]).toBeNaN();
    expect(s.values[0]! > s.values[1]! && s.values[1]! > s.values[2]!).toBe(true);
  });
  it.each([
    ["2026-03-04", 1772582400000],
    ["2026-03-04T10:00:00+02:00", 1772611200000],
    ["3/4/2026", 1772582400000],
    ["Mar 4, 2026", 1772582400000],
    ["4 March 2026", 1772582400000],
    ["2026-02-30", NaN],
    ["13/13/2026", NaN],
  ])("date %s", (s, n) => {
    expect(parseDate(s)).toBe(n);
  });
  it("works out day-first from the column, and says when it cannot", () => {
    expect(readDates(["25/03/2026", "04/03/2026"])).toMatchObject({ dayFirst: true, ambiguous: false });
    expect(readDates(["25/03/2026", "04/03/2026"]).values[1]).toBe(1772582400000);
    expect(readDates(["04/03/2026"]).ambiguous).toBe(true);
  });
});

describe("finding columns", () => {
  it("gets every role right in the demos", () => {
    const t = parseCsv(demo("leaky-score")),
      m = detectMapping(t);
    expect([m.score, m.outcome, m.created, m.outcomeDate, m.segment].map((i) => t.headers[i])).toEqual([
      "lead_score",
      "status",
      "created_date",
      "close_date",
      "lead_source",
    ]);
    expect(m).toMatchObject({ won: ["won"], lost: ["lost"] });
  });
  it("reads a HubSpot-style export", () => {
    const t = parseCsv(
      "Record ID,HubSpot Score,Create Date,Is Won,Close Date\n1,40,2026-01-01,true,2026-02-01\n2,10,2026-01-02,false,2026-02-03\n",
    );
    const m = detectMapping(t);
    expect([m.score, m.outcome, m.created, m.outcomeDate].map((i) => t.headers[i])).toEqual([
      "HubSpot Score",
      "Is Won",
      "Create Date",
      "Close Date",
    ]);
  });
  it("treats yes-or-blank and date-or-blank as won-or-not", () => {
    expect(guessOutcome(["Yes", "", ""]).filledMeansWon).toBe(true);
    expect(guessOutcome(["2026-01-02", "", ""]).filledMeansWon).toBe(true);
    expect(guessOutcome(["Yes", "No", ""]).filledMeansWon).toBe(false);
  });
});
