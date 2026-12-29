import { auc, compareIndependent } from "./auc.js";
import type { Mapping } from "./types.js";
import {
  activeFlag,
  columnValues,
  EVERYONE_ELSE,
  isLeadScore,
  isOldScore,
  isNo,
  isOpen,
  lostReason,
  nextDateColumn,
  nextStepColumn,
  readOutcome,
  saysOnlyNo,
  statusWithOpen,
  strangeStatus,
} from "./columns.js";
import { select, type Selection, type Source, type Way } from "./select.js";
import { listed } from "./share.js";
import { isBlank, noScore, readDates, readScores, type ScoreColumn } from "./values.js";
import { FAR, MIN_LOSSES, MIN_WINS, picks, side, verdict } from "./verdict.js";

/** A handful of leads under an unknown status is not worth a question, only a note. */
const FEW = 0.05;
/** A few scores that cannot be read cannot change an answer. */
const FEW_UNREAD = 0.01;
const count = (n: number) => n.toLocaleString("en-US");

export interface Doubts {
  /** Readings that lead to different answers. With any of these there is no honest verdict to give. */
  open: { title: string; detail: string }[];
  /** Readings that lead to the same answer. Worth a note. */
  notes: string[];
}

/** Values that are neither won, lost nor plainly open, most common first. In another column than the outcome, those of won leads say nothing. */
export function unsureIn(
  { table, map }: Source,
  settles: Selection["settles"],
  column: number,
  skip: (v: string) => boolean = isNo,
): { label: string; n: number }[] {
  const wins = new Set(map.won.map((v) => v.toLowerCase())),
    decided = new Set([...wins, ...map.lost.map((v) => v.toLowerCase()), ...(settles?.decided ?? [])]),
    rest = new Map<string, { label: string; n: number }>();
  const won = (cell: string) => (map.filledMeansWon ? !isBlank(cell) : wins.has(cell.trim().toLowerCase()));
  for (const r of table.rows) {
    if (column !== map.outcome && won(r[map.outcome] ?? "")) continue;
    const v = (r[column] ?? "").trim(),
      k = v.toLowerCase();
    if (isBlank(v) || decided.has(k) || isOpen(k) || skip(v)) continue;
    const e = rest.get(k);
    if (e) e.n++;
    else rest.set(k, { label: v, n: 1 });
  }
  return [...rest.values()].sort((a, b) => b.n - a.n);
}

/** Reads the file in every other way that makes sense, and compares the answers with the main one. */
export function findDoubts(
  s: Source,
  main: Selection,
  scores: ScoreColumn,
  again: { rows: Set<number>; column: string },
): Doubts {
  const { table, map } = s,
    headers = table.headers;
  const out: Doubts = { open: [], notes: [] };
  const same = (other: Selection) => other.verdict.kind === main.verdict.kind;
  const read = (change: Partial<Source>, way?: Way) => select({ ...s, ...change }, way);

  const rivals = (
    used: number,
    others: number[] = [],
    other: (column: number) => Selection,
    title: string,
    could: string,
    choose: string,
  ) => {
    const roles = [map.score, map.outcome, map.created, map.outcomeDate],
      names = (c: number[]) => listed([used, ...c].map((i) => `"${headers[i]}"`));
    const differ: number[] = [],
      agree: number[] = [];
    for (const c of others) {
      if (roles.includes(c)) continue;
      const o = other(c);
      if (same(o)) agree.push(c);
      else if (o.verdict.kind !== "not-enough-data" || used === map.outcome) differ.push(c); // a score few leads have cannot disagree
    }
    const byName =
      used === map.score &&
      isLeadScore(headers[used]!) &&
      !isOldScore(headers[used]!) &&
      !others.some((c) => isLeadScore(headers[c]!));
    if (differ.length && byName)
      out.notes.push(
        `"${headers[used]}" was used as the score, going by its name. ${listed(differ.map((i) => `"${headers[i]}"`))} would give a different answer. If your team works from ${differ.length === 1 ? "that one" : "one of those"}, choose it and check again.`,
      );
    else if (differ.length)
      out.open.push({
        title,
        detail: `${names(differ)} could each ${could}, and they give different answers. Choose the ${choose} column and check again.${used === map.score ? " You can pick the other one to compare it with." : ""}`,
      });
    else if (agree.length)
      out.notes.push(
        `${names(agree)} could each ${could}. "${headers[used]}" was used. ${agree.length === 1 ? "The other leads" : "The others lead"} to the same verdict.`,
      );
  };
  if (map.weak)
    out.open.push({
      title: "Which column says who was won?",
      detail: `"${headers[map.outcome]}" looks like the outcome, but it could also be about something else, such as a booked meeting. If it does say which leads became customers, choose it as the outcome and check again.`,
    });
  rivals(
    map.outcome,
    map.rivals,
    (c) => read({ map: { ...map, ...readOutcome(table, c) } }),
    "Which column says who was won?",
    "say who was won",
    "outcome",
  );
  rivals(
    map.score,
    map.scoreRivals,
    (c) =>
      read({
        map: { ...map, score: c },
        values: readScores(columnValues(table, c), table.delimiter).values,
      }),
    "Which column is your lead score?",
    "be the lead score",
    "score",
  );
  if (!out.open.length && map.lostColumn !== EVERYONE_ELSE) lostOrOpen(s, main, map, out, same);

  if (main.undated > main.keep.length * FEW) {
    const other = read({}, { keepUndated: true }),
      name = `"${headers[map.created]}"`;
    if (side(other.verdict) !== side(main.verdict))
      out.open.push({
        title: "When were these leads created?",
        detail: `${count(main.undated)} finished leads have no date in ${name}. The newest leads are too new to judge, and these could be among them. Counting them changes the answer. Fill in the date, or remove those rows, and check again.`,
      });
  }
  undatedDiffer(main, headers[map.created] ?? "", out);
  setAfterwards(s, main, out);

  const consider = (other: Selection, title: string, detail: string, note: string) => {
    if (same(other)) out.notes.push(note);
    else out.open.push({ title, detail });
  };
  if (scores.other) {
    const raw = columnValues(table, map.score),
      i = scores.values.findIndex((v, k) => v !== scores.other![k] && !noScore(raw[k]!)),
      example = raw[i]?.trim() ?? "",
      say = [scores.values[i], scores.other[i]]
        .map((v) => (v === undefined || Number.isNaN(v) ? "nothing readable" : String(v)))
        .join(" or ");
    consider(
      read({ values: scores.other }),
      "The scores can be read two ways",
      `In "${headers[map.score]}", "${example}" could mean ${say}, and the answer depends on which. Write every score the same way, as a plain number such as 42 or 1234.5, and check again.`,
      `Numbers in "${headers[map.score]}" can be read two ways: "${example}" could mean ${say}. The first was used. The other leads to the same verdict.`,
    );
  }
  if (main.badScore > (main.keep.length + main.badScore) * FEW_UNREAD) unreadScores(s, main, out, same);
  if (again.rows.size > 0) {
    const what = `${count(again.rows.size)} ${again.rows.size === 1 ? "row repeats a lead" : "rows repeat leads"} already listed, going by "${again.column}"`;
    consider(
      read({ skip: new Set([...s.skip, ...again.rows]) }),
      "The same leads appear more than once",
      `${what}. Counting each lead once gives a different answer. Keep one row for each lead and check again.`,
      `${what}. Each row was counted, which makes the likely range look narrower than it is. Keep one row for each lead for a fair range.`,
    );
  }
  return out;
}

/** Leads without a date are often old ones that were moved from another system, with another score. Then the newer ones decide. */
function undatedDiffer(main: Selection, column: string, out: Doubts): void {
  if (!main.created || !main.result) return;
  const part = (dated: boolean) => {
    const at = [...main.created!.keys()].filter((i) => Number.isNaN(main.created![i]!) !== dated),
      won = at.map((i) => main.won[i]!),
      wins = won.reduce((a, b) => a + b, 0);
    if (wins < MIN_WINS || at.length - wins < MIN_LOSSES) return null;
    const company = main.company && at.map((i) => main.company![i]!);
    return {
      leads: at.length,
      wins,
      r: auc(
        at.map((i) => main.score[i]!),
        won,
        company,
      ),
    };
  };
  const dated = part(true),
    not = part(false);
  if (!dated || !not || compareIndependent(dated.r, not.r) >= 0.01) return;
  const far = Math.abs(picks(dated.r.auc) - picks(main.result.auc)) >= FAR;
  if (!far && side(verdict(dated.r, dated.wins, dated.leads - dated.wins)) === side(main.verdict)) return;
  out.open.push({
    title: "When were these leads created?",
    detail: `${count(not.leads)} finished leads have no date in "${column}". Among them the score picks the winner ${picks(not.r.auc)} times in 100, and among those with a date ${picks(dated.r.auc)} times. One verdict for both would be wrong. If the ones without a date are old, remove those rows and check again.`,
  });
}

/** A score such as "Platinum" was left out. It may well be the best of all, or the worst. Neither may change the answer. */
function unreadScores(s: Source, main: Selection, out: Doubts, same: (other: Selection) => boolean): void {
  const raw = columnValues(s.table, s.map.score),
    unread = raw.flatMap((v, i) => (Number.isNaN(s.values[i]!) && !noScore(v) ? [i] : [])),
    known = s.values.filter((v) => !Number.isNaN(v));
  let low = Infinity,
    high = -Infinity;
  for (const v of known) {
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  const all = (value: number) => {
    const values = Float64Array.from(s.values);
    for (const i of unread) values[i] = value;
    return select({ ...s, values });
  };
  const examples = listed([...new Set(unread.map((i) => raw[i]!.trim()))].slice(0, 3).map((v) => `"${v}"`)),
    name = `"${s.table.headers[s.map.score]}"`;
  if (same(all(high + 1)) && same(all(low - 1)))
    out.notes.push(
      `${count(main.badScore)} finished leads have a score in ${name} that could not be read, such as ${examples}. They were left out. Counting them as the best or as the worst leads to the same verdict.`,
    );
  else
    out.open.push({
      title: "Some scores could not be read",
      detail: `${count(main.badScore)} finished leads have ${examples} in ${name}. Whether that is a high or a low score changes the answer. Write those scores the way the others are written, or as numbers, and check again.`,
    });
}

/** Whether the leads that were not won were lost, or are still being worked. */
function lostOrOpen(
  s: Source,
  main: Selection,
  map: Mapping,
  out: Doubts,
  same: (other: Selection) => boolean,
): void {
  const { table } = s,
    name = (c: number) => `"${table.headers[c]}"`,
    title = "Which leads were lost?";
  const how =
    "Choose the column where lost leads are marked and the values that mean lost, or count everyone else as lost, and check again.";
  const words = !map.filledMeansWon && !saysOnlyNo(map) && (map.lostColumn ?? -1) < 0,
    by = main.settles?.column ?? (words ? map.outcome : (map.lostColumn ?? -1));
  if (by >= 0) {
    if ((map.sure && !main.settles) || map.lostFilled) return;
    const other = select(s, { alsoLost: () => true });
    if (other.losses - main.losses <= main.losses * FEW) return;
    const cells = columnValues(table, by).map((v) => v.trim().toLowerCase()),
      unsure = unsureIn(s, main.settles, by),
      found =
        !same(other) ||
        inOrder(
          s,
          cells,
          unsure.slice(0, MANY).map((x) => x.label.toLowerCase()),
        ).some((some) => {
          const o = select(s, { alsoLost: (v) => some.has(v.trim().toLowerCase()) });
          return side(o.verdict) !== side(main.verdict);
        });
    if (found)
      out.open.push({
        title,
        detail: `${name(by)} holds values that could mean lost, such as ${unsure
          .slice(0, 3)
          .map((x) => `"${x.label}"`)
          .join(
            ", ",
          )}. Counting them as lost changes the answer. ${words ? "Say which of them mean won, lost or neither, and check again." : how}`,
      });
    return;
  }
  // Only a plain "no" or a blank marks the others. Look for anything that shows some of them as still open.
  const column = (c: number) => columnValues(table, c),
    roles = [map.score, map.outcome];
  const signs: { column: number; open: (row: number) => boolean; says: string }[] = [];
  const status = statusWithOpen(table, roles);
  if (status >= 0) {
    const v = column(status);
    signs.push({ column: status, open: (i) => isOpen(v[i]!), says: "says they are still being worked" });
  }
  const active = activeFlag(table, roles);
  if (active >= 0) {
    const v = column(active);
    signs.push({ column: active, open: (i) => !isBlank(v[i]!) && !isNo(v[i]!), says: "says yes" });
  }
  const { closed, today } = s.dates;
  if (closed && map.outcomeDate !== map.outcome)
    signs.push({
      column: map.outcomeDate,
      open: (i) => !(closed[i]! <= today),
      says: "is blank or still to come",
    });
  const next = nextStepColumn(table, roles);
  if (next >= 0) {
    const v = column(next);
    signs.push({ column: next, open: (i) => !isBlank(v[i]!), says: "still names something to do" });
  }
  const again = nextDateColumn(table, roles);
  if (again >= 0) {
    const v = readDates(column(again)).values;
    signs.push({ column: again, open: (i) => v[i]! > today, says: "is still to come" });
  }
  const why = lostReason(table, roles);
  if (why >= 0) {
    const v = column(why);
    signs.push({ column: why, open: (i) => isBlank(v[i]!), says: "is blank" });
  }
  for (const sign of signs) {
    const other = select(s, { open: sign.open });
    // A date that only won leads have says nothing about the rest. Neither does a reason that is hardly ever given.
    if (!other.notYet || other.losses < Math.max(MIN_LOSSES, main.losses * FEW * 2)) {
      if (sign.column !== status || !other.notYet) continue;
    }
    if (!same(other)) {
      out.open.push({
        title,
        detail: `${name(map.outcome)} says who was won. For ${count(other.notYet)} of the others, ${name(sign.column)} ${sign.says}. Counting those as lost, or leaving them out, gives different answers. ${how}`,
      });
      return;
    }
    if (other.notYet > main.losses * FEW)
      out.notes.push(
        `For ${count(other.notYet)} leads that were counted as lost, ${name(sign.column)} ${sign.says}. Leaving them out as still open leads to the same verdict.`,
      );
  }
  const strange = strangeStatus(
    table,
    roles,
    (
      (wins) => (i: number) =>
        wins.has(i)
    )(new Set(main.keep.filter((_, i) => main.won[i]))),
  );
  if (!strange) return;
  // "Call back" is open and "No response" may be lost, but no list holds every such word. So take the values with the lowest
  // scores for open, one by one, and then those with the highest. If that never changes the answer, it does not matter.
  const cells = column(strange.column).map((x) => x.trim().toLowerCase()),
    sizes = new Map<string, number>();
  for (const row of main.keep) sizes.set(cells[row]!, (sizes.get(cells[row]!) ?? 0) + 1);
  const common = strange.values
    .filter((v) => (sizes.get(v) ?? 0) > main.losses * FEW)
    .sort((a, b) => sizes.get(b)! - sizes.get(a)!)
    .slice(0, MANY);
  for (const open of inOrder(s, cells, common)) {
    const other = select(s, { open: (i) => open.has(cells[i]!) || isOpen(cells[i]!) });
    if (other.losses < MIN_LOSSES || side(other.verdict) === side(main.verdict)) continue;
    const label = (v: string) =>
      v === ""
        ? "blank"
        : `"${column(strange.column)
            .find((x) => x.trim().toLowerCase() === v)!
            .trim()}"`;
    out.open.push({
      title,
      detail: `${name(map.outcome)} says who was won. The others have values in ${name(strange.column)} that this tool does not know. Whether leads marked ${listed(
        [...open].slice(0, 3).map(label),
      )} were lost, or are still open, changes the answer. ${how}`,
    });
    return;
  }
}

/** Only this many different statuses are tried one by one. */
const MANY = 12;

/**
 * Sets of statuses to try, out of those nobody can be sure about: the one with the lowest scores, then the two lowest, and so
 * on, and the same from the top. Among all ways to divide them, these move the answer the most.
 */
function inOrder(s: Source, cells: string[], values: string[]): Set<string>[] {
  const sums = new Map(values.map((v) => [v, { total: 0, n: 0 }]));
  cells.forEach((v, row) => {
    const e = sums.get(v),
      x = s.values[row]!;
    if (!e || Number.isNaN(x)) return;
    e.total += x;
    e.n++;
  });
  const sorted = [...sums]
    .filter(([, e]) => e.n > 0)
    .sort(([, x], [, y]) => x.total / x.n - y.total / y.n)
    .map(([v]) => v);
  return [sorted, [...sorted].reverse()].flatMap((order) =>
    order.slice(1).map((_, k) => new Set(order.slice(0, k + 1))),
  );
}

/** A score at either end of the scale that nearly every lead with it was won by. */
const NEARLY_ALL_WON = 0.9,
  SHARE_OF_WINS = 0.1;

/**
 * Some systems set the score to 0 or to 100 once a deal is won. Then one score at the end of the scale holds hardly anything
 * but wins. If the answer rests on those leads alone, it says nothing about new ones.
 */
function setAfterwards(s: Source, main: Selection, out: Doubts): void {
  const scores = main.keep.map((row) => s.values[row]!),
    distinct = [...new Set(scores)].sort((a, b) => a - b);
  if (main.verdict.kind === "too-good" || main.verdict.kind === "too-bad") return;
  if (distinct.length <= 10 || main.wins > 0.7 * main.keep.length) return;
  for (const end of [distinct.at(-1)!, distinct[0]!]) {
    let all = 0,
      won = 0;
    scores.forEach((v, i) => {
      if (v !== end) return;
      all++;
      won += main.won[i]!;
    });
    if (won < Math.max(10, SHARE_OF_WINS * main.wins) || won < NEARLY_ALL_WON * all) continue;
    const other = select({ ...s, values: s.values.map((v) => (v === end ? NaN : v)) }),
      shown = s.table.rows[main.keep[scores.indexOf(end)]!]![s.map.score]!.trim(),
      what = `${count(won)} of the ${count(all)} leads with the ${end === distinct[0] ? "lowest" : "highest"} score, ${shown}, were won`;
    if (side(other.verdict) === side(main.verdict))
      out.notes.push(`${what}. That may have been set after the sale. Without them the verdict is the same.`);
    else
      out.open.push({
        title: "Some scores look set after the sale",
        detail: `${what}. A score from the day a lead arrived is hardly ever that sure, and without them the answer changes. Use the score as it stood when each lead arrived, and check again.`,
      });
  }
}
