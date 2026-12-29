import {
  analyze,
  columnValues,
  detectMapping,
  distinct,
  guessOutcome,
  InputError,
  parseCsv,
  readOutcome,
  readTable,
  rebuild,
  type Mapping,
  type Report,
  type Table,
} from "../src/core/index.js";

export type Ask =
  | { id: number; do: "load"; file: File | string }
  | { id: number; do: "analyze"; mapping: Mapping }
  | { id: number; do: "history"; file: File | null; mapping: Mapping }
  | { id: number; do: "outcome" | "lost"; column: number };
export interface OutcomeValues {
  counts: [string, number][];
  many: boolean;
  won: string[];
  lost: string[];
  filledMeansWon: boolean;
  byDate: boolean;
}
export type Answer = { id: number } & (
  | {
      ok: true;
      headers: string[];
      mapping: Mapping;
      outcome: OutcomeValues;
      lostIn: OutcomeValues;
      report: Report | null;
      problem: string | null;
      weeks: number | null;
    }
  | { ok: false; problem: string }
);

let table: Table | null = null;
/** HubSpot's export of the score's past values. It belongs to one leads file, and is used again when other columns are chosen. */
let history: { of: number; past: Table } | null = null;
const read = async (file: File | string) =>
  typeof file === "string" ? parseCsv(file) : readTable(new Uint8Array(await file.arrayBuffer()));

function outcomeOf(t: Table, column: number): OutcomeValues {
  if (column < 0) return { counts: [], many: false, won: [], lost: [], filledMeansWon: false, byDate: false };
  const values = columnValues(t, column),
    d = distinct(values, 30),
    g = guessOutcome(values);
  return {
    counts: [...d].sort((a, b) => b[1] - a[1]).slice(0, 30),
    many: d.size > 30,
    won: g.won,
    lost: g.lost,
    filledMeansWon: g.filledMeansWon,
    byDate: g.byDate,
  };
}

function answer(id: number, t: Table, mapping: Mapping): Answer {
  const base = {
    id,
    ok: true as const,
    headers: t.headers,
    mapping,
    outcome: outcomeOf(t, mapping.outcome),
    lostIn: outcomeOf(t, mapping.lostColumn ?? -1),
  };
  try {
    // It holds the past of one score. For another score there is nothing to put back.
    const other = history !== null && history.of !== mapping.score,
      put = history && !other && rebuild(t, history.past, mapping),
      report = analyze(put ? put.table : t, { mapping, ...(put ? { rebuilt: put.rebuilt } : {}) });
    if (other)
      report.warnings.unshift(
        `The history file belongs to "${t.headers[history!.of]}". "${t.headers[mapping.score]}" is judged as it stands in this list.`,
      );
    return { ...base, report, problem: null, weeks: report.weeks };
  } catch (e) {
    if (e instanceof InputError) return { ...base, report: null, problem: e.message, weeks: null };
    throw e;
  }
}

self.onmessage = async (m: MessageEvent<Ask>) => {
  const q = m.data;
  let a: Answer;
  try {
    if (q.do === "load") {
      history = null;
      table = await read(q.file);
      a = answer(q.id, table, detectMapping(table));
    } else if (!table) a = { id: q.id, ok: false, problem: "Choose a file first." };
    else if (q.do === "analyze") a = answer(q.id, table, q.mapping);
    else if (q.do === "history") {
      const past = q.file && (await read(q.file));
      if (past) rebuild(table, past, q.mapping); // says what is wrong before anything on the page changes
      history = past && { of: q.mapping.score, past };
      a = answer(q.id, table, q.mapping);
    } else {
      const mapping = {
        ...detectMapping(table),
        ...(q.do === "lost"
          ? { lostColumn: q.column }
          : q.column < 0
            ? { outcome: -1, won: [], lost: [], filledMeansWon: false, lostColumn: -1 }
            : readOutcome(table, q.column)),
      };
      a = {
        id: q.id,
        ok: true,
        headers: table.headers,
        mapping,
        outcome: outcomeOf(table, mapping.outcome),
        lostIn: outcomeOf(table, mapping.lostColumn ?? -1),
        report: null,
        problem: null,
        weeks: null,
      };
    }
  } catch (e) {
    a = {
      id: q.id,
      ok: false,
      problem:
        e instanceof InputError
          ? e.message
          : "This file could not be read. Save it as a CSV from your spreadsheet and try again.",
    };
  }
  self.postMessage(a);
};
