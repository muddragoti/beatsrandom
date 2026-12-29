import { describe, expect, it } from "vitest";
import {
  analyze,
  auc,
  aucWithin,
  decode,
  parseCsv,
  sinceLast,
  toMarkdown,
  type Mapping,
  type Report,
} from "../src/core/index.js";
import { rng } from "../src/core/math.js";
import { keepsGrowing } from "../src/core/related.js";
import { atLeast } from "../src/core/top.js";
import { beatsCoin, side } from "../src/core/verdict.js";
import { file, normals, type Row } from "./helpers.js";

/**
 * Files that are read correctly and still mislead. The leads are invented, so the right answer is known. Each trap is drawn many
 * times, because one lucky draw proves nothing.
 */
const DAY = 86_400_000,
  START = Date.UTC(2025, 0, 1),
  TODAY = Date.UTC(2026, 11, 29);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const check = (rows: Row[], mapping: Partial<Mapping> = {}): Report =>
  analyze(parseCsv(file(rows)), { today: TODAY, resamples: 5, mapping });
const points = (z: number) => Math.max(1, Math.min(99, Math.round(50 + 14 * z)));
const DRAWS = Array.from({ length: 40 }, (_, i) => 100 + i);

describe("calls that were not always written down", () => {
  it("do not switch off the check for effort", () => {
    let fooled = 0;
    for (const seed of DRAWS) {
      const r = rng(seed),
        rows: Row[] = [["Lead Score", "Number of Calls", "Outcome"]];
      for (let i = 0; i < 1500; i++) {
        const q = r(),
          calls = 1 + Math.floor(15 * (0.6 * q + 0.4 * r()));
        rows.push([Math.round(q * 99), r() < 0.25 ? "" : calls, r() < 0.03 * calls ? "Won" : "Lost"]);
      }
      if (beatsCoin(check(rows).verdict)) fooled++;
    }
    expect(fooled).toBeLessThanOrEqual(3);
  });
});

describe("one company with a third of the leads", () => {
  it("gets no verdict from its own luck", () => {
    for (const seed of DRAWS) {
      const r = rng(seed),
        rows: Row[] = [["Lead ID", "Company", "Lead Score", "Outcome"]],
        giant = r() < 0.5;
      for (let i = 0; i < 450; i++)
        rows.push(
          i < 150
            ? [i, "Giant", 70 + Math.floor(r() * 9), giant ? "Won" : "Lost"]
            : [i, `Firm ${i}`, Math.floor(r() * 100), r() < 0.3 ? "Won" : "Lost"],
        );
      const v = check(rows).verdict;
      expect(v.kind).toBe("not-enough-data");
      expect(v.detail).toContain("The largest has 150");
    }
  });
});

describe("several contacts from one company", () => {
  /** Neither the score nor the outcome differs between colleagues, and the score knows nothing. */
  const useless = (seed: number, colleagues: number, head: string): Report => {
    const r = rng(seed),
      z = normals(seed + 5000),
      rows: Row[] = [["Email", head, "Lead Score", "Deal Stage"]];
    for (let c = 0; c < 1000 / colleagues; c++) {
      const won = r() < 0.25,
        s = z();
      for (let k = 0; k < colleagues; k++)
        rows.push([
          `p${k}@c${c}.example`,
          `Firm ${c}`,
          points(s + 0.3 * z()),
          won ? "Closed Won" : "Closed Lost",
        ]);
    }
    return check(rows);
  };
  it("does not take them for as many strangers", () => {
    const wrong = DRAWS.filter((s) => side(useless(s, 5, "Company").verdict) !== "neither").length;
    // Without this, 4 in 10 of these files get a confident answer. By chance alone 1 in 20 does.
    expect(wrong).toBeLessThanOrEqual(5);
  });
  it.each(["Company", "Account Name", "Associated Company IDs", "Company Domain Name", "Notes"])(
    "finds the company under %s, or else in the email address",
    (head) => {
      const r = useless(1, 5, head);
      expect(r.columns.company).toBe(head === "Notes" ? "Email" : head);
      expect(r.warnings.join()).toContain("The 1,000 leads come from 200 companies");
    },
  );
  it("gives the usual range when every lead has its own company", () => {
    const z = normals(3),
      s = Array.from({ length: 400 }, () => z()),
      w = s.map((_, i) => Number(i % 3 === 0)),
      plain = auc(s, w),
      alone = auc(
        s,
        w,
        s.map((_, i) => i),
      );
    expect(alone.auc).toBe(plain.auc);
    expect(alone.se).toBeCloseTo(plain.se, 3);
  });
  it("holds the truth about 95 times in 100, for a useful score too", () => {
    // The truth for scores that share 0.6 of their spread within a company: a win scores 0.7 higher.
    const truth = 0.6897;
    let held = 0;
    for (let q = 0; q < 400; q++) {
      const r = rng(q),
        z = normals(q + 900),
        s: number[] = [],
        w: number[] = [],
        c: number[] = [];
      for (let k = 0; k < 150; k++) {
        const won = r() < 0.3,
          own = z() * Math.sqrt(0.6);
        for (let j = 0; j < 4; j++) {
          s.push(own + z() * Math.sqrt(0.4) + (won ? 0.7 : 0));
          w.push(Number(won));
          c.push(k);
        }
      }
      const x = auc(s, w, c);
      if (x.low <= truth && truth <= x.high) held++;
    }
    expect(held / 400).toBeGreaterThan(0.92);
    expect(held / 400).toBeLessThan(0.98);
  });
  it("ignores personal addresses and columns with a handful of values", () => {
    const z = normals(8),
      rows: Row[] = Array.from({ length: 300 }, (_, i) => [
        `p${i}@gmail.com`,
        ["Small", "Large"][i % 2]!,
        points(z()),
        i % 3 ? "Lost" : "Won",
      ]);
    expect(check([["Email", "Account", "Lead Score", "Outcome"], ...rows]).columns.company).toBeNull();
  });
});

describe("scores and win rates that move over time", () => {
  /** `skill` is what the score knows within a month. Scores and the win rate rise or fall over 20 months. */
  const moving = (seed: number, skill: number, scores: number, wins: number): Report => {
    const r = rng(seed),
      z = normals(seed + 700);
    return check([
      ["Lead Score", "Outcome", "Created Date"],
      ...Array.from({ length: 2400 }, (): Row => {
        const t = r(),
          won = r() < 0.3 + wins * (t - 0.5);
        return [
          points(0.7 * z() + (won ? skill : 0) + scores * (t - 0.5)),
          won ? "Won" : "Lost",
          iso(START + t * 600 * DAY),
        ];
      }),
    ]);
  };
  const some = DRAWS.slice(0, 15);
  it("does not call a useless score good because both rose", () => {
    const x = some.map((s) => moving(s, 0, 2.5, 0.5));
    expect(x.filter((r) => beatsCoin(r.verdict)).length).toBeLessThanOrEqual(1);
    expect(x.some((r) => r.caveats.join().includes("compared with others created in the same month"))).toBe(
      true,
    );
  });
  it("does not call a useful score backwards because scores rose while fewer were won", () => {
    for (const s of some) {
      const r = moving(s, 0.5, 2.5, -0.5);
      expect(r.verdict.kind).not.toBe("backwards");
      expect(beatsCoin(r.verdict)).toBe(true);
      expect(r.result!.auc).toBeGreaterThan(0.6);
    }
  });
  it("leaves a file alone where nothing moved", () => {
    for (const s of some) {
      const r = moving(s, 0.5, 0, 0);
      expect(beatsCoin(r.verdict)).toBe(true);
      expect(r.caveats).toEqual([]);
    }
  });
  it("says so when the score was replaced, and judges the new one by itself", () => {
    const r = rng(11),
      z = normals(12),
      rows: Row[] = Array.from({ length: 2400 }, (_, i) => {
        const won = r() < 0.3;
        return [points(z() + (won && i > 1500 ? 0.9 : 0)), won ? "Won" : "Lost", iso(START + (i / 4) * DAY)];
      }),
      all: Row[] = [["Lead Score", "Outcome", "Created Date"], ...rows],
      whole = check(all);
    // Three fifths of the leads have the old score. The whole file beats a coin only just, which describes neither.
    expect(whole.cohortTrend!.pValue).toBeLessThan(0.01);
    expect(whole.verdict.title).toBe("The score changed over time");
    const since = START + 376 * DAY,
      late = check(all, { since });
    expect(beatsCoin(late.verdict)).toBe(true);
    expect(late.leads).toBe(rows.filter((x) => String(x[2]) >= iso(since)).length);
    expect(late.excluded[0]!.reason).toContain("created before the day you chose");
    expect(late.rowsRead).toBe(2400);
  });
  it("explains what is missing when there is no created date to go by", () => {
    expect(() =>
      check(
        [
          ["Lead Score", "Outcome"],
          [1, "Won"],
          [2, "Lost"],
        ],
        { since: START },
      ),
    ).toThrow("needs a column with the date each lead was created");
  });
  it("compares only within a month", () => {
    // In each month the score is perfect. Across months it is not.
    const x = aucWithin(
      Float64Array.from([1, 2, 1, 2, 11, 12, 11, 12]),
      Uint8Array.from([0, 1, 0, 1, 0, 1, 0, 1]),
      [1, 1, 1, 1, 2, 2, 2, 2],
    )!;
    expect(x.result.auc).toBe(1);
    expect(auc([1, 2, 1, 2, 11, 12, 11, 12], [0, 1, 0, 1, 0, 1, 0, 1]).auc).toBe(0.75);
  });
});

describe("leads that nobody called", () => {
  /** Reps call high scores first. Only a called lead can be won. */
  const make = (
    seed: number,
    skill: number,
    called: (n: number, day: string) => Row[number],
    head: string,
  ): Report => {
    const r = rng(seed),
      z = normals(seed + 40);
    return check([
      ["Lead Score", "Outcome", head],
      ...Array.from({ length: 1800 }, (): Row => {
        const s = z(),
          call = r() < 1 / (1 + Math.exp(-2.5 * s)),
          won = call && r() < 1 / (1 + Math.exp(1.2 - skill * s));
        return [
          points(s),
          won ? "Won" : "Lost",
          called(call ? 1 + Math.floor(3 * r()) : 0, iso(START + r() * 300 * DAY)),
        ];
      }),
    ]);
  };
  it("does not let them make a useless score look good", () => {
    for (const s of DRAWS.slice(0, 15)) {
      const r = make(s, 0, (n) => n, "Calls Made");
      expect(beatsCoin(r.verdict) && !r.caveats.length).toBe(false);
      expect(r.excluded.find((e) => e.reason === "never called")!.count).toBeGreaterThan(500);
    }
    const r = make(100, 0, (n) => n, "Calls Made");
    expect(r.verdict.title).toBe("It follows who was called, not who buys");
    expect(r.verdict.detail).toMatch(/It only looks better, with \d\d in 100/);
    expect(r.challenger?.rules.map((x) => x.column) ?? []).not.toContain("Calls Made");
  });
  it("keeps a good score good, and says what it left out", () => {
    const r = make(7, 1.2, (n) => n, "Number of times contacted");
    expect(beatsCoin(r.verdict)).toBe(true);
    expect(r.caveats.join()).toMatch(/nobody called [\d,]+ lost leads, so they had no chance to be won/);
  });
  it.each([
    ["Last Contacted", (n: number, day: string) => (n ? day : "")],
    ["Contacted", (n: number) => (n ? "Yes" : "No")],
    ["Last Activity Date", (n: number, day: string) => (n ? day : "")],
  ] as const)("reads it from %s", (head, cell) => {
    expect(make(9, 0, cell, head).verdict.kind).toBe("called-not-buyers");
  });
  it("does not use a column that has little to do with who was won", () => {
    const r = rng(5),
      z = normals(6);
    const x = check([
      ["Lead Score", "Outcome", "Calls"],
      ...Array.from({ length: 900 }, (_, i): Row => [
        points(z() + (i % 3 ? 0 : 0.8)),
        i % 3 ? "Lost" : "Won",
        r() < 0.5 ? 0 : 2,
      ]),
    ]);
    expect(x.excluded).toEqual([]);
  });
});

describe("scores that were set after the sale", () => {
  const make = (to: number, share: number, skill: number): Report => {
    const r = rng(61),
      z = normals(62);
    return check([
      ["Lead Score", "Outcome"],
      ...Array.from({ length: 1500 }, (): Row => {
        const won = r() < 0.3;
        return [won && r() < share ? to : points(z() + (won ? skill : 0)), won ? "Won" : "Lost"];
      }),
    ]);
  };
  it.each([
    [0, "lowest"],
    [100, "highest"],
  ])("asks when most wins stand at %s", (to, which) => {
    const r = make(to, 0.6, 0);
    expect(r.verdict.title).toBe("Some scores look set after the sale");
    expect(r.verdict.detail).toContain(`leads with the ${which} score, ${to}, were won`);
  });
  it("does not mind when the answer holds without them", () => {
    const r = make(100, 0.2, 0.9);
    expect(beatsCoin(r.verdict)).toBe(true);
    expect(r.warnings.join()).toContain("may have been set after the sale");
  });
});

describe("names and words nobody thought of", () => {
  const z = normals(71),
    r = rng(72),
    leads = Array.from({ length: 1200 }, () => {
      const won = r() < 0.3;
      return { won, s: points(z() + (won ? 0.8 : 0)), other: r() < 0.2 };
    });
  const yes = (b: boolean) => (b ? "Yes" : "No");
  it.each([
    "Customer churned",
    "Lost customer",
    "Lost sale",
    "Not converted",
    "Competitor won",
    "Customer Lost?",
  ])("never takes a yes under %s for a sale", (head) => {
    const rows: Row[] = [["Lead Score", head], ...leads.map((x): Row => [x.s, yes(!x.won)])];
    let title: string;
    try {
      title = check(rows).verdict.title;
    } catch (e) {
      title = (e as Error).message;
    }
    expect(title).toMatch(/^(No outcome column|Which column says who was won)/);
  });
  it.each(["Signed", "Deal Closed", "Purchase", "Order placed", "Closed"])(
    "asks rather than use Customer Portal Access when %s is there too",
    (head) => {
      const x = check([
        ["Lead Score", head, "Customer Portal Access"],
        ...leads.map((y): Row => [y.s, yes(y.won), yes(y.other)]),
      ]);
      expect(x.verdict.kind).toBe("unclear");
    },
  );
  it.each(["Won", "Converted", "Is Customer", "Closed Won", "Became a customer", "Won?", "Sale"])(
    "still reads %s without asking",
    (head) => {
      const x = check([["Lead Score", head], ...leads.map((y): Row => [y.s, yes(y.won)])]);
      expect(beatsCoin(x.verdict)).toBe(true);
    },
  );
  /** Open leads score low. Counting them as lost makes a useless score look good. */
  const withOpen = (
    seed: number,
    won: string,
    lost: string,
    open: string,
    head: string,
    yesNo = false,
  ): Report => {
    const g = normals(seed),
      n = rng(seed + 1);
    return check([
      yesNo ? ["Lead Score", "Won", head] : ["Lead Score", head],
      ...Array.from({ length: 1500 }, (): Row => {
        const u = n(),
          end = u < 0.2 ? won : u < 0.6 ? lost : open;
        return [points(g() - (u >= 0.6 ? 1.2 : 0)), ...(yesNo ? [yes(u < 0.2)] : []), end];
      }),
    ]);
  };
  it.each([
    ["Is Open", "No", "No", "Yes"],
    ["Active", "No", "No", "Yes"],
    ["Stage", "Live", "", "Call back"],
    ["Pipeline Stage Name", "Onboarded", "Archived", "Negotiation"],
    ["Stage", "Live", "Ghosted", "Ringing back"],
  ])("does not count open leads as lost beside %s: %s, %s, %s", (head, won, lost, open) => {
    const x = withOpen(81, won, lost, open, head, true);
    expect(beatsCoin(x.verdict)).toBe(false);
  });
  it("tries every unknown status, not only all of them at once", () => {
    // One unknown word is a loss with low scores, the other an open lead with high ones. Together they cancel out.
    const wrong = DRAWS.filter((seed) => {
      const g = normals(seed),
        n = rng(seed + 1),
        x = check([
          ["Lead Score", "Lead Status"],
          ...Array.from({ length: 1500 }, (): Row => {
            const u = n(),
              end = u < 0.2 ? "Won" : u < 0.4 ? "Lost" : u < 0.7 ? "Bad timing" : "Parked";
            return [points(g() + (end === "Bad timing" ? -1 : end === "Parked" ? 1 : 0)), end];
          }),
        ]);
      return x.verdict.kind !== "unclear" && !beatsCoin(x.verdict);
    });
    expect(wrong).toEqual([]);
  });
  it("asks for dates when leads without one decide the answer", () => {
    const g = normals(91),
      n = rng(92),
      rows: Row[] = Array.from({ length: 1300 }, (_, i) => {
        const old = i < 600,
          won = n() < 0.3,
          born = Date.UTC(2026, 6, 1) + n() * 170 * DAY;
        return [
          points(g() + (old && won ? 1 : 0)),
          won ? "Won" : "Lost",
          old ? "" : iso(born),
          iso(Math.min(TODAY, born + (5 + n() * 50) * DAY)),
        ];
      }),
      x = check([["Lead Score", "Outcome", "Created Date", "Close Date"], ...rows]);
    expect(x.verdict.title).toBe("When were these leads created?");
    expect(x.verdict.detail).toContain('600 finished leads have no date in "Created Date"');
  });
  it("gives no single verdict when leads without a date tell another story", () => {
    // The old leads were moved over without a date. The score knew something then, and knows nothing now.
    const g = normals(95),
      n = rng(96),
      rows: Row[] = Array.from({ length: 1900 }, (_, i) => {
        const old = i < 1000,
          won = n() < 0.3;
        return [
          points(g() + (old && won ? 1 : 0)),
          won ? "Won" : "Lost",
          old ? "" : iso(START + n() * 500 * DAY),
        ];
      }),
      x = check([["Lead Score", "Outcome", "Created Date"], ...rows]);
    expect(x.verdict.title).toBe("When were these leads created?");
    expect(x.verdict.detail).toMatch(
      /picks the winner 7\d times in 100, and among those with a date [45]\d times/,
    );
  });
  it.each(["Discount Amount", "Estimated Value", "Refund Amount", "Tax Amount", "Potential Revenue"])(
    "takes the money from Amount, not from %s",
    (head) => {
      const x = check([
        ["Lead Score", "Outcome", head, "Amount"],
        ...leads.map((y): Row => [y.s, y.won ? "Won" : "Lost", 50 + (y.s % 7), 1000 + y.s]),
      ]);
      expect(x.money!.column).toBe("Amount");
    },
  );
  it("says which score it could not read", () => {
    expect(() =>
      check([
        ["Lead Score", "Outcome"],
        ["8/10", "Won"],
        ["3/10", "Lost"],
      ]),
    ).toThrow('"Lead Score" sounds like your score, but "8/10" could not be read');
  });
  it("takes a yes or no as the score when a person says so", () => {
    const x = check([["MQL", "Outcome"], ...leads.map((y): Row => [yes(y.s > 55), y.won ? "Won" : "Lost"])], {
      score: 0,
    });
    expect(beatsCoin(x.verdict)).toBe(true);
    expect(x.bands).toHaveLength(2);
  });
});

describe("files as they come out of Excel", () => {
  const text = "Lead Score;Outcome;Région\n10;Won;Köln\n20;Lost;Málaga\n",
    rows = parseCsv(text).rows;
  const utf16 = (little: boolean) => {
    const b = new Uint8Array(2 + text.length * 2),
      v = new DataView(b.buffer);
    v.setUint16(0, 0xfeff, little);
    [...text].forEach((c, i) => {
      v.setUint16(2 + 2 * i, c.charCodeAt(0), little);
    });
    return b;
  };
  it.each([
    ["UTF-8", new TextEncoder().encode(text)],
    ["UTF-8 with a mark", new TextEncoder().encode("\ufeff" + text)],
    ["UTF-16, little end first", utf16(true)],
    ["UTF-16, big end first", utf16(false)],
    ["the Windows character set", Uint8Array.from([...text], (c) => c.charCodeAt(0))],
  ])("reads %s", (_, bytes) => {
    expect(parseCsv(decode(bytes)).rows).toEqual(rows);
  });
  it("skips a title above the column names", () => {
    const t = parseCsv(
      "Leads by score\nRun by Sam, 3 May\n\nLead Score,Outcome,Source,Owner\n10,Won,Web,A\n20,Lost,Ads,B\n30,Lost,Web,A\n",
    );
    expect(t.headers).toEqual(["Lead Score", "Outcome", "Source", "Owner"]);
    expect(t.rows).toHaveLength(3);
  });
});

describe("what to do next, and how the score did last time", () => {
  const make = (skill: number, seed = 5, n = 1500): Report => {
    const r = rng(seed),
      z = normals(seed + 1);
    return check([
      ["Lead Score", "Outcome"],
      ...Array.from({ length: n }, (): Row => {
        const won = r() < 0.3;
        return [points(z() + (won ? skill : 0)), won ? "Won" : "Lost"];
      }),
    ]);
  };
  it("ends every answer with one thing to do", () => {
    expect(make(0.8).next).toMatch(/^Call the best-scored leads first\./);
    expect(make(0).next).toMatch(/^Stop sorting the call list by this score/);
    expect(make(-0.6).next).toMatch(/^Do not call by this score/);
    expect(make(3).next).toMatch(/^Get the score as it stood/);
    expect(toMarkdown(make(0.8))).toContain("**What to do:** Call the best-scored");
  });
  it("says how many more leads would settle a close call", () => {
    const x = make(0.15, 8, 300);
    expect(x.verdict.kind).toBe("cannot-tell");
    expect(x.next).toMatch(/about [\d,]+ more finished leads|a coin for now/);
  });
  it("notices that a score got worse, but not that it moved by luck", () => {
    const good = { result: make(0.9).result! };
    expect(sinceLast(good, make(0.2, 9))).toMatchObject({ worse: true });
    expect(sinceLast(good, make(0.9, 9))!.text).toContain("could be luck");
    expect(sinceLast({ result: make(0.2, 9).result! }, make(0.9))!.text).toContain("clearly got better");
  });
});

describe("columns that go on growing while a lead is worked", () => {
  const make = (heads: string[]): Report => {
    const r = rng(21),
      z = normals(22);
    return check([
      ["Lead Score", "Outcome", "Created Date", "Industry", ...heads],
      ...Array.from({ length: 1500 }, (_, i): Row => {
        const won = r() < 0.3;
        return [
          points(z()),
          won ? "Won" : "Lost",
          iso(START + i * 0.3 * DAY),
          ["Retail", "Health", "Software"][Math.floor(3 * r())]!,
          ...heads.map(() => Math.max(0, Math.round((won ? 6.5 : 5) + 2 * z()))),
        ];
      }),
    ]);
  };
  it("does not build a points table from them, and says so", () => {
    const heads = ["Number of Sales Activities", "Number of Pageviews", "Emails Opened", "Meetings Booked"],
      r = make(heads);
    // The first one says how much each lead was worked, so it is used for that.
    expect(r.columns.calls).toBe(heads[0]);
    expect(r.growing).toEqual(heads.slice(1));
    expect(r.challenger!.rules.map((x) => x.column)).toEqual(["Industry"]);
    expect(r.next).not.toContain("points table");
    expect(toMarkdown(r)).toContain('The table may not use "Number of Pageviews"');
  });
  it("uses them when their name says that they date from the first day", () => {
    const r = make(["Pageviews at creation"]);
    expect(r.growing).toEqual([]);
    expect(r.next).toContain('It uses "Pageviews at creation');
    expect(r.next).toContain("known the day a lead arrives");
  });
  it("leaves facts about the lead alone", () => {
    for (const h of ["Employees", "Lead Source", "Country", "Demo Requested", "Last Name", "First Page Seen"])
      expect(keepsGrowing(h), h).toBe(false);
  });
});

describe("files with only the leads above a cut-off", () => {
  const make = (over: number, skill: number): Report => {
    const r = rng(31),
      z = normals(32),
      rows: Row[] = [["Lead Score", "Outcome"]];
    while (rows.length < 1500) {
      const won = r() < 0.25,
        s = Math.max(0, Math.min(100, Math.round(50 + 18 * (z() + (won ? skill : 0)))));
      if (s >= over) rows.push([s, won ? "Won" : "Lost"]);
    }
    return check(rows);
  };
  it("says so, and does not advise on them", () => {
    const r = make(65, 0.7);
    expect(r.cutAt).toBe(65);
    expect(r.caveats.join()).toContain("No lead here scores below 65");
    if (r.verdict.kind === "barely") expect(r.next).toContain("Check again with every lead");
    expect(make(65, 0).next).toContain("Change nothing until then");
  });
  it("stays silent when scores thin out towards the lowest", () => {
    for (const skill of [0, 0.7]) expect(make(0, skill).cutAt).toBe(null);
  });
});

describe("high scores that were called more often", () => {
  const make = (seed: number, skill: number, follows: boolean): Report => {
    const r = rng(seed),
      z = normals(seed + 40);
    return check([
      ["Lead Score", "Outcome", "Times Called"],
      ...Array.from({ length: 1800 }, (): Row => {
        const s = z(),
          calls = 1 + Math.floor(3 * r()) + (follows && s > 0 ? 4 : 0),
          won = r() < 1 - (1 - 0.06 * Math.exp(skill * s)) ** calls;
        return [points(s), won ? "Won" : "Lost", calls];
      }),
    ]);
  };
  it("does not credit the score with it", () => {
    // By chance alone it happens in 1 of 40.
    expect(DRAWS.filter((s) => beatsCoin(make(s, 0, true).verdict)).length).toBeLessThanOrEqual(3);
    const r = make(100, 0, true);
    expect(r.verdict.title).toBe("Effort may explain it, not the score");
    expect(r.columns.calls).toBe("Times Called");
  });
  it("leaves a good score good", () => {
    const r = make(3, 0.8, true);
    expect(beatsCoin(r.verdict)).toBe(true);
    expect(r.caveats.join()).toContain("Among leads worked about as much");
    expect(make(3, 0.8, false).caveats).toEqual([]);
  });
});

describe("a score that stopped working lately", () => {
  const make = (seed: number, until: number): Report => {
    const r = rng(seed),
      z = normals(seed + 40);
    return check([
      ["Lead Score", "Outcome", "Created Date", "Close Date"],
      ...Array.from({ length: 2000 }, (_, i): Row => {
        const won = r() < 0.25,
          day = START + i * 0.3 * DAY;
        return [
          points(z() + (won && i < 2000 * until ? 0.9 : 0)),
          won ? "Won" : "Lost",
          iso(day),
          iso(day + (3 + 20 * r()) * DAY),
        ];
      }),
    ]);
  };
  it("gives no verdict for old and new leads together", () => {
    for (const until of [0.7, 0.85])
      for (const s of DRAWS.slice(0, 10))
        expect(make(s, until).verdict.title).toBe("The score changed over time");
    expect(make(100, 0.8).verdict.detail).toMatch(/newest \d+% of leads, those since 2026-\d\d-\d\d/);
  });
  it("hardly ever says so of a score that did not change", () => {
    expect(DRAWS.filter((s) => make(s, 1).verdict.kind === "unclear").length).toBeLessThanOrEqual(2);
  });
});

describe("a score that is only right at the very top", () => {
  const make = (seed: number, top: number): Report => {
    const r = rng(seed);
    return check([
      ["Lead Score", "Outcome"],
      ...Array.from({ length: 3000 }, (): Row => {
        const best = r() < 0.02;
        return [
          best ? 80 + Math.floor(20 * r()) : Math.floor(60 * r()),
          r() < (best ? top : 0.1) ? "Won" : "Lost",
        ];
      }),
    ]);
  };
  it("does not tell a team to drop it", () => {
    const found = DRAWS.map((s) => make(s, 0.5)).filter((r) => r.top);
    expect(found.length).toBeGreaterThanOrEqual(37);
    for (const r of found) {
      expect(r.verdict.title).toMatch(/at the very top$/);
      expect(r.next).toMatch(/^Call the \d+ best-scored leads first/);
    }
    expect(found.filter((r) => r.top!.leads < 150).length).toBeGreaterThanOrEqual(30);
  });
  it("does not see one where there is none", () => {
    expect(DRAWS.filter((s) => make(s, 0.1).top).length).toBeLessThanOrEqual(2);
  });
  it("knows the odds of so many wins", () => {
    expect(atLeast(0, 10, 0.3)).toBe(1);
    // scipy.stats.binom.sf(5, 20, 0.1) and binom.sf(29, 60, 0.4)
    expect(atLeast(6, 20, 0.1)).toBeCloseTo(0.0112531341, 8);
    expect(atLeast(30, 60, 0.4)).toBeCloseTo(0.0746, 3);
  });
});

describe("few or oddly named companies", () => {
  const make = (firms: number, each: number, head: string, filled = 1): Report => {
    const r = rng(8),
      z = normals(9),
      rows: Row[] = [["Email", head, "Lead Score", "Outcome"]];
    for (let c = 0; c < firms; c++) {
      const won = r() < 0.35,
        s = z();
      for (let k = 0; k < each; k++)
        rows.push([
          filled < 1 ? `p${k}@corp${c}.example` : "",
          r() < filled ? `Corp ${c}` : "",
          points(0.9 * s + 0.4 * z()),
          won ? "Won" : "Lost",
        ]);
    }
    return check(rows);
  };
  it("does not judge a score on 25 companies", () => {
    const r = make(25, 14, "Company");
    expect(r.verdict).toMatchObject({ kind: "not-enough-data", title: "Not enough companies yet" });
    expect(r.challenger).toBe(null);
  });
  it.each(["Firm", "Client", "Customer Name", "Company Name"])("reads them from %s", (head) => {
    expect(make(120, 6, head).columns.company).toBe(head);
  });
  it("goes by the email address where the company is blank", () => {
    const r = make(150, 6, "Company Name", 0.07);
    expect(r.columns.company).toBe("Email");
    expect(r.warnings.join()).toContain("come from 150 companies");
  });
  it("does not take a kind of business for a company", () => {
    const r = rng(4);
    const x = check([
      ["Lead Score", "Outcome", "Business"],
      ...Array.from({ length: 400 }, (_, i): Row => [
        Math.floor(100 * r()),
        r() < 0.3 ? "Won" : "Lost",
        ["Retail", "Health", "Software"][i % 3]!,
      ]),
    ]);
    expect(x.columns.company).toBe(null);
    expect(x.verdict.kind).not.toBe("not-enough-data");
  });
});

describe("signs that a lead is still open, beside a plain no", () => {
  const make = (
    head: string,
    open: (r: () => number) => string,
    lost: (r: () => number) => string,
  ): Report => {
    const r = rng(12),
      z = normals(13);
    return check([
      ["Lead Score", "Won", head],
      ...Array.from({ length: 1500 }, (): Row => {
        const u = r(),
          is = u < 0.35 ? "open" : u < 0.53 ? "won" : "lost";
        return [
          points(z() - (is === "open" ? 1.2 : 0)),
          is === "won" ? "Yes" : "No",
          is === "open" ? open(r) : is === "won" ? "" : lost(r),
        ];
      }),
    ]);
  };
  it.each<[string, string, string]>([
    ["Next Step", "Send quote", ""],
    ["Next follow-up date", "2027-02-01", ""],
    ["Lead Status", "Nurture", "No response"],
  ])("asks when %s shows it", (head, open, lost) => {
    const r = make(
      head,
      (x) => (head === "Lead Status" && x() < 0.1 ? "Contacted" : open),
      (x) => (head === "Lead Status" && x() < 0.4 ? "Chose another" : lost),
    );
    expect(r.verdict).toMatchObject({ kind: "unclear", title: "Which leads were lost?" });
  });
});
