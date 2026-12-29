# Beats Random

**Does your lead score beat a coin flip?**

Take one lead you won and one you lost. A good lead score ranks the winner higher. A coin gets it right half the time. Beats Random takes a CSV of finished leads and tells you which one yours is closer to, with an honest range around the answer.

![Opening an example, reading the verdict, moving the slider for how many leads reps can call, and comparing with a simple points table](docs/images/demo.gif)

It runs in your browser or your terminal. Your leads are never uploaded: the page's security policy tells the browser to refuse every outgoing request, and a test tries four ways to break that.

## Try it

It is not on npm yet, so for now run it from the source. You need Node 22 or newer.

```sh
npm ci
npm run build
node dist/cli/main.js demo          # invented leads, in the terminal
npx vite preview                    # the web app, at the address it prints
```

On your own file:

```sh
node dist/cli/main.js leads.csv
```

The file needs a score and a won or lost column. Scores can be numbers, percentages, grades such as `A+` or `B2`, or words such as hot, warm and cold. A created date, a close date and a group such as lead source unlock more. Columns are found for you, and you can correct the guess.

## What it tells you

| Question | What you get |
|---|---|
| Does the score work? | "Picks the winner 74 times in 100, likely 71 to 77." Or "not enough results yet", if there are fewer than 30 wins or 30 losses. |
| What is it worth? | A slider: call this many leads a week, and the score finds this many wins against this many at random. |
| Is it backwards? | It says so. This happens when a scale is flipped in an export. |
| Is it cheating? | Columns that were filled in after the sale are flagged, because a score that uses them only looks good. |
| Would something simpler win? | A short points table is learned from your older leads and tested on your newer ones. |
| Does it hold up? | Results by month and by group, with a warning when a gap is just luck. |

| | |
|---|---|
| ![The verdict page for a score that does nothing](docs/images/verdict.png) | ![Dark mode, with two leaking columns flagged](docs/images/dark.png) |
| ![The points table beating a useless score on newer leads](docs/images/simpler.png) | <img src="docs/images/phone.png" alt="The verdict on a phone" width="260"> |

The people and leads in every picture are invented. `npm run demo:data` regenerates them.

## The trap: today's score is not the score you used

Many systems keep raising a score as a deal moves along. Export today and the score already knows who bought, so it looks brilliant. What matters is the score each lead had when a rep chose whether to call.

On HubSpot, Beats Random can rebuild it from the property history:

```sh
export HUBSPOT_TOKEN=...            # private app token with crm.objects.contacts.read
node dist/cli/main.js pull hubspot --score-property hubspotscore --days 1 --out leads.csv
node dist/cli/main.js leads.csv
```

It only reads. The token comes from the environment and is kept out of messages. HubSpot keeps [up to 45 past values per contact property](https://www.spotdev.co.uk/blog/governing-ai-write-access-to-your-crm); where the old value may be gone, the contact is left out and counted instead of guessed.

> **Not yet tried on a real HubSpot account.** It is tested against a local stand-in server that pages, throttles and fails on purpose.

## In a build

```sh
beatsrandom leads.csv --json                 # the full report
beatsrandom leads.csv --fail-under 60        # exit code 2 below 60 in 100
beatsrandom leads.csv --md report.md --card card.svg
```

Exit codes: 0 fine, 1 problem with the input, 2 below the limit, 3 not enough results. `--help` lists the rest.

## Can you trust the numbers?

Each figure below comes from a command you can run.

| Claim | Result | Command |
|---|---|---|
| Statistics agree with scikit-learn, SciPy and a from-the-definition DeLong | AUC, ranges and p-values equal to 10 decimal places on six data sets | `npm test` |
| A "95% range" holds the truth about 95% of the time | 94.1% to 95.0% in four simulations of 2,000 files | `npm test -- --silent=false --reporter=verbose` |
| At the 30-win minimum, a useful score (65 in 100) is told apart from a coin | 76% of the time, against 40% with 10 wins | same |
| Flags a real after-the-fact column | On 41,188 real bank sales calls, `duration` is the only one of 20 columns flagged | `npm run bench:bank` |
| Nothing leaves the page | fetch, beacon, remote image and form are all refused | `npm run build && npm run test:e2e` |

The bank data is [Bank Marketing](https://archive.ics.uci.edu/dataset/222/bank+marketing) by Moro, Cortez and Rita, from the UCI repository, under CC BY 4.0. Its authors warn that call duration is not known before the call and should be dropped from any realistic model. Beats Random marks it "check", not "very likely", because at 82 in 100 it is suspicious and not proof.

That same run shows a limit. The points table, learned from the first 70% of calls, did *worse than a coin* on the last 30% (32 in 100). The calls span the 2008 crisis and the pattern reversed. The later test exists to catch exactly that.

## What it cannot do

- **It cannot tell when a score was recorded.** It can only warn you.
- **Leads nobody called look like losses.** If reps skipped low scores, the score helped cause its own result. No file can undo that.
- **It judges ranking, not cause.** A good score does not prove that calling a lead changes the outcome.
- **The leak check has blind spots.** Its thresholds are judgement calls. A leaking column that predicts only modestly gets through.
- **Files are read whole.** 100,000 rows took about 4 seconds in Chrome on one laptop. Millions will not fit.

## How it compares

- **scikit-learn or a notebook** has all the statistics and more. Use it if you have an analyst. This is for the sales or operations lead who does not.
- **[lead-scoring-lab](https://github.com/kunal-martech/lead-scoring-lab)** scores leads with its own model, then backtests that model. Beats Random checks the score you already have.
- **Your CRM's built-in reports** can show win rate by score. Check whether yours gives a range, uses the score from the day, or looks for leaks.

People often say that sales teams distrust lead scores. We looked for a rigorous study of how often scores fail and did not find one, so no such figure appears here.

## Learn more

- [How each number is worked out](docs/statistics.md)
- [How the code is laid out](docs/architecture.md)
- [Contributing](CONTRIBUTING.md), with [starter issues](docs/issues/)
- [Security](SECURITY.md)

MIT licensed. The typefaces, Gabarito and Instrument Sans, are under the SIL Open Font License.
