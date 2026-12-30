# How each number is worked out

Code references are to `src/core`. Everything here is standard except the thresholds, which are marked as judgement calls.

## Picks the winner N times in 100

This is the area under the ROC curve (AUC). Take every pair of one won and one lost lead. Count 1 if the won lead has the higher score, ½ if they tie, 0 otherwise. The average is the AUC, and N is that times 100. It is 50 for a coin and 100 for a perfect ranking. Only a flawless score is ever shown as 100.

AUC ignores the scale of the score, so a 1 to 5 grade and a 0 to 1,000 number can be compared. It also ignores the win rate.

**Range.** DeLong, DeLong and Clarke-Pearson (1988), using the fast rank method of Sun and Xu (2014). The interval is built on the logit scale so it stays between 0 and 1. If the score separates every win from every loss, that method gives zero width, which is false certainty, so a rule-of-three bound is used instead. (`auc.ts`)

**Several contacts from one company.** Colleagues are won or lost together and often have similar scores, so they are not separate proof. When the file has a company, account, client or domain column, or work email addresses, each company counts as one source of chance: the DeLong parts of its leads are added up before their spread is taken, as in Obuchowski (1997). The figure itself does not change, only its range. Leads belong together if they share the company name. The email domain is used where the name is blank, and to join two spellings of one name. If several columns hold email addresses, the lead's own at work comes first, unless another one is filled more than four times as often. The address of a broker or a partner is used only when there is nothing else, and that of an owner or a rep never. The four is a judgement call. A name found at five or more unrelated domains, none of them holding half of its leads, is taken for a word such as "Consultant" and joins nobody. A domain with five or more unrelated names is taken for an internet provider. Unrelated means that they do not look alike: firm.com and firm.de both go with "Firm", and "Firm UK" and "Firm Spain" both go with firm.com. The five is a judgement call. (`companies` in `related.ts`) With fewer than 30 companies there is no verdict, because a range worked out from so few cannot be trusted: with 25 companies and a useless score, 6 in 10 of 200 files got a confident wrong answer before this rule. One very large company does the same harm. If a third of the leads come from one, its luck decides the result. So the companies are also weighed by size: the count of leads, squared, over the sum of each company's leads squared. That is the number of equally large companies that would be as much proof. Below 15 there is no verdict either. The 15 is a judgement call. (`tooFewFirms` in `verdict.ts`) A column with a vague name such as "Business" needs ten different values to be taken for a company. `npm run bench:companies` gives each company one outcome and scores that share 80% of their spread, 1,000 files of 1,000 leads per line:

| Contacts per company | Useless score gets a confident answer | The same, counted as strangers | 95% range holds the truth | The same, counted as strangers |
|---|---|---|---|---|
| 1 | 4.9% | 4.9% | 94.6% | 94.6% |
| 3 | 5.0% | 22.5% | 94.0% | 77.1% |
| 5 | 5.8% | 32.4% | 94.6% | 68.3% |

The ranges on wins found, money and groups redraw or add up whole companies in the same way. The win rate bars are widened instead. (`related.ts`)

## The verdict

| Verdict | Rule |
|---|---|
| Not enough results yet | Fewer than 30 wins or 30 losses |
| Not enough companies yet | The leads come from fewer than 30 companies, or a few large ones hold most of them |
| No verdict | The file can be read in two ways, and they lead to different verdicts |
| It spots bad fits, not buyers | Above 50 with all losses, but not without the leads marked as a bad fit |
| It spots bad fits. Buyers are untested | Above 50, but fewer than 30 losses are left without the bad fits, which are most of them |
| It follows who was called, not who buys | Above 50 with all losses, but not among the leads that somebody called |
| The score, or the extra calls? | Above 50, but not among leads that were called about as often, and only the total of calls is known |
| Effort explains it, not the score | The same, and the calls are those of each lead's first days |
| It only knows who scores 0 | Above 50, but not without the leads that share one score, which many lost and few won leads have |
| It tells groups apart, not leads | Above 50 with all leads, but not among leads of the same group |
| Most lost leads were never called | Above 50, but fewer than 30 losses are left among the leads that somebody called |
| Suspiciously bad | The range is below 50, and the estimate is 5 or less |
| Backwards | The whole range is below 50. With a rank, or a scale of up to five steps, "unless 1 is your best" |
| No better than a coin flip | The range includes 50 and ends below 60 |
| Too close to call | The range includes 50 and reaches 60 or more |
| Only at the very top | One of the two above, but the best-scored few won at least twice as often as the rest |
| Only just / Yes / Yes, comfortably | The range is above 50, and the estimate is below 60 / 60 to 75 / 75 or more |
| Yes, if it is the day-one score | The range is above 50, and the estimate is 85 to 95 |
| Suspiciously good | The range is above 50, and the estimate is 95 or more |

The cut-offs at 5, 60, 75, 85 and 95 are judgement calls.

**When a file can be read two ways.** The whole answer is worked out both ways. If the verdicts match, the report says which reading it used. If not, there is no verdict, only the question to settle. (`doubts.ts`) This covers:

- **Numbers.** "1,234" can be 1,234 or a little over 1. Clear values in the same column, such as "12,5" or "1.234,5", settle it. So do whole numbers from 100 to 999 with none of 1,000 or more left unmarked. In a comma-separated file "1.234" stays in doubt. So does "0.42" in a column that also holds "85%": it is read as 42%, and the other reading is checked.
- **Scores that cannot be read.** "90+" and ">90" rank just above 90. "Not scored" is no score. If more than 1% of finished leads have another score that cannot be read, such as "Platinum", the answer is worked out with those as the best and as the worst.
- **The outcome.** Every other column that looks like won or lost. A yes or no column with an unrelated name, such as "Do Not Call" or "Target Account", is never taken for the outcome. One that could mean a sale or something earlier, such as "Booked", "Signed" or "Payment Status", is used only if the file has nothing better, and then you are asked first. A column that only knows customers, such as a lifecycle stage, is checked too: if it names other winners than "Converted" does, you are asked. Not taken either is one called "Closed", which can mean won or only finished, or "Existing Customer", which says what a lead was before.
- **The score.** Every other column of numbers, grades or words with a name such as "rating" or "probability". If only one is called "lead score", that name settles it, and a note names any other that would give a different answer. A second score with too few results to judge is ignored.
- **Repeated leads.** Exact copies of a row are counted once when the file has an ID, email or name. Other rows with the same ID or email are counted, but the answer is also worked out with each lead once.

**Who was lost.** Values that start with won, lost, unqualified, disqualified, rejected, not converted or not interested count as such, also after "Closed" or a stage number: "Closed Lost - No budget", "7 - Closed Won". "Won't buy" and "Won by competitor" are losses. "Booked" is a win only when the column has no other word for one. If the outcome only knows wins, as a lifecycle stage or a date won does, losses are taken from a column of lost dates, or else from the words for lost in the lead status. That column must mark at least 30 of the other leads, or a tenth of them, and no more than a tenth of the wins. A value that is neither known nor a usual open stage, such as "Ghosted", is left out and named in a note. The answer is also worked out with those leads as lost. If the verdict changes and they add more than 5% to the losses, you are asked. If it does not, but they would add 5% or more, the report gives the win rate both ways. The 5% is a judgement call. HubSpot's "Bad timing" counts as lost. (`readOutcome` in `columns.ts`)

**Open leads behind a plain "no".** When losses are marked only by "no", 0 or a blank, a "no" can mean "not yet". A yes or no column called "Closed" or "Lost", or else a stage or status column that has a word for lost or says "Closed", then decides: rows that are neither won, lost nor closed there are left out and counted. The name alone is not enough, because a "Lead Status" may only say who was qualified. At least nine in ten wins must sit under a won or closed value, or under a value that nearly only wins have. If they do not, the next such column is tried. Stage names may carry the name of their pipeline, as in "Closed won (Sales Pipeline)". If the file has no such column, other signs are tried, and the answer is worked out with and without the leads they show as open: a status that says they are still being worked, a close date that is blank or still to come, a next step, a follow-up date still to come, or a blank lost reason. If the status holds words the tool does not know, those with the lowest scores are taken for open one after the other, and then those with the highest, for up to 12 words. If any of this changes the answer, you are asked. If not, or if there is no sign at all, every "no" counts as lost and the report says so beside the verdict. (`openColumn` in `columns.ts`, `lostOrOpen` in `doubts.ts`)

**Bad fits.** A lead marked unqualified, disqualified, junk, spam, invalid or a bad fit was never a real prospect. Telling those from buyers is easier than telling who buys. So when a score beats a coin, the answer is worked out again without them. If it no longer does, that is the verdict, and all figures are for the leads that were worked. If it still does, the second figure is given when it differs by 3 or more. A team may use "Unqualified" for every lost lead. The report says what follows in that case too. (`select.ts`)

**Leads nobody called.** Reps start with the high scores, and a lead without a call cannot be won. So the score helps to cause its own result. If a column says how often a lead was called or contacted, or when last, and a lead without any was almost never won, the lost leads without any are left out. The verdict is for the rest. The report gives the figure with them too, when it differs by 3 or more. (`amongCalled` in `select.ts`)

**Leads that were called more often.** A lead called once had less chance than one called five times. Won leads get more calls because they go on, so only lost leads can show whether effort followed the score. If the number of calls tells the best-scored third of them from the worst-scored third (AUC above 0.6, with its whole range), each lead is compared only with others that were called as often, or within tenths if there are more than eight different numbers. A lead whose calls were not written down is compared with none, because nobody knows which ones it belongs with. In `npm run bench:reasons`, calls explain the wins and a quarter of the counts are blank: a useless score still got a yes in 8 of 200 files. With calls of the first week it was 4 of 200, and none of 800 good scores that reps followed was called useless. Where a call plan gives each tenth of the scores its own number of calls, 3 of 200 good scores were refused, 65 got a yes and 129 a question. If the score still beats a coin then, the second figure stands beside the first. If it does not, the kind of count decides. Calls of the first 14 days or fewer were made before anybody knew how a lead would go, as long as deals take longer than that. So if the dates in the file show that at most one won deal in ten closed within those days, the verdict can be that effort explains it. A good score still has little to show there when the calls were planned by it, one number for each range of scores, because leads called equally often then have nearly the same score. So the tool works out what the score would reach among them if the score alone decided who wins. Nobody knows how the chance to win rises with a score, so this is worked out twice, with a smooth logistic curve over the score order and with steps that can follow a sudden jump. The lower answer counts. Only a result whose whole likely range lies below that is a refusal. Otherwise the question stays open. If more than one in ten closed within those days, or the file has no such dates, the question stays open. A total also counts the calls a lead got *because* it was going well. A good score that reps follow then looks the same as a useless one, so the report leaves the question open and says what would answer it. The 0.6 is a judgement call. (`sameEffort` in `select.ts`)

**Scores that were cleared.** Some systems set a score to 0 once a lead is lost. Then that one score gives the loss away. So when a score beats a coin, and one value holds a tenth or more of the lost leads and at most half as large a share of the won ones, the answer is worked out again without that value. A value that is not the lowest must also be five times as common as a usual one. If it no longer beats a coin, or falls to "only just" by a real amount, that is the verdict. If it does, the second figure is given when it differs by 3 or more. Honest zeros are treated the same, and a score that sorts the other leads well still passes. If a second or third value is just as crowded, as when each reason for a loss sets its own score, those are left out as well. On a scale of ten values or fewer, the lowest one carries much of what a good score knows. There the verdict changes only if the other leads show that less than half of the edge is left. If they do not show it, the report points the value out beside the verdict. With three values it never does more than that. In `npm run bench:reasons`, where 4 in 10 lost leads were moved to the lowest of four grades, 193 of 200 useless scores were caught in files of 1,500 leads. In smaller files more of them end as a remark. (`aboveFloor` in `select.ts`)

**Scores that only tell groups apart.** An enterprise team can both get higher scores and win more. Over all leads the score then looks good, though it helps nobody inside either team. So the answer is worked out again with each lead compared only to others in the same group. If it no longer beats a coin, or falls to "only just" by a real amount, and the change is unlikely to be luck, that is the verdict, provided it is also less than a good score would show there. Each group holds only a part of all scores, so a good score shows less inside them too. How much less is worked out as for calls, and where the result does not rule it out, the report asks. Where a lead came from (a column with source, channel, campaign or medium in its name, but not one that names a person, a place or a sum of money, such as "Channel Manager", "Source Region" or "Campaign Cost") is treated differently. It is known on the first day, scores count it, and a rep does choose between a demo request and a cold list. There the "yes" stands, and the report says how much of it is left among leads of one source. If the score is the wrong way round there, it gets no "yes". A real amount is 3 or more, or half of what the score had above 50. Groups can also be the score itself in bands, as when the best scores go to the senior team. Comparing inside those would throw the score away. But a region can hold a range of scores of its own too, and then the score really is no help inside it. The file looks the same in both cases. So when at least 85% of leads are in the group that their score predicts, and the score does not hold inside the groups, the report asks which came first. It does not ask if the score is clearly the wrong way round inside them, because a good score hardly ever is. The 85% is a judgement call. It leaves room for leads that were handed to another team. The groups are those of one column, the one used for "Does it work for every group?". Columns such as a tier or a grade are skipped, because they are usually made from the score. In `npm run bench:reasons`, no useless score got a yes in 400 files with regions, and none of 800 useful ones was called useless. In a harder case the win rate jumps from 8% to 40% at one score, and a quarter of the leads were moved to another team: 6 of 200 useful scores were called useless, and 43 got a question. In 254 of the 600 where teams were made from the score, the report asked. (`insideGroups` in `select.ts`)

**When scores and win rates both move.** If scores crept up over the year while the win rate rose, new leads have both higher scores and more wins, and a useless score looks good. So the answer is worked out again with each lead compared only to others created in the same month. If that changes the verdict, or the figure by 3 or more, and is unlikely to be luck (p under 0.01), it is the one shown, and the report says so. (`byMonth` in `select.ts`)

**When the score itself was changed.** The older and newer half of the leads are compared. If they differ (p under 0.01), and the newer half would get another kind of verdict than the whole file or is 10 or more away from it, there is no single verdict. The report gives both figures and asks for the day the score changed. A score can also stop working later than halfway. So six more moments are tried, from 60% to 90% of the way through, with a stricter limit (p under 0.002) because there are several. A useful score that died after 60%, 75% or 85% of 2,400 leads was caught in every one of 300 files. A score that never changed was wrongly doubted in 15 of 1,500 (`npm run bench:traps`). The moment is always the start of a day, so all leads of one day are on the same side. The same goes for leads without a created date, which are often old ones moved over from another system. The 10 is a judgement call. (`changed` in `analyze.ts`, `changePoint` in `groups.ts`, `undatedDiffer` in `doubts.ts`)

**Files with only the leads above a cut-off.** Deals are often made only from leads that scored enough. Then the pairs a score finds easy are missing, and it looks weaker than it is. The report says so when the lowest score is at least a fifth of the way up the scale and the scores do not thin out towards it: 7% or more lie in the lowest tenth of the range. Then no advice to drop the score is given. These limits are judgement calls. (`cutOff` in `analyze.ts`)

**Right only at the very top.** Pairs drawn at random hardly ever hold one of the best-scored 2%, so the AUC cannot show that those win far more often. When a score is at most "Only just", the win rates of the best-scored 1, 2, 5 and 10% are set against the rest. One counts if it is at least twice as high and that many wins would come up by luck less than once in 400 times, which allows for looking four times. Colleagues count once. Where one lead in 50 won half the time and the rest one time in ten, it was seen in 199 of 200 files. A useless score passed in 2 of 600. (`top.ts`)

**Scores set after the sale.** Some systems set a won lead to 0 or 100. When one end of the scale holds many wins and hardly any losses, the answer is worked out without those leads as well. If it changes, you are asked. (`setAfterwards` in `doubts.ts`)

**Dates.** The created date is a column of dates with "created" in its name, then "Lead Date" or "Date", then words such as received, submitted or opened. The date won is one with "closed", "won" or "converted". Expected, estimated, last, next and lost dates are never used, nor is the arrival of a payment or a proposal. If the file has dates but one of the two is not recognised, or is there but cannot be read, the report says so, because leads too new to judge cannot be found without both. Day numbers from a spreadsheet, such as 45678, are read as dates in a column named as one.

**Excel workbooks.** The visible sheet with the most rows is read, and a note names it if others hold something too. A formula counts with the result that Excel stored. Files that a script wrote often hold formulas without a result, or 0 in their place together with a note that Excel should calculate them. Such a column is empty, so another one could take its place, or a check could be skipped without a word. If it is used, or its name says that it could hold the score, the outcome, a date, the calls, the company or the group, the report refuses and names it. Any other one is read as blank, and a note says so. A single cell, such as a total, does no harm. A number is a date if its cell is formatted as one, so no guess is needed there. (`xlsx.ts`)

**A quote mark in the wrong place.** One stray `"` can swallow hundreds of rows into one cell. The file is refused, with the line number, if the mark is never closed, if text follows the closing mark of a cell that spans lines, or if three or more whole lines inside a cell each split into as many cells as the header. A mark that swallows only a few rows can still get through. "NA" is a blank in columns of numbers and dates, and a value elsewhere, since it can mean North America.

**Why 30.** With many losses, the standard error of the AUC near 0.5 is about √(1 ÷ (12 × wins)), or 0.053 at 30 wins. A score that truly picks 65 in 100 is then nearly three standard errors from a coin. In our simulation with 600 losses it was told apart 76% of the time at 30 wins and 40% at 10 (`npm test -- --silent=false --reporter=verbose`). With only 30 of *each* it was told apart 51% of the time, so "too close to call" is a common and correct answer there.

## If reps can only call some of them

Sort by score and count wins among the first K leads. Where the cut falls inside a tie, the wins in that tie are shared out evenly, because the score gives no order there. Random order finds K × wins ÷ leads on average.

The range is a stratified bootstrap: wins and losses are redrawn separately, 1,000 times (300 above 50,000 leads), with a fixed seed so the same file always gives the same answer. (`lift.ts`)

**Money.** With an amount for at least 30 won deals and half of all wins, in one currency, the report gives the share of the money that sits in the best-scored fifth of leads. The range redraws the won deals 1,000 times (300 above 5,000 deals). The edge of that fifth is held fixed, so the range is slightly too narrow in small files. "Annual Revenue" and the like are the size of the lead's own company, and are not used. (`money.ts`)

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

A points table built from your other columns, leaving out flagged ones, figures that go on growing while a lead is worked, other scores, the lead status that says who was lost, dates, IDs and owners. (`challenger.ts`)

Won leads are worked longest, so in an export made later they have more activities, page views, opened emails and meetings. Newer leads show the same, so testing on those does not give it away. Such columns are known by their names and never used, unless the name says that they date from the first day, as in "Page views at creation". The report lists them. (`keepsGrowing` in `related.ts`)

1. Order leads by created date. The oldest 70% are for learning, the newest 30% for testing. Leads too new to judge are kept out, and so are undated ones. If more than 20% have no date, the split is random instead. The report says which it was and who was left out.
2. Cut each column into a few levels. A level needs 20 leads, or 1% in a large file, and as few as 5 in a small one. Each level's points come from how much more common it is among wins (weight of evidence, shrunk towards zero). Ten points double the odds.
3. Add up to five columns, one at a time, while a later slice *inside the learning part* improves by at least 0.005.
4. Test once on the newest 30%, against your score on the same leads, with the paired DeLong test.

It needs 40 wins to learn from and 20 to test on. Points are added as if columns were independent, so related columns are counted somewhat twice. It is a yardstick, not a model to deploy unexamined.

## Over time and by group

A period or group needs 10 wins and 10 losses to be shown. Older and newer halves are compared with a z-test on two independent AUCs.

Each group is compared with everyone else, where each lead is again compared only with leads of its own group. Otherwise a score that knows which group wins more would look worse inside any single one. The p-values are Holm-adjusted for the number of groups. Two groups are simply compared with each other, which is one test and needs no adjusting. The 12 largest groups are always listed. Beyond those, every group with enough results is compared too, up to the 50 largest. The report says how many were left out. Both comparisons are made on the logit scale, where the error of an AUC near 100 is more even. A flawless group gets half a wrong pair and the Hanley and McNeil (1982) standard error, because DeLong gives it none. (`compareIndependent` in `auc.ts`)

`--compare` sets a report beside an earlier one in the same way, as two independent samples. If many leads are in both files, a real change is harder to see than this test assumes, so it errs towards "could be luck".

How often does it cry wolf? In `npm run bench:groups` every group is truly the same, so any flag is wrong. The aim is 5% of files. One lead in four is won, 1,000 files per cell:

| The score truly picks | 5 groups, 600 leads | 5 groups, 250 leads | 10 groups, 1,200 leads |
|---|---|---|---|
| 50 | 4.7% | 3.3% | 5.4% |
| 65 | 3.8% | 3.0% | 4.9% |
| 80 | 5.0% | 4.0% | 5.9% |
| 90 | 5.0% | 4.2% | 6.9% |
| 95 | 5.2% | 2.6% | 6.9% |

The worst is 6.9%, for a very strong score split into ten groups. Before the move to the logit scale, strong scores raised a false alarm in up to 16% of 300 files.

It also misses real differences. When one group truly picked 50 and the rest 75, with 15 wins and 45 losses each, it was missed in 48% of 1,000 files. So the report says "not clearly different", never "the same", and "too few results to compare" where nothing was tested.

**Unsettled leads.** Nine in ten wins close within some number of days. Leads younger than that have not had a fair chance to be won. If they are more than 10% of the file, the whole report leaves them out, says how many, and gives the figure with them for comparison. Otherwise they are marked, and the result is repeated without them. The points table never uses them. This needs created and close dates and at least 20 dated wins. The file is taken to reach as far as its newest created date or win. Close dates of leads that were not won are ignored, because they may only be expected, and so are dates later than today. "Create date" is preferred over a plain "date", and "close" or "won" over "converted". Dates of the last activity, a change or a first conversion are never used. The 10% is a judgement call. Recent wins are mostly quick ones, so the waiting time may be put a little too short.

## Two scores in one file

`--versus`, or "Compare with another score" on the page, takes the leads that have both and compares the two AUCs with the paired DeLong test, which allows for both scores being judged on the same leads. Leads of one company count as one source of chance here too. One is ahead if p is under 0.05. It is called better only if it also gets a yes by itself, with every check described above, and stays ahead in up to three closer comparisons: without the leads whose score, in either column, many lost and few won leads share; among leads created in the same month; and among leads of the same group. Otherwise the report says what the closer look found. If neither is ahead, it still gives the closer figures when one of them moves by 3 or more. In `npm run bench:versus`, a worse score that was flattered in one of these ways was ahead in 765 of 1,000 files and called better in none. A score that is really better was named in 199 of 200. A column where 1 seems to be the best is turned around first, and the report says so. When the scores of one were put back to the day each lead arrived, no winner is named, because the other may have seen how deals ended. If neither range is above 50, the report says that neither beats a coin. It needs 30 wins and 30 losses that have both. The comparison is only fair if both scores are from the day each lead arrived, and the report says so. (`against` in `analyze.ts`)

## Can you take the number literally?

Shown only if the score looks like a probability: numbers between 0 and 1, percentages, or numbers with a name such as "probability" that run past 50 and not past 100. Words, grades and 1 to 10 scales are never read as a chance. The 50 is a judgement call. Leads are put in ten equal groups and the predicted rate is set against the actual one.

## Checking all this

`test/fixtures/make_reference.py` computes AUC with scikit-learn, Wilson intervals and normal tails with SciPy, and the rest in NumPy from slow textbook definitions: DeLong pair by pair, and the results within a month, with companies counted once, and for two scores compared that way, by looking at every pair of leads. The TypeScript must match to 10 decimal places. Property tests check, among others, that AUC equals the literal pair count, that reversing a score mirrors it, and that row order never matters.

`npm test` also reads 18 kinds of export, from HubSpot, Salesforce and Pipedrive files to hand-made sheets, in four situations each. The fate of every lead is known. Each file has to be read right, or lead to a question. `test/misread.test.ts` holds files that once got a confident wrong answer, and `test/traps.test.ts` and `test/compare.test.ts` files that were read correctly and misled all the same. Those are drawn many times over, because one lucky draw proves nothing.

`npm run build && npm run test:e2e` opens the page in Chrome and tries to send data out of it: fetch, beacon, form, and images from another site or its own host are all refused by the policy itself.

**The bank data.** `npm run bench:bank` uses [Bank Marketing](https://archive.ics.uci.edu/dataset/222/bank+marketing) by Moro, Cortez and Rita, from the UCI repository, under CC BY 4.0. Its authors warn that call duration is not known before the call and should be dropped from any realistic model. Beats Random marks it "check", not "very likely", because at 82 in 100 it is suspicious and not proof. This shows the idea and is not independent proof, because the limits were set knowing that column. The stand-in score, earlier contacts with the same person, stopped working partway through the file. So the verdict is a question about when it changed, and the flagged column stands below it.

The same run shows a limit. A points table, learned from the first 70% of calls, did *worse than a coin* on the last 30% (32 in 100). The calls span the 2008 crisis and the pattern reversed. The later test exists to catch exactly that.
