# Beats Random

**Does your lead score beat a coin flip?**

Take one lead you won and one you lost. A good lead score ranks the winner higher. A coin gets it right half the time. Beats Random takes a CSV or Excel file of finished leads and tells you which one yours is closer to, with an honest range around the answer.

![Opening an example, reading the verdict, moving the slider for how many leads reps can call, and comparing with a simple points table](docs/images/demo.gif)

**Why now?** HubSpot's old built-in score [was due to stop updating on 31 August 2025](https://www.weidert.com/blog/hubspot-lead-scoring-tutorial), so a team that relied on it needs another. This checks whether the new one works, and whether it beats the one it replaced.

It runs in your browser or your terminal, and your leads are never uploaded. The page has no code that sends them, and its security policy tells the browser to refuse fetches, form posts and remote images. A test tries five ways round it. A policy cannot stop a page from opening another address, so that part rests on the code, which you can read.

## Try it

**[Open it in your browser](https://YOUR-GITHUB-NAME.github.io/beatsrandom/).** It comes with example files, so you need nothing of your own.

For the terminal it is not on npm yet, so for now run it from the source. You need Node 22 or newer.

```sh
git clone https://github.com/YOUR-GITHUB-NAME/beatsrandom && cd beatsrandom
npm ci
npm run build
node dist/cli/main.js demo          # invented leads, in the terminal
npx vite preview                    # the web app, at the address it prints
node dist/cli/main.js leads.csv     # your own file
node dist/cli/main.js leads.csv --score "Old Score" --versus "New Score"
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
| Is another score better? | Two scores are compared on the same leads. The one that is ahead must also pass every check above before it is called better. A short points table, learned from your older leads and tested on newer ones, shows whether something simpler would win. |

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

To host the page, put `dist-web/` on any web host. The included GitHub Pages workflow does it for a public repository. There is also a Dockerfile, which **has not been run yet**: it was written on a machine without Docker. CI builds and starts it, once there is a public repository.

## Can you trust the numbers?

| Claim | Result | Command |
|---|---|---|
| Statistics agree with scikit-learn, SciPy and slow textbook formulas | Equal to 10 decimal places on six data sets | `npm test` |
| A "95% range" holds the truth about 95% of the time | 94.1% to 95.0% in four simulations of 2,000 files | `npm test -- --silent=false --reporter=verbose` |
| Colleagues from one company do not fool it | With five colleagues per company, a useless score got a confident answer in 5.8% of 1,000 files. The aim is 5%. Taking colleagues for strangers gives 32.4% | `npm run bench:companies` |
| A score that stopped working is noticed | One that died partway was caught in 300 of 300 files. One that never changed was doubted in 15 of 1,500 | `npm run bench:traps` |
| Scores that are good for the wrong reason are caught | Of 2,000 files with a useless score that follows teams, calls or cleared values, 1,981 got no "yes". Of 2,600 useful ones beside them, 1,561 got a "yes" and 1,020 a question the file cannot settle, such as whether the score chose the team. 19 were judged wrongly: 9 were called useless, and 10 were told that the score had changed | `npm run bench:reasons` |
| A flattered score is not called the better one | A worse score, helped by cleared values, regions or a good year, was ahead in 765 of 1,000 files and called better in none. One that is really better was named in 199 of 200 | `npm run bench:versus` |
| Flags a real after-the-fact column | On 41,188 real bank sales calls, `duration` is the only one of 20 columns flagged | `npm run bench:bank` |

[More checks, and what the bank data does and does not show](docs/statistics.md#checking-all-this).

## What it cannot do

- **It cannot tell when a score was recorded.** It can only warn you.
- **It can misread a file.** Every report says which columns and values it used. Read that line before you trust the figure.
- **It judges ranking, not cause.** A good score does not prove that calling a lead changes the outcome.
- **It has not met many real files.** The leads in its tests are invented, apart from the bank data above.

[All known limits](docs/limits.md).

## Why not something else?

- **A pivot table** of win rate by score takes five minutes and is worth doing. It does not say whether the gap is luck, or whether bad fits and open leads made it.
- **An AI assistant** can work out the same figure if you know what to ask for. You would have to check each time what it counted as lost and which traps it looked for, and your leads leave your machine.
- **Your scoring tool's own report** only grades its own score, on its own scale.

[A longer comparison, with sources](docs/compared.md).

## Learn more

- [How each number is worked out](docs/statistics.md)
- [Everything it cannot do](docs/limits.md), and [how it compares](docs/compared.md)
- [HubSpot: putting back the score of day one](docs/hubspot.md)
- [Who this is for, and what would prove it wrong](docs/product.md)
- [How the code is laid out](docs/architecture.md)
- [Contributing](CONTRIBUTING.md), with [starter issues](docs/issues/), and [security](SECURITY.md)

Most of the code was written by an AI coding agent under direction. That is why the figures above come with commands.

MIT licensed. The typefaces, Gabarito and Instrument Sans, are under the SIL Open Font License.
