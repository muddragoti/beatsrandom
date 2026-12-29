import { capacityAt, challengerText, picks, type Report } from "../core/index.js";

export interface Paint { score(s: string): string; coin(s: string): string; bold(s: string): string; dim(s: string): string }
const wrap = (code: string) => (s: string) => `\u001b[${code}m${s}\u001b[0m`;
export const COLOR: Paint = { score: wrap("94"), coin: wrap("33"), bold: wrap("1"), dim: wrap("2") };
export const PLAIN: Paint = { score: (s) => s, coin: (s) => s, bold: (s) => s, dim: (s) => s };

const int = (n: number) => Math.round(n).toLocaleString("en-US");

function fold(text: string, indent = 2, width = 78): string {
  const pad = " ".repeat(indent), out: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    if (line && line.length + w.length + 1 > width - indent) { out.push(pad + line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(pad + line);
  return out.join("\n");
}

export function render(r: Report, p: Paint): string {
  const o: string[] = ["", `  ${p.bold(r.verdict.title)}`, fold(r.verdict.detail), ""];
  if (r.result && r.verdict.kind !== "not-enough-data") {
    const n = picks(r.result.auc);
    for (let row = 0; row < 10; row++) {
      const cells = Array.from({ length: 10 }, (_, i) => (row * 10 + i < n ? p.score("●") : p.dim("○"))).join(" ");
      const note = ["", `Your score   ${p.bold(p.score(String(n)))} in 100`, `A coin       ${p.coin("50")} in 100`, `Likely range ${picks(r.result.low)} to ${picks(r.result.high)}`, "", "", "", "", "", ""][row]!;
      o.push(`  ${cells}   ${note}`.trimEnd());
      if (row === 4) o.push(`  ${p.coin("- - - - - - - - - -")}   ${p.dim("a coin stops here")}`);
    }
    const c = capacityAt(r.capacity, 0.2);
    o.push("", fold(`Call the best-scored ${int(c.leads)} leads (20%) and you reach ${int(c.found)} of ${int(r.wins)} wins. In random order you would reach ${int(c.random)}.`), "");
    const wide = Math.max(...r.bands.map((b) => b.label.length));
    const top = Math.max(...r.bands.map((b) => b.rate)) || 1;
    o.push(`  ${p.bold("Win rate by score")}`);
    for (const b of r.bands) o.push(`  ${b.label.padEnd(wide)}  ${p.score("█".repeat(Math.round((b.rate / top) * 30)) || "▏")} ${(b.rate * 100).toFixed(1)}%`);
  }
  o.push("", p.dim(fold(`From ${int(r.leads)} finished leads, ${int(r.wins)} won.${r.excluded.map((e) => ` Left out ${int(e.count)}: ${e.reason}.`).join("")}`)));
  if (r.leaks.length) {
    o.push("", `  ${p.bold("Columns that may know the answer already")}`);
    for (const l of r.leaks) o.push(fold(`${l.column}: ${l.reason}`));
  }
  if (r.challenger) {
    const c = r.challenger;
    o.push("", `  ${p.bold("A simple points table, tested on leads it never saw")}`,
      fold(`Your score ${picks(c.score.auc)}, points table ${picks(c.challenger.auc)}. ${challengerText(r)} It uses ${c.rules.map((x) => x.column).join(", ")}.`));
  }
  if (r.maturity && r.maturity.immatureLeads > 0) o.push("", fold(`${int(r.maturity.immatureLeads)} leads are younger than the ${int(r.maturity.p90Days)} days most wins need. Their results are not settled yet.`));
  for (const w of r.warnings) o.push("", fold(`Note: ${w}`));
  o.push("", p.dim(fold("Was this score read on the day each lead arrived, or today? A score that keeps rising after a sale always looks good.")), "");
  return o.join("\n");
}
