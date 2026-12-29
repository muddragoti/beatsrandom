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
| Backwards | The whole range is below 50 |
| No better than a coin flip | The range includes 50 and ends below 60 |
| Too close to call | The range includes 50 and reaches 60 or more |
| Only just / Yes / Yes, comfortably | The range is above 50, and the estimate is below 60 / 60 to 75 / 75 or more |
| Suspiciously good | The range is above 50, and the estimate is 95 or more |

The cut-offs at 60, 75 and 95 are judgement calls.

**Why 30.** With many losses, the standard error of the AUC near 0.5 is about √(1 ÷ (12 × wins)), or 0.053 at 30 wins. A score that truly picks 65 in 100 is then nearly three standard errors from a coin. In our simulation with 600 losses it was told apart 76% of the time at 30 wins and 40% at 10. With only 30 of *each* the odds are lower, so "too close to call" is a common and correct answer there.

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

"Alone" is two-fold cross-checked: each half of the leads is graded with weights learned from the other half, so a column cannot look good by memorising. Names, emails, IDs and free text are skipped.

These thresholds are judgement calls. They were set knowing that call duration in the bank data is a leak with an AUC near 0.8, so that benchmark is a demonstration, not independent proof.

## Could something simpler do better?

A points table built from your other columns, leaving out flagged ones, dates, IDs and owners. (`challenger.ts`)

1. Order leads by created date. The oldest 70% are for learning, the newest 30% for testing. Without dates the split is random, and the report says so.
2. Cut each column into a few levels. Each level's points come from how much more common it is among wins (weight of evidence, shrunk towards zero). Ten points double the odds.
3. Add up to five columns, one at a time, while a later slice *inside the learning part* improves by at least 0.005.
4. Test once on the newest 30%, against your score on the same leads, with the paired DeLong test.

It needs 40 wins to learn from and 20 to test on. Points are added as if columns were independent, so related columns are counted somewhat twice. It is a yardstick, not a model to deploy unexamined.

## Over time and by group

A period or group needs 10 wins and 10 losses to be shown. Older and newer halves are compared with a z-test on two independent AUCs.

Each group is compared with everyone else, and the p-values are Holm-adjusted for the number of groups. With five identical groups, 7.7% of 300 simulated files raised a false alarm, slightly above the intended 5%, since the test is approximate for small groups.

**Unsettled leads.** Nine in ten wins close within some number of days. Leads younger than that are marked, and the result is repeated without them.

## Can you take the number literally?

Shown only if the score looks like a probability: values between 0 and 1, or up to 100 with a percent sign or a name such as "probability". Leads are put in ten equal groups and the predicted rate is set against the actual one.

## Checking all this

`test/fixtures/make_reference.py` computes AUC with scikit-learn, Wilson intervals and normal tails with SciPy, and DeLong from its slow textbook definition in NumPy. The TypeScript must match. Property tests check, among others, that AUC equals the literal pair count, that reversing a score mirrors it, and that row order never matters.
