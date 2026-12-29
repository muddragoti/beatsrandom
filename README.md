# Beats Random

**Does your lead score beat a coin flip?**

Take one lead you won and one you lost. A good lead score ranks the winner higher. A coin gets it right half the time. Beats Random takes a CSV of finished leads and tells you which one yours is closer to, with an honest range around the answer.

![Opening an example, reading the verdict, moving the slider for how many leads reps can call, and comparing with a simple points table](docs/images/demo.gif)

**Why now?** HubSpot's old built-in score [stopped updating on 31 August 2025](https://www.weidert.com/blog/hubspot-lead-scoring-tutorial), so a team that relied on it needs another. This checks whether the new one works, and with `--versus`, whether it beats the one it replaced.

It runs in your browser or your terminal, and your leads are never uploaded. The page has no code that sends them, and its security policy tells the browser to refuse fetches, form posts and remote images. A test tries five ways round it. A policy cannot stop a page from opening another address, so that part rests on the code, which you can read.

## Try it

It is not on npm yet, so for now run it from the source. You need Node 22 or newer.

```sh
npm ci
npm run build
node dist/cli/main.js demo          # invented leads, in the terminal
npx vite preview                    # the web app, at the address it prints
node dist/cli/main.js leads.csv     # your own file
```

The file needs a score and a won or lost column. They are found for you, and every answer names the ones it used. If the file can be read in two ways that disagree, you get a question instead of an answer. Who was lost is the hard part, because "no" can also mean "not yet" ([how that is settled](docs/statistics.md#the-verdict)). To say it yourself, add `--lost-column "Lead Status" --lost "no response,chose competitor"`.

Three more columns make the answer safer: **the date each lead was created**, **how often it was called**, and **the company** or a work email address. The first shows whether the score stopped working. The second matters because reps call high scores more, and that alone makes a useless score look good. The third matters because five contacts at one company that bought are one win, not five.

## What it tells you

| Question | What you get |
|---|---|
| Does the score work? | "Ranks the winner higher 74 times in 100, likely 71 to 77", and what to do next. Or "not enough results yet", with fewer than 30 wins or 30 losses. |
| What is it worth? | A slider: call this many leads a week, and the score finds this many wins against this many at random. With an amount column, also the share of the money won. |
| Is it good for the wrong reason? | It may only spot bad fits, follow who was called, tell teams apart, know which scores were cleared, or use a column filled in after the sale. Each has its own verdict. |
| Does it hold up? | Results over time and by group. If it stopped working at some point, you get both figures and the day. If it fails for one lead source, the verdict names it. |
| Is another score better? | `--versus "New Score"` compares two on the same leads. A short points table, learned from your older leads and tested on newer ones, shows whether something simpler would win. |

| | |
|---|---|
| ![The verdict page for a score that does nothing](docs/images/verdict.png) | ![Dark mode, with a score that is too good to be true](docs/images/dark.png) |
| ![The points table beating a useless score on newer leads](docs/images/simpler.png) | <img src="docs/images/phone.png" alt="The verdict on a phone" width="260"> |

The people and leads in every picture are invented. `npm run demo:data` regenerates them.

## The trap: today's score is not the score you used

Many systems keep raising a score as a deal moves along. Export today and the score already knows who bought, so it looks brilliant. What matters is the score each lead had when a rep chose whether to call.

On HubSpot, the score of that day can be put back from the property history: with [a second export or a read-only key](docs/hubspot.md). **Not yet tried on a real HubSpot account.** On other systems, export with the score as it was, or treat a good result as an upper limit.

## In a build

`npm link` puts the command `beatsrandom` on your path.

```sh
beatsrandom leads.csv --json                 # the full report
beatsrandom leads.csv --fail-under 60        # exit code 2 below 60 in 100
beatsrandom leads.csv --md report.md --card card.svg
beatsrandom leads.csv --compare last.json    # exit code 2 if the score clearly got worse
```

Exit codes: 0 fine, 1 problem with the input, 2 below the limit, 3 no verdict, because there are too few results or the file can be read two ways. `--help` lists the rest.

To host the page, put `dist-web/` on any web host. The included GitHub Pages workflow does it for a public repository. There is also a Dockerfile, which **has not been run**, because it was written on a machine without Docker.

## Can you trust the numbers?

| Claim | Result | Command |
|---|---|---|
| Statistics agree with scikit-learn, SciPy and slow textbook formulas | Equal to 10 decimal places on six data sets | `npm test` |
| A "95% range" holds the truth about 95% of the time | 94.1% to 95.0% in four simulations of 2,000 files | `npm test -- --silent=false --reporter=verbose` |
| Colleagues from one company do not fool it | With five colleagues per company, a useless score got a confident answer in 5.8% of 1,000 files. The aim is 5%. Taking colleagues for strangers gives 32.4% | `npm run bench:companies` |
| A score that stopped working is noticed | One that died partway was caught in 300 of 300 files. One that never changed was doubted in 15 of 1,500 | `npm run bench:traps` |
| Scores that are good for the wrong reason are caught | Of 600 files with a useless score that follows teams, calls or cleared values, 592. None of 600 useful scores beside them was doubted | `npm run bench:reasons` |
| Flags a real after-the-fact column | On 41,188 real bank sales calls, `duration` is the only one of 20 columns flagged | `npm run bench:bank` |

[More checks, and what the bank data does and does not show](docs/statistics.md#checking-all-this).

## What it cannot do

- **It cannot tell when a score was recorded.** It can only warn you.
- **It can still misread a file.** It knows common English words for won, lost, open and bad fit, and tries other readings where it sees a reason to. A name or a word it has never met can get past that. So every report says which columns and values it used. Read that line before you trust the figure.
- **It checks groups by one column.** If a score only tells teams apart, you see it when the team is the column used for groups. Choose it with `--segment`.
- **A plain "no" with nothing beside it counts as lost.** The report says so next to the verdict, but it cannot know better.
- **Leads nobody called look like losses.** If reps skipped low scores, the score helped cause its own result. A column with the number of calls fixes most of this. The report reminds you when no such column was found.
- **It only sees the leads in the file.** If low scores never became deals and you export deals, the easy cases are missing and the score looks weaker than it is. The report says so when the lowest score sits well above the bottom of the scale. A cut-off below a fifth of the scale goes unnoticed.
- **Extra calls to leads that were won hide in the call count.** Won leads always have more calls, so only lost leads can show whether effort followed the score. If reps called high scores more and the calls did the selling, the tool may doubt a useful score.
- **It judges ranking, not cause.** A good score does not prove that calling a lead changes the outcome.
- **The leak check has blind spots.** Its thresholds are judgement calls. A leaking column that predicts only modestly gets through.
- **A group that really differs can go unnoticed.** With 15 wins and 45 losses in each group, one that picked 50 among others at 75 was missed 48% of the time.
- **Files are read whole.** 100,000 rows took 3.8 to 6.1 seconds in Chrome on one laptop when it was mostly idle, and up to 19 when it was busy with other work. Millions will not fit.

## How it compares

- **scikit-learn or a notebook** has all the statistics and more. Use it if you have an analyst. This is for the sales or operations lead who does not.
- **[lead-scoring-lab](https://github.com/kunal-martech/lead-scoring-lab)** scores leads with its own model, then backtests that model. Beats Random checks the score you already have.
- **Tools that build a score also grade it.** [Dynamics 365](https://learn.microsoft.com/en-us/dynamics365/sales/scoring-model-accuracy) shows the same measure used here, AUC, for its own model, checked on its most recent 20% of leads. Salesforce Einstein reports conversion rate by score. ¹ [MadKudu, now HG Insights](https://help.hginsights.com/docs/recall-and-precision-how-is-the-performance-of-a-prediction-model-measured) reports how many conversions its top groups caught. If you only use one of them, start there. Beats Random is for any score, from any tool or a hand-made points table, and puts them on one scale. It adds a likely range and a check for columns that knew the answer. The two linked pages mention neither, though we did not try the products.
- **HubSpot's [score performance page](https://knowledge.hubspot.com/scoring/lead-score-history-and-performance)** shows how scores are spread and how their average moves. The help page describes nothing that compares scores with who was won.
- **A pivot table** of win rate by score band answers half the question in five minutes, and is worth doing. It does not say whether the gap is luck, whether open leads were counted as lost, or whether bad fits do all the work.

¹ From search results of Salesforce's training site. We could not open the page.

People often say that sales teams distrust lead scores. We looked for a rigorous study of how often scores fail and did not find one, so no such figure appears here.

## Learn more

- [How each number is worked out](docs/statistics.md)
- [HubSpot: putting back the score of day one](docs/hubspot.md)
- [Who this is for, and what would prove it wrong](docs/product.md)
- [How the code is laid out](docs/architecture.md)
- [Contributing](CONTRIBUTING.md), with [starter issues](docs/issues/), and [security](SECURITY.md)

Most of the code was written by an AI coding agent under direction. That is why the figures above come with commands.

MIT licensed. The typefaces, Gabarito and Instrument Sans, are under the SIL Open Font License.
