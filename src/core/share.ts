import type { Report, VerdictKind } from "./types.js";
import { capacityAt } from "./lift.js";
import { picks } from "./verdict.js";

/** Everything the card is allowed to know: eight numbers and a verdict. No column names, no cell values. */
export interface ShareFacts {
  kind: VerdictKind; title: string; picks: number; low: number; high: number; leads: number; wins: number; topFifth: number;
}

export function shareFacts(r: Report): ShareFacts | null {
  if (!r.result || r.verdict.kind === "not-enough-data") return null;
  return {
    kind: r.verdict.kind, title: r.verdict.title, picks: picks(r.result.auc), low: picks(r.result.low), high: picks(r.result.high),
    leads: r.leads, wins: r.wins, topFifth: Math.round((100 * capacityAt(r.capacity, 0.2).found) / r.wins),
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const int = (n: number) => n.toLocaleString("en-US");

/** A 1200 by 630 picture for posts and slides. `fontFace` may carry an embedded @font-face rule. */
export function shareSvg(f: ShareFacts, options: { fontFace?: string; invented?: boolean } = {}): string {
  const { fontFace = "", invented = false } = options;
  const coins: string[] = [];
  for (let i = 0; i < 100; i++) {
    const x = 716 + (i % 10) * 44, y = 97 + Math.floor(i / 10) * 44;
    coins.push(i < f.picks
      ? `<circle cx="${x}" cy="${y}" r="17" fill="#2447d6"/>`
      : `<circle cx="${x}" cy="${y}" r="15.5" fill="none" stroke="#b9c0d4" stroke-width="3"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="Gabarito, 'Segoe UI', system-ui, sans-serif" fill="#16203f" role="img" aria-label="${esc(f.title)}. The score picks the winner ${f.picks} times in 100. A coin gets 50.">
${fontFace ? `<style>${fontFace}</style>\n` : ""}<rect width="1200" height="630" fill="#fff"/><rect x="664" width="536" height="630" fill="#eef1fa"/>
<text x="64" y="104" font-size="30" font-weight="500" fill="#55607f">Does our lead score beat a coin flip?</text>
<text x="64" y="176" font-size="50" font-weight="700">${esc(f.title)}</text>
<text x="58" y="372" font-size="196" font-weight="700" fill="#2447d6">${f.picks}</text>
<text x="64" y="426" font-size="30" font-weight="500">winners picked in 100 tries. A coin gets 50.</text>
<text x="64" y="470" font-size="24" fill="#55607f">Likely range ${f.low} to ${f.high}, from ${int(f.leads)} leads and ${int(f.wins)} wins</text>
<text x="64" y="506" font-size="24" fill="#55607f">The best-scored 20% of leads hold ${f.topFifth}% of wins</text>
<text x="64" y="574" font-size="26" font-weight="700">beatsrandom</text>${invented ? `\n<text x="232" y="574" font-size="24" fill="#8f4216" font-weight="500">Invented example data</text>` : ""}
${coins.join("")}
<line x1="690" x2="1138" y1="295" y2="295" stroke="#b5561f" stroke-width="4" stroke-dasharray="10 7"/>
<text x="716" y="566" font-size="24" fill="#8f4216" font-weight="500">Dashed line: where a coin would stop</text>
</svg>`;
}

const pc = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function toMarkdown(r: Report): string {
  const o: string[] = ["# Does our lead score beat a coin flip?", "", `**${r.verdict.title}.** ${r.verdict.detail}`, ""];
  o.push(`${int(r.leads)} finished leads, ${int(r.wins)} won, ${int(r.losses)} lost.`);
  if (r.excluded.length) o.push(`Left out: ${r.excluded.map((e) => `${int(e.count)} (${e.reason})`).join("; ")}.`);
  if (r.result && r.verdict.kind !== "not-enough-data") {
    o.push("", `Picks the winner **${picks(r.result.auc)} times in 100** (likely range ${picks(r.result.low)} to ${picks(r.result.high)}). AUC ${r.result.auc.toFixed(3)}, 95% interval ${r.result.low.toFixed(3)} to ${r.result.high.toFixed(3)}.`);
    const c = capacityAt(r.capacity, 0.2);
    o.push("", `Working the best-scored 20% of leads finds ${Math.round(c.found)} of ${int(r.wins)} wins (range ${Math.round(c.low)} to ${Math.round(c.high)}). Random order finds ${Math.round(c.random)}.`);
    o.push("", "## Win rate by score", "", "| Score | Leads | Wins | Win rate | Against average |", "|---|---:|---:|---:|---:|");
    for (const b of r.bands) o.push(`| ${cell(b.label)} | ${int(Math.round(b.leads))} | ${int(Math.round(b.wins))} | ${pc(b.rate, 1)} | ${b.lift.toFixed(2)}x |`);
  }
  if (r.leaks.length) {
    o.push("", "## Columns that may know the answer already", "");
    for (const l of r.leaks) o.push(`- **${cell(l.column)}** (${l.level === "leak" ? "very likely" : "check"}): ${l.reason}`);
  }
  if (r.challenger) {
    const c = r.challenger;
    o.push("", "## A simple points table, tested on leads it never saw", "",
      `Your score: ${picks(c.score.auc)} in 100. Points table: ${picks(c.challenger.auc)} in 100. ${challengerText(r)}`, "",
      `Learned from ${int(c.trainLeads)} ${c.split === "time" ? "earlier" : "randomly chosen"} leads, tested on ${int(c.testLeads)} ${c.split === "time" ? "later" : "other"} leads. Difference ${(c.difference * 100).toFixed(1)}, range ${(c.differenceLow * 100).toFixed(1)} to ${(c.differenceHigh * 100).toFixed(1)}, p = ${c.pValue < 0.001 ? "under 0.001" : c.pValue.toFixed(3)}.`,
      "", "| Column | Value | Points |", "|---|---|---:|");
    for (const x of c.rules) for (const b of x.bands) o.push(`| ${cell(x.column)} | ${cell(b.label)} | ${b.points > 0 ? "+" : ""}${b.points} |`);
  }
  const seg = r.segments.filter((s) => s.result);
  if (seg.length) {
    o.push("", "## By segment", "", "| Segment | Leads | Wins | Picks in 100 | Range | Clearly different |", "|---|---:|---:|---:|---|---|");
    for (const s of seg) o.push(`| ${cell(s.name)} | ${int(s.leads)} | ${int(s.wins)} | ${picks(s.result!.auc)} | ${picks(s.result!.low)} to ${picks(s.result!.high)} | ${s.flagged ? "yes" : "no"} |`);
  }
  if (r.warnings.length) o.push("", "## Notes", "", ...r.warnings.map((w) => `- ${w}`));
  return o.join("\n") + "\n";
}

/** One sentence on the points table, read together with the main verdict. */
export function challengerText(r: Report): string {
  const c = r.challenger;
  if (!c) return "";
  if (r.verdict.kind === "too-good") return "Your score wins, but it seems to know the answer already. The points table shows what is realistic from information known earlier.";
  if (c.verdict === "no-clear-difference") return "The gap is too small to call.";
  if (c.verdict === "score-wins") return "Your score is clearly better. Keep it.";
  return c.challenger.low > 0.5 ? "The points table is clearly better, and anyone can read it." : "The points table did better, but neither is clearly ahead of a coin.";
}
