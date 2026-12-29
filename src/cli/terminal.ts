import {
  answered,
  capacityAt,
  challengerText,
  columnsText,
  countedText,
  dayText,
  growingText,
  moneyText,
  pairText,
  payoff,
  picks,
  rateText,
  segmentText,
  settledText,
  span,
  splitText,
  trendText,
  versusText,
  type Report,
} from "../core/index.js";

export interface Paint {
  score(s: string): string;
  coin(s: string): string;
  bold(s: string): string;
  dim(s: string): string;
}
const wrap = (code: string) => (s: string) => `\u001b[${code}m${s}\u001b[0m`;
export const COLOR: Paint = { score: wrap("94"), coin: wrap("33"), bold: wrap("1"), dim: wrap("2") };
export const PLAIN: Paint = { score: (s) => s, coin: (s) => s, bold: (s) => s, dim: (s) => s };

const int = (n: number) => Math.round(n).toLocaleString("en-US");

function fold(text: string, indent = 2, width = 78): string {
  const pad = " ".repeat(indent),
    out: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    if (line && line.length + w.length + 1 > width - indent) {
      out.push(pad + line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(pad + line);
  return out.join("\n");
}

export function render(r: Report, p: Paint): string {
  const o: string[] = ["", `  ${p.bold(r.verdict.title)}`, fold(r.verdict.detail), ""];
  if (r.next) o.push(fold(`What to do: ${r.next}`), "");
  for (const c of r.caveats) o.push(p.coin(fold(c)), "");
  if (r.result && answered(r)) {
    const n = picks(r.result.auc);
    for (let row = 0; row < 10; row++) {
      const cells = Array.from({ length: 10 }, (_, i) => (row * 10 + i < n ? p.score("●") : p.dim("○"))).join(
        " ",
      );
      const note = [
        "",
        `Your score   ${p.bold(p.score(String(n)))} in 100`,
        `A coin       ${p.coin("50")} in 100`,
        `Likely range ${span(r.result.low, r.result.high)}`,
        "",
        "",
        "",
        "",
        "",
        "",
      ][row]!;
      o.push(`  ${cells}   ${note}`.trimEnd());
      if (row === 4) o.push(`  ${p.coin("- - - - - - - - - -")}   ${p.dim("a coin stops here")}`);
    }
    const c = capacityAt(r.capacity, 0.2);
    o.push("", fold(pairText), "");
    if (payoff(r))
      o.push(
        fold(rateText(r)),
        "",
        fold(
          `Call the best-scored ${int(c.leads)} leads (20%) and you reach ${int(c.found)} of ${int(r.wins)} wins. In random order you would reach ${int(c.random)}.${r.money ? ` ${moneyText(r)}` : ""}`,
        ),
        "",
      );
    const wide = Math.max(...r.bands.map((b) => b.label.length));
    const top = Math.max(...r.bands.map((b) => b.rate)) || 1;
    o.push(`  ${p.bold("Win rate by score")}`);
    for (const b of r.bands)
      o.push(
        `  ${b.label.padEnd(wide)}  ${p.score("█".repeat(Math.round((b.rate / top) * 30)) || "▏")} ${(b.rate * 100).toFixed(1)}%`,
      );
  }
  o.push(
    "",
    p.dim(
      fold(
        `From ${int(r.leads)} finished leads, ${int(r.wins)} won.${r.excluded.map((e) => ` Left out ${int(e.count)}: ${e.reason}.`).join("")}`,
      ),
    ),
  );
  if (r.leaks.length) {
    o.push("", `  ${p.bold("Columns that may know the answer already")}`);
    for (const l of r.leaks) o.push(fold(`${l.column}: ${l.reason}`));
  }
  if (r.versus) o.push("", `  ${p.bold(`Against "${r.versus.column}"`)}`, fold(versusText(r)));
  if (r.challenger) {
    const c = r.challenger;
    o.push(
      "",
      `  ${p.bold("A simple points table, tested on leads it never saw")}`,
      fold(
        `Your score ${picks(c.score.auc)}, points table ${picks(c.challenger.auc)}. ${challengerText(r)} It uses ${c.rules.map((x) => x.column).join(", ")}.`,
      ),
      p.dim(fold(`${splitText(c)} ${growingText(r)}`.trim())),
    );
  }
  if (r.cohorts.length) {
    const wide = Math.max(...r.cohorts.map((c) => c.label.length));
    o.push("", `  ${p.bold("Over time")}`, fold(trendText(r)));
    for (const c of r.cohorts)
      o.push(
        `  ${c.label.padEnd(wide)}  ${c.result ? `${String(picks(c.result.auc)).padStart(3)} in 100, likely ${span(c.result.low, c.result.high)}` : `too few results, ${int(c.wins)} won`}${c.immature ? ", too recent" : ""}`,
      );
  }
  if (r.segments.length) o.push("", `  ${p.bold(`By "${r.columns.segment}"`)}`, fold(segmentText(r)));
  const young = settledText(r);
  if (young) o.push("", fold(young));
  for (const w of r.warnings) o.push("", fold(`Note: ${w}`));
  if (r.rebuilt) o.push("", fold(dayText(r)));
  if (answered(r) && !r.rebuilt)
    o.push(
      "",
      p.dim(
        fold(
          `Was this score read on the day each lead arrived, or today? A score that keeps rising after a sale always looks good.${r.columns.calls ? "" : " So does one that decided who got called: add a column with the number of calls, and leads are compared with others that were called as often."}`,
        ),
      ),
    );
  o.push("", p.dim(fold(`${columnsText(r)} ${countedText(r)}`)));
  o.push("");
  return o.join("\n");
}
