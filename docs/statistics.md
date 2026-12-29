# How each number is worked out

Code references are to `src/core`. Everything here is standard except the thresholds, which are marked as judgement calls.

## Picks the winner N times in 100

This is the area under the ROC curve (AUC). Take every pair of one won and one lost lead. Count 1 if the won lead has the higher score, ½ if they tie, 0 otherwise. The average is the AUC, and N is that times 100. It is 50 for a coin and 100 for a perfect ranking. Only a flawless score is ever shown as 100.

AUC ignores the scale of the score, so a 1 to 5 grade and a 0 to 1,000 number can be compared. It also ignores the win rate.

**Range.** DeLong, DeLong and Clarke-Pearson (1988), using the fast rank method of Sun and Xu (2014). The interval is built on the logit scale so it stays between 0 and 1. If the score separates every win from every loss, that method gives zero width, which is false certainty, so a rule-of-three bound is used instead. (`auc.ts`)

## The verdict

| Verdict | Rule |
|---|---|
| Not enough results yet | Fewer than 30 wins or 30 losses |
| No verdict | The file can be read in two ways, and they lead to different verdicts |
| Suspiciously bad | The range is below 50, and the estimate is 5 or less |
| Backwards | The whole range is below 50 |
| No better than a coin flip | The range includes 50 and ends below 60 |
| Too close to call | The range includes 50 and reaches 60 or more |
| Only just / Yes / Yes, comfortably | The range is above 50, and the estimate is below 60 / 60 to 75 / 75 or more |
| Suspiciously good | The range is above 50, and the estimate is 95 or more |

The cut-offs at 5, 60, 75 and 95 are judgement calls.

**When a file can be read two ways.** The whole answer is worked out both ways. If the verdicts match, the report says which reading it used. If not, there is no verdict, only the question to settle. (`analyze.ts`) This covers:

- **Numbers.** "1,234" can be 1,234 or a little over 1. Clear values in the same column, such as "12,5" or "1.234,5", settle it. So do whole numbers from 100 to 999 with none of 1,000 or more left unmarked. In a comma-separated file "1.234" stays in doubt.
- **The outcome.** Every other column that looks like won or lost. A yes or no column with an unrelated name, such as "Do Not Call" or "Target Account", is never taken for the outcome. One that could mean a sale or something earlier, such as "Booked", "Signed" or "Payment Status", is used only if the file has nothing better, and then you are asked first. A column that only knows customers, such as a lifecycle stage, is checked too: if it names other winners than "Converted" does, you are asked. Not taken either is one called "Closed", which can mean won or only finished, or "Existing Customer", which says what a lead was before.
- **The score.** Every other column of numbers, grades or words with a name such as "rating" or "probability". If only one is called "lead score", that name settles it, and a note names any other that would give a different answer. A second score with too few results to judge is ignored.
- **Repeated leads.** Exact copies of a row are counted once when the file has an ID, email or name. Other rows with the same ID or email are counted, but the answer is also worked out with each lead once.

**Who was lost.** Values that start with won, lost, unqualified, disqualified, rejected or not converted count as such, also after "Closed" or a stage number: "Closed Lost - No budget", "7 - Closed Won". If the outcome only knows wins, the values that mean lost are taken from the lead status. A value that is neither known nor a usual open stage, such as "Ghosted", is left out and named in a note. The answer is also worked out with those leads as lost. If the verdict changes and they add more than 5% to the losses, you are asked. The 5% is a judgement call. (`readOutcome` in `columns.ts`)

**Open leads behind a plain "no".** When losses are marked only by "no", 0 or a blank, a "no" can mean "not yet". A yes or no column called "Closed" or "Lost", or else a stage or status column that has a word for lost or says "Closed", then decides: rows that are neither won, lost nor closed there are left out and counted. The name alone is not enough, because a "Lead Status" may only say who was qualified. At least nine in ten wins must sit under a won or closed value, or under a value that nearly only wins have. If they do not, the next such column is tried. Stage names may carry the name of their pipeline, as in "Closed won (Sales Pipeline)". If only the wins do not fit, but the status shows some of the other leads as still being worked, the answer is worked out with and without those, and you are asked if it matters. If the file has no such column, the report warns that the "no" rows may include open leads. (`openColumn` in `columns.ts`)

**Dates.** The created date is a column of dates with "created" in its name, then "Lead Date" or "Date", then words such as received, submitted or opened. The date won is one with "closed", "won" or "converted". Expected, estimated, last, next and lost dates are never used, nor is the arrival of a payment or a proposal. If the file has dates but one of the two is not recognised, the report says so, because leads too new to judge cannot be found without both.

**A quote mark in the wrong place.** One stray `"` can swallow hundreds of rows into one cell. The file is refused, with the line number, if the mark is never closed, if text follows the closing mark of a cell that spans lines, or if three or more whole lines inside a cell each split into as many cells as the header. A mark that swallows only a few rows can still get through. "NA" is a blank in columns of numbers and dates, and a value elsewhere, since it can mean North America.

**Why 30.** With many losses, the standard error of the AUC near 0.5 is about √(1 ÷ (12 × wins)), or 0.053 at 30 wins. A score that truly picks 65 in 100 is then nearly three standard errors from a coin. In our simulation with 600 losses it was told apart 76% of the time at 30 wins and 40% at 10. With only 30 of *each* it was told apart 51% of the time, so "too close to call" is a common and correct answer there.

## If reps can only call some of them

Sort by score and count wins among the first K leads. Where the cut falls inside a tie, the wins in that tie are shared out evenly, because the score gives no order there. Random order finds K × wins ÷ leads on average.

The range is a stratified bootstrap: wins and losses are redrawn separately, 1,000 times (300 above 50,000 leads), with a fixed seed so the same file always gives the same answer. (`lift.ts`)

## Win rate by score

Ten equal groups, best first, with ties shared the same way. A score with ten or fewer values gets one bar per value. Ranges are Wilson intervals.

## Columns that may know the answer already

A column is flagged when any of these hold (`leaks.ts`):

| Sign | Level |
|---|---|
| Filled in for 90% or more of one outcome and 10% or less of the other | Very likely |
| A date later than the win for half or more of won leads | Very likely |
| Alone, it picks the winner 90 or more times in 100 | Very likely |
| Alone, 80 to 90 times | Check |
| Filled in 50 points more often for one outcome | Check |

"Alone" is two-fold cross-checked: each half of the leads is graded with weights learned from the other half, so a column cannot look good by memorising. Names, emails, IDs and free text are skipped. A column that is an outcome itself, such as a stage beside "Won", is marked "expected", because it only says the same thing again.

These thresholds are judgement calls. They were set knowing that call duration in the bank data is a leak with an AUC near 0.8, so that benchmark is a demonstration, not independent proof.

## Could something simpler do better?

A points table built from your other columns, leaving out flagged ones, other scores, the lead status that says who was lost, dates, IDs and owners. (`challenger.ts`)

1. Order leads by created date. The oldest 70% are for learning, the newest 30% for testing. Leads too new to judge are kept out, and so are undated ones. If more than 20% have no date, the split is random instead. The report says which it was and who was left out.
2. Cut each column into a few levels. A level needs 20 leads, or 1% in a large file, and as few as 5 in a small one. Each level's points come from how much more common it is among wins (weight of evidence, shrunk towards zero). Ten points double the odds.
3. Add up to five columns, one at a time, while a later slice *inside the learning part* improves by at least 0.005.
4. Test once on the newest 30%, against your score on the same leads, with the paired DeLong test.

It needs 40 wins to learn from and 20 to test on. Points are added as if columns were independent, so related columns are counted somewhat twice. It is a yardstick, not a model to deploy unexamined.

## Over time and by group

A period or group needs 10 wins and 10 losses to be shown. Older and newer halves are compared with a z-test on two independent AUCs.

Each group is compared with everyone else, and the p-values are Holm-adjusted for the number of groups. Two groups are simply compared with each other, which is one test and needs no adjusting. The 12 largest groups are always listed. Beyond those, every group with enough results is compared too, up to the 50 largest. The report says how many were left out. Both comparisons are made on the logit scale, where the error of an AUC near 100 is more even. A flawless group gets half a wrong pair and the Hanley and McNeil (1982) standard error, because DeLong gives it none. (`compareIndependent` in `auc.ts`)

How often does it cry wolf? In `npm run bench:groups` every group is truly the same, so any flag is wrong. The aim is 5% of files. One lead in four is won, 1,000 files per cell:

| The score truly picks | 5 groups, 600 leads | 5 groups, 250 leads | 10 groups, 1,200 leads |
|---|---|---|---|
| 50 | 4.6% | 3.2% | 5.3% |
| 65 | 4.1% | 3.4% | 5.0% |
| 80 | 4.7% | 3.5% | 5.5% |
| 90 | 5.3% | 4.3% | 6.3% |
| 95 | 5.3% | 3.3% | 7.0% |

The worst is 7.0%, for a very strong score split into ten groups. Before the move to the logit scale, strong scores raised a false alarm in up to 16% of 300 files.

It also misses real differences. When one group truly picked 50 and the rest 75, with 15 wins and 45 losses each, it was missed in 48% of 1,000 files. So the report says "not clearly different", never "the same", and "too few results to compare" where nothing was tested.

**Unsettled leads.** Nine in ten wins close within some number of days. Leads younger than that have not had a fair chance to be won. If they are more than 10% of the file, the whole report leaves them out, says how many, and gives the figure with them for comparison. Otherwise they are marked, and the result is repeated without them. The points table never uses them. This needs created and close dates and at least 20 dated wins. The file is taken to reach as far as its newest created date or win. Close dates of leads that were not won are ignored, because they may only be expected, and so are dates later than today. "Create date" is preferred over a plain "date", and "close" or "won" over "converted". Dates of the last activity, a change or a first conversion are never used. The 10% is a judgement call. Recent wins are mostly quick ones, so the waiting time may be put a little too short.

## Can you take the number literally?

Shown only if the score looks like a probability: numbers between 0 and 1, percentages, or numbers with a name such as "probability" that run past 50 and not past 100. Words, grades and 1 to 10 scales are never read as a chance. The 50 is a judgement call. Leads are put in ten equal groups and the predicted rate is set against the actual one.

## Checking all this

`test/fixtures/make_reference.py` computes AUC with scikit-learn, Wilson intervals and normal tails with SciPy, and DeLong from its slow textbook definition in NumPy. The TypeScript must match. Property tests check, among others, that AUC equals the literal pair count, that reversing a score mirrors it, and that row order never matters. `test/misread.test.ts` holds files that once got a confident wrong answer.
