# Beats Random

**Does your lead score beat a coin flip?**

Take one lead you won and one you lost. A good lead score ranks the winner higher. A coin gets it right half the time. Beats Random takes a CSV of finished leads and tells you which one yours is closer to, with an honest range around the answer.

![Opening an example, reading the verdict, moving the slider for how many leads reps can call, and comparing with a simple points table](docs/images/demo.gif)

It runs in your browser or your terminal. Your leads are never uploaded: the page has no code that sends them. As a second lock, its security policy tells the browser to refuse fetches, form posts and remote images, and a test tries five ways round it. A policy cannot stop a page from opening another address, so that part rests on the code, which you can read. Once the page has loaded, it works without a connection.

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

The file needs a score and a won or lost column. Scores can be numbers, percentages, grades such as `A+` or `B2`, or words such as hot, warm and cold. A created date, a close date and a group such as lead source unlock more. Columns are found for you. Every answer names the ones it used and the values that counted as won and as lost, so you can correct the guess. If two columns could each be the score or the outcome, no name settles it, and they disagree, you get a question instead of an answer.

Who was lost is the hard part. "No" in a column called "Won" can mean lost or still open, and a HubSpot export marks customers in one column and turned-down leads in another. So the tool looks for a "Closed" column, a deal stage, a lead status, a date lost or a lost reason, and leaves open leads out. When it sees two ways to read them and they lead to different answers, you are asked. If it sees no sign of open leads, every "no" counts as lost, and that is said right beside the verdict. To settle it yourself:

```sh
node dist/cli/main.js leads.csv --lost-column "Lead Status" --lost "no response,chose competitor"
```

`npm test` reads 18 kinds of export, from HubSpot, Salesforce and Pipedrive files to hand-made sheets, in four situations each. The fate of every lead is known. Each file has to be read right, or lead to a question. `test/traps.test.ts` holds files that are read correctly and still mislead.

Two more columns make the answer safer, if you have them:

- **How often each lead was called**, such as "Number of times contacted". Reps call high scores first, and a lead nobody called cannot buy. That alone makes a useless score look good. With this column, such leads are left out.
- **The company**, or a work email address. Five contacts at one company that bought are one win, not five.

If the score was replaced or retuned along the way, look only at the newer leads: `--since 2026-03-01`.

A lead that converted is not always a sale. If your outcome is "Converted", the report says so.

## What it tells you

| Question | What you get |
|---|---|
| Does the score work? | "Picks the winner 74 times in 100, likely 71 to 77." Or "not enough results yet", if there are fewer than 30 wins or 30 losses. If it finds two ways to read the file and they disagree, it asks you instead of guessing. |
| What should we do now? | One next step under every verdict, such as "Call the best-scored leads first" or "Stop sorting the call list by this score". |
| What is it worth? | A slider: call this many leads a week, and the score finds this many wins against this many at random. |
| Does it spot buyers, or only bad fits? | Leads marked "Unqualified" or "Junk" are easy losses, and they flatter a score. If the answer does not hold without them, the verdict is "It spots bad fits, not buyers". |
| Does it find the large deals? | With an amount column: how much of the money won sits in the best-scored 20% of leads, with a range. |
| Is it backwards? | It says so. This happens when a scale is flipped in an export. |
| Is it cheating? | Columns that were filled in after the sale are flagged, because a score that uses them only looks good. |
| Would something simpler win? | A short points table is learned from your older leads and tested on your newer ones. |
| Did it get better or worse since last time? | `--compare last.json` tells a real change from luck. |
| Does it hold up? | Results over time and by group. If the newer half of your leads tells another story than the whole file, you get both figures and no single verdict. If the score fails for one group, such as one lead source, the verdict names it. The report says when a gap could be luck, when a group is too small to compare, and how many groups were left out. |

| | |
|---|---|
| ![The verdict page for a score that does nothing](docs/images/verdict.png) | ![Dark mode, with a score that is too good to be true](docs/images/dark.png) |
| ![The points table beating a useless score on newer leads](docs/images/simpler.png) | <img src="docs/images/phone.png" alt="The verdict on a phone" width="260"> |

The people and leads in every picture are invented. `npm run demo:data` regenerates them.

## The trap: today's score is not the score you used

Many systems keep raising a score as a deal moves along. Export today and the score already knows who bought, so it looks brilliant. What matters is the score each lead had when a rep chose whether to call.

On HubSpot, Beats Random can rebuild it from the property history:

```sh
export HUBSPOT_TOKEN=...            # a service key with the scope crm.objects.contacts.read
node dist/cli/main.js pull hubspot --score-property <your_score_property> --days 1 \
  --lost-property hs_lead_status --lost unqualified,bad_timing --out leads.csv
node dist/cli/main.js leads.csv
```

The internal name of your score is in HubSpot under Settings, Properties. The old built-in score, `hubspotscore`, [stopped updating on 31 August 2025](https://www.weidert.com/blog/hubspot-lead-scoring-tutorial), so use the one your team set up since.

A service key is made in HubSpot under Settings, Integrations. It replaces the older private app token, which also works.

You say which values mean lost. Name every status your team uses for a lead that is lost, above all the ones for good prospects who said no. If "unqualified" is the only one, the report can only say whether the score spots bad fits. Every contact that is neither won nor lost is marked open and stays out of the result.

A win counts if it lasted at least a day, even if the customer left later. One undone sooner is treated as a slip. A loss counts only if it still stands, because a lead that was reopened is not lost. If no contact has a value for a property you named, the command stops and asks you to check the spelling.

It only reads. The token comes from the environment and is kept out of messages. HubSpot keeps [up to 45 past values per contact property](https://knowledge.hubspot.com/properties/export-property-history). Where the old score or stage may be gone, the contact is left out and counted instead of guessed. Contacts made by a merge are left out too, because [a merge joins both histories](https://knowledge.hubspot.com/records/merge-records). An extra column you ask for with `--include` is dropped when its past value is gone for more than 5% of contacts.

> **Not yet tried on a real HubSpot account.** It is tested against a local stand-in server that pages, throttles and fails on purpose.

## Host the page yourself

The web app is a folder of static files. After `npm run build`, put `dist-web/` on any web host. The included GitHub Pages workflow does this for a public repository.

There is also a Dockerfile. **It has not been run**: it was written on a machine without Docker.

```sh
docker build -t beatsrandom .
docker run --rm -p 127.0.0.1:8080:8080 beatsrandom    # then open http://127.0.0.1:8080
```

## In a build

```sh
beatsrandom leads.csv --json                 # the full report
beatsrandom leads.csv --fail-under 60        # exit code 2 below 60 in 100
beatsrandom leads.csv --md report.md --card card.svg
beatsrandom leads.csv --compare last.json    # exit code 2 if the score clearly got worse
```

Exit codes: 0 fine, 1 problem with the input, 2 below the limit, 3 no verdict, because there are too few results or the file can be read two ways. `--help` lists the rest.

## Can you trust the numbers?

Each figure below comes from a command you can run.

| Claim | Result | Command |
|---|---|---|
| Statistics agree with scikit-learn, SciPy and a from-the-definition DeLong | AUC, ranges and p-values equal to 10 decimal places on six data sets | `npm test` |
| A "95% range" holds the truth about 95% of the time, if the leads are independent | 94.1% to 95.0% in four simulations of 2,000 files | `npm test -- --silent=false --reporter=verbose` |
| Colleagues from one company do not fool it | With 5 contacts per company, a useless score got a confident answer in 5.8% of 1,000 files. Counted as strangers it was 32.4%. The aim is 5% | `npm run bench:companies`, 2 minutes |
| At the 30-win minimum, a useful score (65 in 100) is told apart from a coin | 76% of the time with 600 losses, and about half the time (51%) with only 30. With 10 wins and 600 losses, 40% | same |
| Groups that behave the same are rarely called different | 3.2% to 7.0% of 1,000 invented files raise a false alarm, against an aim of 5% | `npm run bench:groups`, 6 to 9 minutes |
| Flags a real after-the-fact column | On 41,188 real bank sales calls, `duration` is the only one of 20 columns flagged | `npm run bench:bank` |
| The browser refuses to send data from the page | fetch, beacon, form, and images from another site or its own host are all refused by the policy itself | `npm run build && npm run test:e2e` |

The bank data is [Bank Marketing](https://archive.ics.uci.edu/dataset/222/bank+marketing) by Moro, Cortez and Rita, from the UCI repository, under CC BY 4.0. This shows the idea and is not independent proof, because the limits were set knowing that column. Its authors warn that call duration is not known before the call and should be dropped from any realistic model. Beats Random marks it "check", not "very likely", because at 82 in 100 it is suspicious and not proof.

That same run shows a limit. The points table, learned from the first 70% of calls, did *worse than a coin* on the last 30% (32 in 100). The calls span the 2008 crisis and the pattern reversed. The later test exists to catch exactly that.

## What it cannot do

- **It cannot tell when a score was recorded.** It can only warn you.
- **It can still misread a file.** It knows common English words for won, lost, open and bad fit, and tries other readings where it sees a reason to. A name or a word it has never met can get past that. So every report says which columns and values it used. Read that line before you trust the figure.
- **A plain "no" with nothing beside it counts as lost.** The report says so next to the verdict, but it cannot know better.
- **Leads nobody called look like losses.** If reps skipped low scores, the score helped cause its own result. A column with the number of calls fixes the worst of this. It does not help where low scores got one call and high scores got five. The report reminds you when no such column was found.
- **It judges ranking, not cause.** A good score does not prove that calling a lead changes the outcome.
- **The leak check has blind spots.** Its thresholds are judgement calls. A leaking column that predicts only modestly gets through.
- **A group that really differs can go unnoticed.** With 15 wins and 45 losses in each group, one that picked 50 among others at 75 was missed 48% of the time.
- **Files are read whole.** 100,000 rows took 3.8 to 5.4 seconds in Chrome on one laptop when it was mostly idle, and up to 12 when it was busy with other work. Millions will not fit.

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
- [How the code is laid out](docs/architecture.md)
- [Contributing](CONTRIBUTING.md), with [starter issues](docs/issues/)
- [Security](SECURITY.md)

Most of the code was written by an AI coding agent under direction. That is why the figures above come with commands.

MIT licensed. The typefaces, Gabarito and Instrument Sans, are under the SIL Open Font License.
