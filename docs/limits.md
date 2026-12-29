# What Beats Random cannot do

The short version is in the README. This is everything we know of.

- **It cannot tell when a score was recorded.** It can only warn you.
- **It can still misread a file.** It knows common English words for won, lost, open and bad fit, and tries other readings where it sees a reason to. A name or a word it has never met can get past that. So every report says which columns and values it used. Read that line before you trust the figure.
- **It checks groups by one column.** If a score only tells teams apart, you see it when the team is the column used for groups. Choose it with `--segment`.
- **A plain "no" with nothing beside it counts as lost.** The report says so next to the verdict, but it cannot know better.
- **Leads nobody called look like losses.** If reps skipped low scores, the score helped cause its own result. A column with the number of calls fixes most of this. The report reminds you when no such column was found.
- **It only sees the leads in the file.** If low scores never became deals and you export deals, the easy cases are missing and the score looks weaker than it is. The report says so when the lowest score sits well above the bottom of the scale. A cut-off below a fifth of the scale goes unnoticed.
- **A total of calls cannot settle who deserves the credit.** Won leads get more calls because they go on. When reps follow a good score and keep calling what goes well, the file looks the same as when a useless score decided who got called. Then the report asks "The score, or the extra calls?" and names what would settle it: the number of calls in each lead's first week.
- **A score that was lowered, not cleared, looks honest.** If every lost lead was set to one value, such as 0, that is found. If 50 points were taken off instead, lost leads end up low the way they would under a good score, and nothing in the file shows the difference. Only the score from the day the lead arrived does.
- **Companies are told apart by name.** Two spellings are joined when they share an email domain. Two companies that share one name count as one. A name such as "Consultant" is recognised when it stands beside many different domains.
- **It judges ranking, not cause.** A good score does not prove that calling a lead changes the outcome.
- **The leak check has blind spots.** Its thresholds are judgement calls. A leaking column that predicts only modestly gets through.
- **A group that really differs can go unnoticed.** With 15 wins and 45 losses in each group, one that picked 50 among others at 75 was missed 48% of the time.
- **Files are read whole.** 100,000 rows took 3.8 to 6.1 seconds in Chrome on one laptop when it was mostly idle, and up to 19 when it was busy with other work. Millions will not fit.
