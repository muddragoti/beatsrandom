# How the code is laid out

One package. The core does all the thinking, and has no dependencies and no browser or Node code. The web app and the command line only show its answer.

```mermaid
flowchart LR
  subgraph browser [Browser tab]
    file[CSV or Excel file] --> worker[web/worker.ts]
    worker -- report --> page[web/results.ts]
  end
  subgraph terminal [Terminal]
    csv[CSV or Excel file] --> cli[src/cli/main.ts]
    hub[(HubSpot, read only)] --> pull[src/cli/hubspot.ts] --> csv
  end
  worker --> core[src/core]
  cli --> core
```

## Inside the core

```mermaid
flowchart TD
  old[history.ts: the score of the day each lead arrived] -. HubSpot export .-> csv
  csv[csv.ts and xlsx.ts: file to rows] --> columns[columns.ts: which column is what]
  columns --> values[values.ts: scores, dates, grades]
  values --> select[select.ts: which leads count, and as what]
  select --> doubts[doubts.ts: every other way to read the file]
  select --> related[related.ts: which leads belong together, who was called]
  doubts -- readings disagree --> question[A question, no verdict]
  doubts -- readings agree --> analyze[analyze.ts]
  analyze --> groups[groups.ts: over time, by group]
  analyze --> money[money.ts: share of the money won]
  analyze --> auc[auc.ts: ranking and its range]
  analyze --> lift[lift.ts: wins found, win rate, calibration]
  analyze --> leaks[leaks.ts: columns that know the answer]
  leaks --> challenger[challenger.ts: points table]
  auc --> verdict[verdict.ts: plain words]
  verdict --> next[next.ts: what to do now]
  next --> report[Report]
  lift --> report
  challenger --> report
  groups --> report
  money --> report
  report --> share[share.ts: card and Markdown]
```

## Decisions

- **The privacy promise has two locks.** No code sends a file anywhere. Behind that, the production page carries a content security policy (`vite.config.ts`) that refuses fetches, beacons, forms, images from any server, and scripts from other sites. It cannot stop a page from opening another address. Example files and the icon ship inside the page because it cannot fetch them. `test/e2e/walk.mjs` tries to send data five ways and expects the browser to report each one as refused by the policy. A request that fails for another reason does not count. Hosts should also send the policy as a header, since a meta tag cannot set `frame-ancestors`.
- **The page works offline once loaded.** The worker, the examples and the font for the share card are fetched as soon as the page has loaded. The same test cuts the connection and checks a file. There is no service worker, so a reload needs a connection.
- **Work happens in a Web Worker**, so the page stays usable on large files.
- **The share card is built from `ShareFacts`**, a type with a few totals and fixed phrases, and no room for a name or a row. A test fills a file with secret strings and looks for them in the card.
- **Same file, same answer.** Every random step uses a fixed seed.
- **No interface framework.** `web/dom.ts` is about 60 lines. Text is always set as text, never as HTML, so a hostile cell cannot run code.
- **Unknown means unknown.** Open deals and cut history are left out and counted in the report. Where two readings of a file disagree, there is no verdict.
- **A doubt is tested, not only mentioned.** `select()` takes a file and a way to read it, and gives the whole answer for that reading. `doubts.ts` runs it once for each reading that makes sense and compares the verdicts. To cover a new kind of export, add its shape to `test/exports.test.ts` first and see whether it is misjudged.
