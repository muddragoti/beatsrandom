# Changelog

## 0.1.0, 30 December 2026

First version.

- **The verdict.** Whether a score ranks won leads above lost ones better than a coin would, with a 95% range. It needs 30 wins and 30 losses. If a file can be read in two ways that disagree, it asks instead of answering.
- **What stands behind it.** The columns that were used, the values that counted as won and as lost, and anything the file cannot confirm.
- **Bad fits set apart.** A score that only spots "Unqualified" and "Junk" leads is told so.
- **What it is worth.** Wins found for any number of leads worked, win rate by score, and the share of the money won in the best-scored fifth.
- **Where it fails.** Groups that the score does not work for are named in the verdict. Results over time. Leads too new to judge are set aside.
- **Traps in the file itself.** Leads nobody called are left out when a column says so, and the rest are compared with others that were called about as often. Colleagues from one company count as one source of chance. Scores that drift are compared within a month. A score that stopped or started working at some point gets two figures instead of one verdict. Files that hold only leads above a cut-off, and scores that are only right about the very best leads, are told apart. So are scores that only tell teams apart, and scores that were cleared when a lead was lost. Where a file cannot settle which came first, the score or the team, the score or the calls, the report asks and says what would settle it.
- **A next step** under every verdict, and `--compare` with an earlier report.
- **Leak check.** Columns filled in after the deal was decided.
- **A simpler rival.** A points table, learned from older leads and tested on newer ones, without figures that go on growing while a lead is worked.
- **Files it reads.** Excel workbooks (.xlsx). Comma, semicolon, tab and pipe files. Scores as numbers, percentages, grades or words. UTF-8, UTF-16 and Windows text, with or without title lines on top. Dates in the usual orders, with times, and as spreadsheet day numbers. Exports from HubSpot, Salesforce and Pipedrive.
- **Two scores compared** on the same leads, with `--versus` or on the page. The one that is ahead has to pass the same checks as a score on its own, and stay ahead within a month, within a group and without cleared scores.
- **HubSpot scores of day one.** From HubSpot's own export of a property's history, in the browser or the terminal, or with a read-only key. Not yet tried on a real account.
- **Ways to take it along.** Share card, Markdown, JSON, and an exit code for builds.

Several rounds of review by independent AI agents came before this version. What they found is now covered by tests, most of it in `test/misread.test.ts`, `test/exports.test.ts`, `test/traps.test.ts`, `test/compare.test.ts`, `test/second-review.test.ts`, `test/credit.test.ts` and `test/third-review.test.ts`.
