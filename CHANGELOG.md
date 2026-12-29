# Changelog

## 0.1.0, unreleased

First version.

- **The verdict.** Whether a score ranks won leads above lost ones better than a coin would, with a 95% range. It needs 30 wins and 30 losses. If a file can be read in two ways that disagree, it asks instead of answering.
- **What stands behind it.** The columns that were used, the values that counted as won and as lost, and anything the file cannot confirm.
- **Bad fits set apart.** A score that only spots "Unqualified" and "Junk" leads is told so.
- **What it is worth.** Wins found for any number of leads worked, win rate by score, and the share of the money won in the best-scored fifth.
- **Where it fails.** Groups that the score does not work for are named in the verdict. Results over time. Leads too new to judge are set aside.
- **Leak check.** Columns filled in after the deal was decided.
- **A simpler rival.** A points table, learned from older leads and tested on newer ones.
- **Files it reads.** Comma, semicolon, tab and pipe files. Scores as numbers, percentages, grades or words. Dates in the usual orders, with times, and as spreadsheet day numbers. Exports from HubSpot, Salesforce and Pipedrive.
- **HubSpot history pull.** Each contact's score as it stood days after creation. Read only. Not yet tried on a real account.
- **Ways to take it along.** Share card, Markdown, JSON, and an exit code for builds.

Four rounds of independent review came before this version. What they found is now covered by tests, most of it in `test/misread.test.ts` and `test/exports.test.ts`.
