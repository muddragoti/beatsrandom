import type { Challenger, Report, VerdictKind } from "./types.js";
import { capacityAt } from "./lift.js";
import { answered, picks, span } from "./verdict.js";

/** Everything the card is allowed to know: a few totals and a verdict. No column names, no cell values. */
export interface ShareFacts {
  kind: VerdictKind;
  title: string;
  picks: number;
  range: string;
  leads: number;
  wins: number;
  topFifth: number;
  /** The best-scored fifth's share of the money won, in percent. */
  money: number | null;
  /** The scores are known to be from the day each lead arrived. */
  dayOne: boolean;
  /** What the big number leaves out, in words that name no column and no value. */
  but: string;
}

/** The card's headline for a score that falls apart without its most common value. */
export const ONE_SCORE = "It only knows one common score";

export function shareFacts(r: Report): ShareFacts | null {
  if (!r.result || !answered(r)) return null;
  return {
    kind: r.verdict.kind,
    // The report names the common score. The card must not, because that is a value from the file.
    title: r.verdict.title.startsWith("It only knows") ? ONE_SCORE : r.verdict.title,
    picks: picks(r.result.auc),
    range: span(r.result.low, r.result.high),
    leads: r.leads,
    wins: r.wins,
    topFifth: Math.round((100 * capacityAt(r.capacity, 0.2).found) / r.wins),
    money: r.money ? Math.round(100 * r.money.share) : null,
    dayOne: r.rebuilt?.certain === true,
    but: r.exceptions.length
      ? `Not for ${r.exceptions.length} of ${r.segments.length + r.segmentsLeftOut} groups of leads`
      : r.verdict.kind === "buyers-untested"
        ? r.verdict.title.includes("called")
          ? "Most lost leads were never called"
          : "Measured against leads marked as a bad fit"
        : r.verdict.kind === "fit-not-buyers"
          ? r.verdict.title.startsWith("It only knows")
            ? "Measured without one very common score"
            : "Measured among leads that were worked"
          : r.verdict.kind === "groups-not-leads"
            ? "Measured among leads of the same group"
            : r.verdict.kind === "called-not-buyers"
              ? "Measured among leads that were called"
              : r.verdict.kind === "calls-or-score"
                ? "High scores also got more calls"
                : r.verdict.kind === "groups-or-score"
                  ? "Groups of leads may explain it"
                  : r.top
                    ? `Except for the best-scored ${Math.max(1, Math.round((100 * r.top.leads) / r.leads))}%`
                    : "",
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const int = (n: number) => n.toLocaleString("en-US");

/** The card has room for about 24 letters of title in one line. A longer one is broken where the halves are most alike. */
function twoLines(title: string): string[] {
  if (title.length <= 24) return [title];
  const words = title.split(" ");
  const cut = words
    .slice(1)
    .map((_, i) => [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")])
    .sort((a, b) => Math.max(...a.map((x) => x.length)) - Math.max(...b.map((x) => x.length)))[0];
  return cut ?? [title];
}

const ASKED = "Does our lead score beat a coin flip?";
const MEANS = ["times in 100 it ranks a lead you won", "above one you lost. A coin gets 50."] as const;
const DASHED = "Dashed line: where a coin would stop";
const HOLDS = "Holds if scores are from the day each lead arrived";
const WIDE = 0.59,
  WIDE_BOLD = 0.72;

/** A 1200 by 630 picture for posts and slides. `fontFace` may carry an embedded @font-face rule. */
export function shareSvg(f: ShareFacts, options: { fontFace?: string; invented?: boolean } = {}): string {
  const { fontFace = "", invented = false } = options;
  const coins: string[] = [];
  for (let i = 0; i < 100; i++) {
    const x = 716 + (i % 10) * 44,
      y = 97 + Math.floor(i / 10) * 44;
    coins.push(
      i < f.picks
        ? `<circle cx="${x}" cy="${y}" r="17" fill="#2447d6"/>`
        : `<circle cx="${x}" cy="${y}" r="15.5" fill="none" stroke="#b9c0d4" stroke-width="3"/>`,
    );
  }
  // Without its own font the card gets whatever the computer has. On Linux that is often a wide one, so the lines
  // are set small enough for that. `em` is the width of an average letter there.
  const fit = (size: number, text: string, em: number, room = 584) =>
    fontFace ? size : Math.min(size, Math.floor(room / (text.length * em)));
  // About 50 letters fit beside the coins at the usual size. Longer lines are set smaller.
  const small = (y: number, text: string) =>
    `<text x="64" y="${y}" font-size="${fit(Math.min(24, Math.floor((24 * 50) / text.length)), text, WIDE)}" fill="#55607f">${text}</text>`;
  const lines = twoLines(f.title),
    title = lines
      .map((l, i) =>
        lines.length === 1
          ? `<text x="64" y="176" font-size="${fit(50, l, WIDE_BOLD)}" font-weight="700">${esc(l)}</text>`
          : `<text x="64" y="${160 + 48 * i}" font-size="${Math.min(...lines.map((x) => fit(43, x, WIDE_BOLD)))}" font-weight="700">${esc(l)}</text>`,
      )
      .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="Gabarito, 'Segoe UI', system-ui, sans-serif" fill="#16203f" role="img" aria-label="${esc(f.title)}. Shown a lead you won and one you lost, it ranks the winner higher ${f.picks} times in 100. A coin gets 50.">
${fontFace ? `<style>${fontFace}</style>\n` : ""}<rect width="1200" height="630" fill="#fff"/><rect x="664" width="536" height="630" fill="#eef1fa"/>
<text x="64" y="104" font-size="${fit(30, ASKED, WIDE)}" font-weight="500" fill="#55607f">${ASKED}</text>
${title}
<text x="58" y="362" font-size="190" font-weight="700" fill="#2447d6">${f.picks}</text>
<text x="64" y="408" font-size="${fit(27, MEANS[0], WIDE)}" font-weight="500">${MEANS[0]}</text>
<text x="64" y="440" font-size="${fit(27, MEANS[0], WIDE)}" font-weight="500">${MEANS[1]}</text>
${small(478, `Likely range ${f.range}, from ${int(f.leads)} leads and ${int(f.wins)} wins`)}
${NO_PAYOFF.includes(f.kind) ? "" : small(510, f.money === null ? `The best-scored 20% of leads hold ${f.topFifth}% of wins` : `The best-scored 20% hold ${f.topFifth}% of wins, ${f.money}% of the money`)}${f.but ? `\n<text x="64" y="544" font-size="${fit(24, f.but, WIDE)}" fill="#8f4216" font-weight="500">${esc(f.but)}</text>` : ""}
<text x="64" y="590" font-size="26" font-weight="700">beatsrandom${invented ? `<tspan dx="16" font-size="24" fill="#8f4216" font-weight="500">Invented example data</tspan>` : ""}</text>
${coins.join("")}
<line x1="690" x2="1138" y1="295" y2="295" stroke="#b5561f" stroke-width="4" stroke-dasharray="10 7"/>
<text x="716" y="566" font-size="${fit(24, DASHED, WIDE, 460)}" fill="#8f4216" font-weight="500">${DASHED}</text>
${f.dayOne ? "" : `<text x="716" y="598" font-size="${fit(20, HOLDS, WIDE, 460)}" fill="#55607f">${HOLDS}</text>\n`}</svg>`;
}

/** "a, b and c". */
export const listed = (x: string[]): string =>
  x.length < 3 ? x.join(" and ") : `${x.slice(0, -1).join(", ")} and ${x.at(-1)}`;

/** "a to b", or one value when both ends print the same. */
export const between = (low: number, high: number, show: (x: number) => string): string =>
  show(low) === show(high) ? show(low) : `${show(low)} to ${show(high)}`;

/** The verdict on a score that only looks good because its leads were worked harder. */
export const EFFORT = "Effort explains it, not the score";

/** Nor has a score that owes its wins to something else, or one that knew the answer, a pay-off worth showing. */
const NO_PAYOFF = ["too-good", "too-bad", "groups-not-leads", "called-not-buyers"];
export const payoff = (r: Report): boolean => !NO_PAYOFF.includes(r.verdict.kind);

/** What the big number counts. Without this, "71 in 100" is easily read as 71 sales from 100 calls. */
export const pairText =
  "Shown a lead you won and one you lost, it ranks the winner higher this many times in 100.";

/** The win rates a team knows, beside the figure it does not. */
export function rateText(r: Report): string {
  const b = r.bands[0];
  if (!b || !payoff(r)) return "";
  const all = r.wins / r.leads;
  return `${r.bandsAre === "tenths" ? "Of the best-scored tenth of leads" : `Of leads with the best score, "${b.label}",`} ${pc(b.rate)} were won. Of all leads, ${pc(all)}.`;
}

/** Which day the scores are from, when they were put back. */
export function dayText(r: Report): string {
  const x = r.rebuilt;
  if (!x) return "";
  const out = [
    x.decided ? `${int(x.decided)} won or lost by then` : "",
    x.cut ? `${int(x.cut)} whose history no longer reaches back that far` : "",
    x.undated ? `${int(x.undated)} without a created date` : "",
  ].filter(Boolean);
  return `These are the scores each lead had ${x.days === 1 ? "one day" : `${x.days} days`} after it was created, from the history file. ${int(x.changed)} of ${int(x.compared)} have changed since.${out.length ? ` Left out: ${listed(out)}.` : ""}`;
}

/** Which of two scores to use. */
export function versusText(r: Report): string {
  const v = r.versus;
  if (!v) return "";
  const mine = `"${r.columns.score}"`,
    other = `"${v.column}"`,
    [a, b] = [picks(v.score.auc), picks(v.other.auc)];
  const both = `on the ${int(v.leads)} leads that have both`,
    figures = `${a} in 100 for ${mine}, ${b} for ${other}`,
    turned = v.turned.length
      ? ` In ${listed(v.turned.map((x) => `"${x}"`))}, 1 was taken for the best, because low numbers win more often there.`
      : "";
  if (r.rebuilt)
    return `This is not a fair race, so no winner is named. ${mine} holds the scores of the day each lead arrived. ${other} was not put back, so it may have seen how deals ended. It is ${figures}, ${both}.${turned}`;
  const fair =
    " This is fair only if both are from the day each lead arrived. A score worked out today has seen how deals ended.";
  if (v.better)
    return `${v.better === "other" ? other : mine} is clearly better ${both}: ${Math.max(a, b)} in 100 against ${Math.min(a, b)}.${turned}${fair}`;
  if (v.ahead)
    return `${v.ahead === "other" ? other : mine} is ahead ${both}, with ${Math.max(a, b)} in 100 against ${Math.min(a, b)}. That does not make it better. A closer look at it says: ${v.doubt}${turned}`;
  return `There is no clear difference ${both}: ${figures}.${v.doubt ? ` ${v.doubt}` : ""}${Math.max(v.score.low, v.other.low) <= 0.5 ? " And neither clearly beats a coin." : ""}${turned}${fair}`;
}

const pc = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function toMarkdown(r: Report): string {
  const o: string[] = [
    "# Does our lead score beat a coin flip?",
    "",
    `**${r.verdict.title}.** ${r.verdict.detail}`,
    "",
    ...(r.next ? [`**What to do:** ${r.next}`, ""] : []),
    ...r.caveats.flatMap((c) => [`> ${c}`, ""]),
  ];
  o.push(`${int(r.leads)} finished leads, ${int(r.wins)} won, ${int(r.losses)} lost.`);
  if (r.excluded.length)
    o.push(`Left out: ${r.excluded.map((e) => `${int(e.count)} (${e.reason})`).join("; ")}.`);
  o.push("", columnsText(r), "", countedText(r));
  if (r.rebuilt) o.push("", dayText(r));
  const young = settledText(r);
  if (young) o.push("", young);
  if (r.result && answered(r)) {
    o.push(
      "",
      `Shown a lead you won and one you lost, it ranks the winner higher **${picks(r.result.auc)} times in 100** (likely range ${span(r.result.low, r.result.high)}). AUC ${r.result.auc.toFixed(3)}, 95% interval ${between(r.result.low, r.result.high, (x) => x.toFixed(3))}.`,
    );
    const c = capacityAt(r.capacity, 0.2);
    if (payoff(r))
      o.push(
        "",
        rateText(r),
        "",
        `Working the best-scored 20% of leads finds ${Math.round(c.found)} of ${int(r.wins)} wins (range ${between(c.low, c.high, (x) => String(Math.round(x)))}). Random order finds ${Math.round(c.random)}.${r.money ? ` ${moneyText(r)}` : ""}`,
      );
    o.push(
      "",
      "## Win rate by score",
      "",
      "| Score | Leads | Wins | Win rate | Against average |",
      "|---|---:|---:|---:|---:|",
    );
    for (const b of r.bands)
      o.push(
        `| ${cell(b.label)} | ${int(Math.round(b.leads))} | ${int(Math.round(b.wins))} | ${pc(b.rate, 1)} | ${b.lift.toFixed(2)}x |`,
      );
  }
  if (r.leaks.length) {
    o.push("", "## Columns that may know the answer already", "");
    for (const l of r.leaks)
      o.push(
        `- **${cell(l.column)}** (${{ leak: "very likely", check: "check", same: "the outcome again" }[l.level]}): ${l.reason}`,
      );
  }
  if (!answered(r)) return finish(o, r);
  if (r.versus) o.push("", "## Against another score", "", versusText(r));
  if (r.challenger) {
    const c = r.challenger;
    o.push(
      "",
      "## A simple points table, tested on leads it never saw",
      "",
      `Your score: ${picks(c.score.auc)} in 100. Points table: ${picks(c.challenger.auc)} in 100. ${challengerText(r)}`,
      "",
      `${splitText(c)} Difference ${(c.difference * 100).toFixed(1)}, range ${between(c.differenceLow, c.differenceHigh, (x) => (x * 100).toFixed(1))}, p = ${c.pValue < 0.001 ? "under 0.001" : c.pValue.toFixed(3)}.`,
      ...(r.growing.length ? ["", growingText(r)] : []),
      "",
      "| Column | Value | Points |",
      "|---|---|---:|",
    );
    for (const x of c.rules)
      for (const b of x.bands)
        o.push(`| ${cell(x.column)} | ${cell(b.label)} | ${b.points > 0 ? "+" : ""}${b.points} |`);
  }
  if (r.cohorts.length) {
    o.push(
      "",
      "## Over time",
      "",
      trendText(r),
      "",
      "| Created | Leads | Wins | Picks in 100 | Range |",
      "|---|---:|---:|---:|---|",
    );
    for (const c of r.cohorts)
      o.push(
        `| ${c.label}${c.immature ? ", too recent" : ""} | ${int(c.leads)} | ${int(c.wins)} | ${c.result ? picks(c.result.auc) : ""} | ${c.result ? span(c.result.low, c.result.high) : "too few results"} |`,
      );
  }
  const seg = r.segments.filter((s) => s.result);
  if (seg.length) {
    o.push(
      "",
      "## By group",
      "",
      segmentText(r),
      "",
      "| Group | Leads | Wins | Picks in 100 | Range | Clearly different |",
      "|---|---:|---:|---:|---|---|",
    );
    for (const s of seg)
      o.push(
        `| ${cell(s.name)} | ${int(s.leads)} | ${int(s.wins)} | ${picks(s.result!.auc)} | ${span(s.result!.low, s.result!.high)} | ${s.flagged ? "yes" : s.adjustedP === null ? "too few to compare" : "not shown"} |`,
      );
  }
  return finish(o, r);
}
function finish(o: string[], r: Report): string {
  if (r.warnings.length) o.push("", "## Notes", "", ...r.warnings.map((w) => `- ${w}`));
  return o.join("\n") + "\n";
}

/** What the points table result means, read together with the main verdict. */
export function challengerText(r: Report): string {
  const c = r.challenger;
  if (!c) return "";
  if (r.verdict.kind === "too-good" || r.verdict.kind === "too-bad")
    return "Your score seems to have changed after deals were decided, so comparing the two is not fair. The points table shows what is realistic from information known earlier.";
  // The verdict compares like with like. A points table cannot, so here both are taken as they are.
  const plain =
      ["groups-not-leads", "groups-or-score", "calls-or-score"].includes(r.verdict.kind) ||
      r.verdict.title === EFFORT,
    all = plain ? "Here both are measured over all leads. " : "";
  if (c.verdict === "no-clear-difference") return `${all}There is no clear difference between them.`;
  if (c.verdict === "challenger-wins")
    return c.challenger.low > 0.5
      ? `${all}The points table is clearly better, and anyone can read it.`
      : `${all}The points table did better, but neither is clearly ahead of a coin.`;
  if (plain) return `${all}The points table did worse. That does not change the verdict on your score.`;
  if (c.score.low > 0.5 && r.result && r.result.low > 0.5) return "Your score is clearly better. Keep it.";
  return "The points table did worse. That does not make your score good, because it is not clearly ahead of a coin.";
}

/** Which columns the points table was not allowed to use, and what to do if that was wrong. */
export function growingText(r: Report): string {
  const g = r.growing;
  if (!g.length) return "";
  const some = g.slice(0, 4).map((x) => `"${x}"`);
  return `The table may not use ${listed(g.length > 4 ? [...some, `${g.length - 4} more`] : some)}. Such figures go on growing while a lead is worked, so won leads have more of them. If yours were saved the day the lead arrived, say so in the column's name, as in "${g[0]} at creation", and check again.`;
}

/** Which columns were read, dates included: a wrong date column changes which leads are too new to judge. */
export function columnsText(r: Report): string {
  const { score, outcome, lost, created, closed, company } = r.columns;
  const converted = /convert/i.test(outcome ?? "")
    ? ' So "won" here means converted, which may come before a sale.'
    : "";
  return `Read ${listed([`"${score}" as the score`, `"${outcome}" as the outcome`, ...(lost ? [`"${lost}" for who was lost`] : []), ...(created ? [`"${created}" as the date created`] : []), ...(closed ? [`"${closed}" as the date won or lost`] : []), ...(company ? [`"${company}" to see which leads belong to one company`] : [])])}.${converted}`;
}

/** Which values counted as won and as lost. A word on the wrong side changes everything, so it is always shown. */
export function countedText(r: Report): string {
  const { won, lost } = r.counted,
    from = r.columns.lost ? ` in "${r.columns.lost}"` : "";
  const say = (x: { value: string; leads: number }[]) => {
    const some = x.slice(0, 4).map((v) => {
      const plain = ["any value", "blank", "everyone else"].includes(v.value);
      return `${plain ? v.value : `"${v.value}"`} (${int(v.leads)})`;
    });
    return x.length ? listed(x.length > 4 ? [...some, `${x.length - 4} more`] : some) : "nothing";
  };
  return `Counted as won: ${say(won)} in "${r.columns.outcome}". Counted as lost: ${say(lost)}${from}.`;
}

/** Deals are not all the same size. A score can find many of them and still miss the big ones. */
export function moneyText(r: Report): string {
  const m = r.money;
  if (!m) return "";
  return `By "${m.column}", the best-scored 20% of leads hold ${pc(m.share)} of the money won (likely range ${between(m.low, m.high, (x) => pc(x))}).`;
}

/** Whether the score changed between older and newer leads. */
export function trendText(r: Report): string {
  const t = r.cohortTrend;
  if (!t) return "Each row is the leads created in that period.";
  return `The older half of leads scored ${picks(t.early.auc)} and the newer half ${picks(t.late.auc)}. ${t.pValue < 0.05 ? "That is unlikely to be luck alone." : "A gap that size could be luck."}`;
}

/** How the leads were divided for that test, and who was left out. */
export function splitText(c: Challenger): string {
  if (c.split === "random")
    return `There were too few created dates to divide leads by age, so they were split at random: ${int(c.trainLeads)} to learn from and ${int(c.testLeads)} to test on. A split by date is a harder and fairer test.`;
  const out = [
    c.undated ? `${int(c.undated)} without a created date` : "",
    c.tooNew ? `${int(c.tooNew)} too new to judge` : "",
  ]
    .filter(Boolean)
    .join(" and ");
  return `The table learned from the ${int(c.trainLeads)} oldest leads. Both were then tested on the ${int(c.testLeads)} newest, which the table never saw.${out ? ` Left out: ${out}.` : ""}`;
}

/** What may be said about groups. "Not shown to differ" is not the same as "the same". */
export function segmentText(r: Report): string {
  const tested = r.segments.filter((s) => s.adjustedP !== null),
    odd = tested.filter((s) => s.flagged);
  const more = r.segmentsLeftOut
    ? ` ${int(r.segmentsLeftOut)} more ${r.segmentsLeftOut === 1 ? "group is" : "groups are"} neither compared nor listed.`
    : "";
  if (tested.length === 0)
    return `Every group has too few results to compare. Each needs at least 10 wins and 10 losses.${more}`;
  const few =
    (tested.length < r.segments.length ? " Groups with too few results were not compared." : "") + more;
  if (odd.length === 0)
    return `No group is clearly different from the rest. Small groups can hide real differences, so this does not prove they are the same.${few}`;
  return `The score behaves differently for ${listed(odd.map((s) => `${s.name} (${picks(s.result!.auc)})`))}. ${odd.length < tested.length ? "The other groups are not clearly different from the rest." : ""}${few}`.trim();
}

/** What was done about leads too new to judge. Empty when there are none. */
export function settledText(r: Report): string {
  const m = r.maturity;
  if (!m || m.immatureLeads === 0) return "";
  const who = `${int(m.immatureLeads)} ${m.immatureLeads === 1 ? "lead is" : "leads are"} younger than the ${int(Math.round(m.p90Days))} days that nine in ten wins take, so some of their wins have not happened yet.`;
  if (m.setAside)
    return `${who} They are left out of this report${m.undated ? `, and so ${m.undated === 1 ? "is 1 lead" : `are ${int(m.undated)} leads`} without a created date` : ""}.${m.everyone && answered(r) ? ` With them it would have been ${picks(m.everyone.auc)} in 100.` : ""}`;
  return `${who}${m.matured ? ` Without them the score picks ${picks(m.matured.auc)} in 100.` : ""}`;
}
